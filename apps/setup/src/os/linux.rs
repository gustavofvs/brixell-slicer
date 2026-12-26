//! Linux: puts the AppImage in the person's own folder and tells the desktop
//! about it. The app updates itself there, no password needed.
//! macOS also compiles this, for the checks, but nothing is shipped from it.

use super::{Choices, Found, Report, Step};
use crate::payload::Payload;
use brixell_core::product::{IDENTIFIER, NAME};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::UNIX_EPOCH;

pub const CAN_PICK_FOLDER: bool = false;
const APP: &str = "Brixell-Slicer.AppImage";
const UNINSTALLER: &str = "uninstall";
const ICON: &[u8] = include_bytes!("../../../desktop/src-tauri/icons/128x128@2x.png");
const TYPES: &str = "model/stl;model/3mf;model/obj;model/step;application/x-amf;";
/// `brixell://` links, that sites use to open a file in the app.
const LINKS: &str = "x-scheme-handler/brixell";

fn data() -> PathBuf {
    dirs::data_dir().unwrap_or_default()
}

fn menu_entry(data: &Path) -> PathBuf {
    data.join(format!("applications/{IDENTIFIER}.desktop"))
}

fn icon(data: &Path) -> PathBuf {
    data.join(format!("icons/hicolor/256x256/apps/{IDENTIFIER}.png"))
}

fn file_types(data: &Path) -> PathBuf {
    data.join(format!("mime/packages/{IDENTIFIER}.xml"))
}

fn shortcut() -> Option<PathBuf> {
    Some(dirs::desktop_dir()?.join(format!("{IDENTIFIER}.desktop")))
}

/// Tells an app that updated itself from the one installed here.
fn stamp(app: &Path) -> io::Result<String> {
    let at = fs::metadata(app)?.modified()?;
    Ok(at
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
        .to_string())
}

pub fn installed() -> Option<Found> {
    let dir = default_dir();
    let app = dir.join(APP);
    if !app.exists() {
        return None;
    }
    let version = fs::read_to_string(dir.join("version"))
        .ok()
        .and_then(|note| {
            let (version, at) = note.trim().split_once(' ')?;
            (stamp(&app).ok()? == at).then(|| version.to_owned())
        });
    Some(Found {
        dir,
        version,
        shortcut: shortcut().is_some_and(|s| s.exists()),
    })
}

pub fn default_dir() -> PathBuf {
    data().join("brixell-slicer")
}

pub fn pick_folder(_: &Path) -> Option<PathBuf> {
    None
}

/// An AppImage tells its own path to the program inside it.
pub fn app_running(dir: &Path) -> bool {
    let mark = format!("APPIMAGE={}", dir.join(APP).display());
    let Ok(all) = fs::read_dir("/proc") else {
        return false;
    };
    all.flatten()
        .filter_map(|p| fs::read(p.path().join("environ")).ok())
        .any(|env| env.split(|b| *b == 0).any(|v| v == mark.as_bytes()))
}

fn executable(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o755))?;
    }
    Ok(())
}

fn write(path: &Path, content: &[u8]) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(path, content)
}

/// A tool of the desktop. Missing ones are fine: the menu catches up later.
fn tool(name: &str, args: &[&str]) -> Option<String> {
    let out = Command::new(name)
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).trim().to_owned())
}

/// Quotes a path for the Exec line of a menu entry.
fn quoted(path: &Path) -> String {
    let mut out = String::from("\"");
    for ch in path.display().to_string().chars() {
        match ch {
            // Once for the quotes and once more for the file itself.
            '\\' => out.push_str("\\\\\\\\"),
            '"' | '`' | '$' => {
                out.push_str("\\\\");
                out.push(ch);
            }
            '%' => out.push_str("%%"),
            _ => out.push(ch),
        }
    }
    out.push('"');
    out
}

