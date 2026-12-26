//! 3D files opened from Explorer, Finder or the file manager with a double
//! click. Windows and Linux start the app with their paths; macOS sends an event.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};
use url::Url;

use crate::open_links;

/// The same kinds the window takes when dropped on it.
pub const EXTENSIONS: [&str; 7] = ["stl", "3mf", "obj", "amf", "svg", "step", "stp"];

/// Files waiting for the window to take them.
#[derive(Default)]
pub struct OpenFiles(Mutex<Vec<PathBuf>>);

/// The 3D files among the arguments of a launch; `cwd` completes relative paths.
fn models(args: impl IntoIterator<Item = String>, cwd: &Path) -> Vec<PathBuf> {
    args.into_iter()
        .skip(1)
        // Some file managers of Linux hand over file:// addresses.
        .map(|arg| {
            Url::parse(&arg)
                .ok()
                .filter(|url| url.scheme() == "file")
                .and_then(|url| url.to_file_path().ok())
                .unwrap_or_else(|| cwd.join(arg))
        })
        .filter(|path| {
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or_default();
            EXTENSIONS.iter().any(|e| ext.eq_ignore_ascii_case(e)) && path.is_file()
        })
        .collect()
}

impl OpenFiles {
    pub fn from_launch() -> Self {
        let args = std::env::args_os().map(|a| a.to_string_lossy().into_owned());
        Self(Mutex::new(models(
            args,
            &std::env::current_dir().unwrap_or_default(),
        )))
    }
}

/// Hands more files to the window that is already open.
pub fn add(app: &AppHandle, files: Vec<PathBuf>) {
    if files.is_empty() {
        return;
    }
    if let Some(waiting) = app.try_state::<OpenFiles>() {
        waiting
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .extend(files);
        let _ = app.emit("brixell://open-files", ());
    }
}

/// The app was started again while open: bring the window forward with the files.
pub fn second_launch(app: &AppHandle, args: Vec<String>, cwd: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    open_links::add(app, open_links::links(args.iter().skip(1).cloned()));
    add(app, models(args, Path::new(cwd)));
}

/// The window takes the files that wait for it, each only once.
#[tauri::command]
pub fn take_open_files(waiting: State<'_, OpenFiles>) -> Vec<PathBuf> {
    std::mem::take(&mut *waiting.0.lock().unwrap_or_else(|e| e.into_inner()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_3d_files_that_exist() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["peça um.STL", "foto.png"] {
            std::fs::write(dir.path().join(name), "x").unwrap();
        }
        let args = ["brixell", "peça um.STL", "foto.png", "gone.3mf", "--flag"].map(String::from);
        assert_eq!(models(args, dir.path()), [dir.path().join("peça um.STL")]);
        let address = Url::from_file_path(dir.path().join("peça um.STL")).unwrap();
        let args = ["brixell".into(), address.into()];
        assert_eq!(models(args, dir.path()), [dir.path().join("peça um.STL")]);
    }
}
