//! What the setup asks of the system. Windows and Linux only: on a Mac the app
//! comes in a .dmg and people drag it to Applications, as they expect there.

#[cfg_attr(windows, path = "windows.rs")]
#[cfg_attr(not(windows), path = "linux.rs")]
mod system;
#[cfg(windows)]
mod windows_api;

pub use system::*;

use std::path::PathBuf;

/// Kinds of file people open with a double click.
#[cfg_attr(not(windows), allow(dead_code))]
pub const EXTENSIONS: [&str; 6] = ["stl", "3mf", "obj", "step", "stp", "amf"];

/// The Brixell this computer already has.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Found {
    pub dir: PathBuf,
    /// `None` when it can't be told.
    pub version: Option<String>,
    pub shortcut: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Choices {
    pub dir: PathBuf,
    /// A shortcut on the desktop.
    pub shortcut: bool,
    /// Open 3D files with Brixell.
    pub files: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Step {
    Prepare,
    Copy,
    /// Windows only: the web component of the system is missing.
    #[cfg_attr(not(windows), allow(dead_code))]
    WebView,
    Finish,
    Remove,
}

/// Tells which step is running and how much of the whole is done (0..1).
pub type Report<'a> = &'a dyn Fn(Step, f32);