fn entry(dir: &Path, files: bool, fuse: bool) -> String {
    // Without FUSE an AppImage can't open itself; it unpacks first instead.
    let env = if fuse {
        ""
    } else {
        "env APPIMAGE_EXTRACT_AND_RUN=1 "
    };
    let types = format!("MimeType={}{LINKS};\n", if files { TYPES } else { "" });
    format!(
        "[Desktop Entry]\nType=Application\nName={NAME}\nGenericName=3D slicer\nGenericName[pt]=Fatiador 3D\n\
         Comment=Prepare 3D prints\nComment[pt]=Prepare impressões 3D\nExec={env}{} %U\nIcon={IDENTIFIER}\n\
         Terminal=false\nCategories=Graphics;3DGraphics;Engineering;\nKeywords=3d;print;slicer;stl;3mf;gcode;fatiador;impressora;\n\
         StartupWMClass=brixell-desktop\n{types}Actions=remove;\n\n\
         [Desktop Action remove]\nName=Remove Brixell\nName[pt]=Remover o Brixell\nExec={}\n",
        quoted(&dir.join(APP)),
        quoted(&dir.join(UNINSTALLER)),
    )
}

const MIME: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
  <mime-type type="model/stl"><comment>3D model (STL)</comment><glob pattern="*.stl"/></mime-type>
  <mime-type type="model/3mf"><comment>3D model (3MF)</comment><glob pattern="*.3mf"/></mime-type>
  <mime-type type="model/obj"><comment>3D model (OBJ)</comment><glob pattern="*.obj"/></mime-type>
  <mime-type type="model/step"><comment>3D model (STEP)</comment><glob pattern="*.step"/><glob pattern="*.stp"/></mime-type>
  <mime-type type="application/x-amf"><comment>3D model (AMF)</comment><glob pattern="*.amf"/></mime-type>
</mime-info>
"#;

fn has_fuse() -> bool {
    std::env::var_os("PATH").is_some_and(|path| {
        std::env::split_paths(&path)
            .any(|p| p.join("fusermount3").exists() || p.join("fusermount").exists())
    })
}

fn refresh(data: &Path) {
    let at = |p: &str| data.join(p).display().to_string();
    tool("update-mime-database", &[&at("mime")]);
    tool("update-desktop-database", &[&at("applications")]);
    tool(
        "gtk-update-icon-cache",
        &["-q", "-t", "-f", &at("icons/hicolor")],
    );
}

pub fn install(payload: &Payload, choices: &Choices, report: Report) -> io::Result<()> {
    report(Step::Prepare, 0.0);
    let dir = &choices.dir;
    fs::create_dir_all(dir)?;
    // Written beside and swapped at the end, so a full disk never breaks the app that was there.
    let new = dir.join("new.AppImage");
    let result = payload
        .extract(&new, &|k| report(Step::Copy, k * 0.9))
        .and_then(|()| executable(&new))
        .and_then(|()| fs::rename(&new, dir.join(APP)));
    if result.is_err() {
        let _ = fs::remove_file(&new);
    }
    result?;

    report(Step::Finish, 0.92);
    let uninstaller = dir.join(UNINSTALLER);
    let _ = fs::remove_file(&uninstaller);
    payload.extract_uninstaller(&uninstaller)?;
    executable(&uninstaller)?;
    fs::write(
        dir.join("version"),
        format!("{} {}\n", payload.version, stamp(&dir.join(APP))?),
    )?;

    let data = data();
    let text = entry(dir, choices.files, has_fuse());
    write(&icon(&data), ICON)?;
    write(&menu_entry(&data), text.as_bytes())?;
    if choices.files {
        write(&file_types(&data), MIME.as_bytes())?;
    } else {
        let _ = fs::remove_file(file_types(&data));
    }
    refresh(&data);
    tool(
        "xdg-mime",
        &["default", &format!("{IDENTIFIER}.desktop"), LINKS],
    );
    if choices.files {
        // Takes only the types no other program opens.
        for kind in TYPES.split_terminator(';') {
            if tool("xdg-mime", &["query", "default", kind]).is_some_and(|now| now.is_empty()) {
                tool(
                    "xdg-mime",
                    &["default", &format!("{IDENTIFIER}.desktop"), kind],
                );
            }
        }
    }
    if let Some(link) = shortcut() {
        if choices.shortcut {
            write(&link, text.as_bytes())?;
            executable(&link)?;
            tool(
                "gio",
                &[
                    "set",
                    &link.display().to_string(),
                    "metadata::trusted",
                    "true",
                ],
            );
        } else {
            let _ = fs::remove_file(link);
        }
    }
    report(Step::Finish, 1.0);
    Ok(())
}

