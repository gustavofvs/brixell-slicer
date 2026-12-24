//! Windows: runs the installer Tauri makes (NSIS) without its window and does
//! the rest here. That same installer is what the app's updates use, so both
//! ways always leave the computer in the same state.

use super::{Choices, EXTENSIONS, Found, Report, Step, windows_api as api};
use crate::payload::Payload;
use brixell_core::product::{IDENTIFIER, NAME};
use std::fs::{self, File};
use std::io;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use winreg::RegKey;
use winreg::enums::{HKEY_CLASSES_ROOT, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_ALL_ACCESS};

pub const CAN_PICK_FOLDER: bool = true;
/// The name src-tauri/installer/hooks.nsh gives to this program next to the app.
pub const UNINSTALLER: &str = "brixell-uninstall.exe";
const SHARING_VIOLATION: i32 = 32;
/// What a 3D file is for Windows when Brixell opens it.
const FILE_KIND: &str = "Brixell.Model";
const WEBVIEW: &str = r"Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";

fn uninstall_key() -> String {
    format!(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\{NAME}")
}

fn read(key: &str, value: &str) -> Option<String> {
    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(key)
        .ok()?
        .get_value(value)
        .ok()
}

fn main_exe(dir: &Path) -> PathBuf {
    dir.join(
        read(&uninstall_key(), "MainBinaryName").unwrap_or_else(|| "brixell-desktop.exe".into()),
    )
}

fn shortcut() -> Option<PathBuf> {
    Some(dirs::desktop_dir()?.join(format!("{NAME}.lnk")))
}

pub fn installed() -> Option<Found> {
    let key = uninstall_key();
    let dir = PathBuf::from(read(&key, "InstallLocation")?.trim_matches('"'));
    if !main_exe(&dir).exists() {
        return None;
    }
    Some(Found {
        dir,
        version: read(&key, "DisplayVersion"),
        shortcut: shortcut().is_some_and(|s| s.exists()),
    })
}

pub fn default_dir() -> PathBuf {
    dirs::data_local_dir().unwrap_or_default().join(NAME)
}

/// Asks for a folder; the app gets one of its own inside it.
pub fn pick_folder(now: &Path) -> Option<PathBuf> {
    let start = now.ancestors().find(|p| p.exists()).unwrap_or(now);
    let picked = rfd::FileDialog::new().set_directory(start).pick_folder()?;
    Some(if picked.ends_with(NAME) {
        picked
    } else {
        picked.join(NAME)
    })
}

/// Windows does not let anyone write to a program while it runs.
pub fn app_running(dir: &Path) -> bool {
    File::options()
        .write(true)
        .open(main_exe(dir))
        .is_err_and(|e| e.raw_os_error() == Some(SHARING_VIOLATION))
}

fn webview_missing() -> bool {
    let has = |root, key: String| {
        RegKey::predef(root)
            .open_subkey(key)
            .and_then(|k| k.get_value::<String, _>("pv"))
            .is_ok_and(|v| !v.is_empty() && v != "0.0.0.0")
    };
    !(has(
        HKEY_LOCAL_MACHINE,
        format!(r"SOFTWARE\WOW6432Node\{WEBVIEW}"),
    ) || has(HKEY_CURRENT_USER, format!(r"Software\{WEBVIEW}")))
}

/// Fails now, with the reason, instead of halfway through.
fn check_writable(dir: &Path) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    let probe = dir.join(".brixell-setup");
    File::create(&probe)?;
    fs::remove_file(probe)
}

pub fn install(payload: &Payload, choices: &Choices, report: Report) -> io::Result<()> {
    report(Step::Prepare, 0.0);
    check_writable(&choices.dir)?;
    let work = std::env::temp_dir().join(format!("brixell-setup-{}", std::process::id()));
    fs::create_dir_all(&work)?;
    let result = run_installer(payload, choices, &work, report);
    let _ = fs::remove_dir_all(&work);
    result?;

    report(Step::Finish, 0.96);
    if !choices.shortcut
        && let Some(link) = shortcut()
    {
        let _ = fs::remove_file(link);
    }
    if choices.files {
        open_files_with(&main_exe(&choices.dir))?;
    } else {
        forget_files();
    }
    report(Step::Finish, 1.0);
    Ok(())
}

fn run_installer(
    payload: &Payload,
    choices: &Choices,
    work: &Path,
    report: Report,
) -> io::Result<()> {
    let installer = work.join("brixell-installer.exe");
    payload.extract(&installer, &|k| report(Step::Prepare, k * 0.08))?;
    let step = if webview_missing() {
        Step::WebView
    } else {
        Step::Copy
    };
    let mut child = Command::new(&installer)
        // NSIS wants the folder last and without quotes, even with spaces.
        .raw_arg("/S")
        .raw_arg(format!("/D={}", choices.dir.display()))
        .current_dir(work)
        .spawn()?;
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        // Every byte is written twice: unpacked to a temporary file, then to its place.
        let written = api::bytes_written(&child) as f32 / (payload.installed.max(1) as f32 * 2.0);
        report(step, 0.08 + written.min(1.0) * 0.87);
        std::thread::sleep(Duration::from_millis(30));
    };
    if !status.success() || !main_exe(&choices.dir).exists() {
        return Err(io::Error::other(format!("installer: {status}")));
    }
    Ok(())
}

/// Offers Brixell for 3D files, and makes it the one that opens them where no
/// other program does. Windows only lets the person take a file type from
/// another program, in its own Settings.
fn open_files_with(exe: &Path) -> io::Result<()> {
    let classes = RegKey::predef(HKEY_CURRENT_USER)
        .create_subkey(r"Software\Classes")?
        .0;
    let exe = exe.display();
    let kind = classes.create_subkey(FILE_KIND)?.0;
    kind.set_value("", &"3D model")?;
    kind.create_subkey("DefaultIcon")?
        .0
        .set_value("", &format!("\"{exe}\",0"))?;
    kind.create_subkey(r"shell\open\command")?
        .0
        .set_value("", &format!("\"{exe}\" \"%1\""))?;
    let abilities = RegKey::predef(HKEY_CURRENT_USER)
        .create_subkey(r"Software\Brixell\Capabilities")?
        .0;
    abilities.set_value("ApplicationName", &NAME)?;
    abilities.set_value("ApplicationDescription", &NAME)?;
    let types = abilities.create_subkey("FileAssociations")?.0;
    for ext in EXTENSIONS {
        let ext = format!(".{ext}");
        let taken = RegKey::predef(HKEY_CLASSES_ROOT)
            .open_subkey(&ext)
            .and_then(|k| k.get_value::<String, _>(""))
            .is_ok_and(|v| !v.is_empty());
        let key = classes.create_subkey(&ext)?.0;
        key.create_subkey("OpenWithProgids")?
            .0
            .set_value(FILE_KIND, &"")?;
        if !taken {
            key.set_value("", &FILE_KIND)?;
        }
        types.set_value(&ext, &FILE_KIND)?;
    }
    RegKey::predef(HKEY_CURRENT_USER)
        .create_subkey(r"Software\RegisteredApplications")?
        .0
        .set_value(NAME, &r"Software\Brixell\Capabilities")?;
    api::file_types_changed();
    Ok(())
}

pub fn forget_files() {
    let user = RegKey::predef(HKEY_CURRENT_USER);
    if let Ok(classes) = user.open_subkey_with_flags(r"Software\Classes", KEY_ALL_ACCESS) {
        let _ = classes.delete_subkey_all(FILE_KIND);
        for ext in EXTENSIONS {
            let Ok(key) = classes.open_subkey_with_flags(format!(".{ext}"), KEY_ALL_ACCESS) else {
                continue;
            };
            if key.get_value::<String, _>("").is_ok_and(|v| v == FILE_KIND) {
                let _ = key.delete_value("");
            }
            if let Ok(with) = key.open_subkey_with_flags("OpenWithProgids", KEY_ALL_ACCESS) {
                let _ = with.delete_value(FILE_KIND);
            }
        }
    }
    let _ = user.delete_subkey_all(r"Software\Brixell\Capabilities");
    if let Ok(apps) =
        user.open_subkey_with_flags(r"Software\RegisteredApplications", KEY_ALL_ACCESS)
    {
        let _ = apps.delete_value(NAME);
    }
    api::file_types_changed();
}

/// A program can't delete itself, so the uninstaller goes on from a copy in the
/// temporary folder. True when that copy took over.
pub fn hand_over(dir: &Path) -> io::Result<bool> {
    let me = std::env::current_exe()?;
    if !me.starts_with(dir) {
        return Ok(false);
    }
    let away = std::env::temp_dir().join("brixell-uninstall");
    fs::create_dir_all(&away)?;
    let copy = away.join(UNINSTALLER);
    fs::copy(&me, &copy)?;
    Command::new(copy)
        .arg("--from")
        .arg(dir)
        .current_dir(&away)
        .spawn()?;
    Ok(true)
}

pub fn uninstall(dir: &Path, wipe: bool, report: Report) -> io::Result<()> {
    report(Step::Remove, 0.05);
    let exe = main_exe(dir);
    let status = Command::new(dir.join("uninstall.exe"))
        // `_?=` keeps it in place, so waiting for it means waiting for the job.
        .raw_arg("/S")
        .raw_arg(format!("_?={}", dir.display()))
        .current_dir(std::env::temp_dir())
        .status()?;
    if !status.success() || exe.exists() {
        return Err(io::Error::other(format!("uninstaller: {status}")));
    }
    report(Step::Remove, 0.7);
    forget_files();
    for left in ["uninstall.exe", UNINSTALLER] {
        let _ = fs::remove_file(dir.join(left));
    }
    // Only when empty: people may keep things of their own in there.
    let _ = fs::remove_dir(dir);
    if wipe {
        api::forget_passwords(&format!(".{IDENTIFIER}"));
        for base in [dirs::data_dir(), dirs::data_local_dir()]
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
    Command::new(main_exe(dir))
        .current_dir(dir)
        .spawn()
        .map(drop)
}

pub fn can_show_window() -> bool {
    true
}

pub fn open_url(url: &str) {
    let _ = Command::new("explorer.exe").arg(url).spawn();
}

pub fn locale() -> String {
    api::locale()
}

pub fn animations() -> bool {
    api::animations()
}

/// The window knows the theme by itself here.
pub fn dark() -> Option<bool> {
    None
}