/// Linux lets a program delete itself.
pub fn hand_over(_: &Path) -> io::Result<bool> {
    Ok(false)
}

pub fn uninstall(dir: &Path, wipe: bool, report: Report) -> io::Result<()> {
    report(Step::Remove, 0.1);
    let data = data();
    fs::remove_file(dir.join(APP))?;
    for file in [
        dir.join("version"),
        dir.join(UNINSTALLER),
        menu_entry(&data),
        icon(&data),
        file_types(&data),
    ]
    .into_iter()
    .chain(shortcut())
    {
        let _ = fs::remove_file(file);
    }
    let _ = fs::remove_dir(dir);
    refresh(&data);
    report(Step::Remove, 0.7);
    if wipe {
        for base in [dirs::data_dir(), dirs::config_dir(), dirs::cache_dir()]
            .into_iter()
            .flatten()
        {
            match fs::remove_dir_all(base.join(IDENTIFIER)) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
                _ => {}
            }
        }
    }
    report(Step::Remove, 1.0);
    Ok(())
}

pub fn launch(dir: &Path) -> io::Result<()> {
    let mut app = Command::new(dir.join(APP));
    if !has_fuse() {
        app.env("APPIMAGE_EXTRACT_AND_RUN", "1");
    }
    app.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(drop)
}

/// A few X11 systems lack the keyboard library that winit cannot do without.
#[cfg(target_os = "linux")]
pub fn can_show_window() -> bool {
    let set = |name| std::env::var_os(name).is_some_and(|v| !v.is_empty());
    set("WAYLAND_DISPLAY")
        || set("WAYLAND_SOCKET")
        || (set("DISPLAY") && xkbcommon_dl::x11::xkbcommon_x11_option().is_some())
}

#[cfg(not(target_os = "linux"))]
pub fn can_show_window() -> bool {
    true
}

pub fn open_url(url: &str) {
    let _ = Command::new("xdg-open")
        .arg(url)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
}

pub fn locale() -> String {
    ["LC_ALL", "LC_MESSAGES", "LANG"]
        .iter()
        .find_map(|v| std::env::var(v).ok().filter(|v| !v.is_empty()))
        .unwrap_or_default()
}

fn setting(key: &str) -> Option<String> {
    tool("gsettings", &["get", "org.gnome.desktop.interface", key])
}

pub fn animations() -> bool {
    setting("enable-animations").is_none_or(|v| v != "false")
}

/// Winit does not know the theme here, GNOME and most others do.
pub fn dark() -> Option<bool> {
    setting("color-scheme").map(|v| v.contains("dark"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn menu_entry_survives_odd_folders() {
        assert_eq!(
            quoted(Path::new("/home/ana maria/50% $x")),
            "\"/home/ana maria/50%% \\\\$x\""
        );
        let text = entry(
            Path::new("/home/ana/.local/share/brixell-slicer"),
            true,
            true,
        );
        assert!(text.contains(
            "Exec=\"/home/ana/.local/share/brixell-slicer/Brixell-Slicer.AppImage\" %U\n"
        ));
        assert!(text.contains("\nMimeType=model/stl;"));
        // Without the file types, links from sites still open the app.
        assert!(
            entry(Path::new("/x"), false, true).contains("\nMimeType=x-scheme-handler/brixell;\n")
        );
        assert!(
            entry(Path::new("/x"), false, false)
                .contains("Exec=env APPIMAGE_EXTRACT_AND_RUN=1 \"/x/")
        );
    }
}
