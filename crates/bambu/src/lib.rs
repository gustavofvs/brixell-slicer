//! Bambu Lab printers over the local network (`brixell-bambu`).
//!
//! Only what Bambu Lab leaves open to other programs is used here, with the
//! access code the person reads on the printer's own screen:
//!
//! - **watching** (state, temperatures, AMS, errors, camera) works on any
//!   printer of the network;
//! - **ordering** (pause, heat, move, print) works while the printer is in
//!   Developer Mode. Newer firmware refuses other programs otherwise, and
//!   nothing here goes around that: the refusal is told to the person.
//!
//! The certificate a printer shows the first time is remembered, one for each
//! of its services, and another one is refused later.

#![cfg_attr(test, recursion_limit = "256")]

pub mod camera;
pub mod discover;
mod link;
pub mod models;
pub mod orders;
mod rtsp;
pub mod send;
mod state;
pub mod view;

pub use link::{Access, Link, Pins, Ports, identify, is_serial};
pub use models::Model;

/// Why something with a printer did not work. The app has its own text for
/// each one.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum BambuError {
    #[error("the printer does not answer: {0}")]
    Offline(String),
    #[error("the printer refused the access code")]
    Code,
    #[error("the printer shows another certificate")]
    Certificate,
    #[error("the printer answers, but says nothing for this serial number")]
    Serial,
    #[error("the printer only takes orders in Developer Mode")]
    Locked,
    #[error("the printer did not confirm the order")]
    Unconfirmed,
    #[error("the printer refused the order: {0}")]
    Refused(String),
    #[error("the printer is busy")]
    Busy,
    #[error("the file did not reach the printer: {0}")]
    Upload(String),
    #[error("the camera is off on the printer")]
    CameraOff,
    #[error("the camera gave no picture: {0}")]
    Camera(String),
    #[error("the slot is empty or does not exist")]
    Slot,
    #[error("the material of the slot is not the one of the print")]
    Material,
    #[error("the printer cannot do this")]
    Unsupported,
}

impl BambuError {
    /// Key of the app's own text.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Offline(_) => "bambuOffline",
            Self::Code => "bambuCode",
            Self::Certificate => "bambuCertificate",
            Self::Serial => "bambuSerial",
            Self::Locked => "bambuLocked",
            Self::Unconfirmed => "bambuUnconfirmed",
            Self::Refused(_) => "bambuRefused",
            Self::Busy => "bambuBusy",
            Self::Upload(_) => "bambuUpload",
            Self::CameraOff => "bambuCameraOff",
            Self::Camera(_) => "bambuCamera",
            Self::Slot => "bambuSlot",
            Self::Material => "bambuMaterial",
            Self::Unsupported => "bambuUnsupported",
        }
    }
}

impl From<brixell_plugins::PluginError> for BambuError {
    fn from(e: brixell_plugins::PluginError) -> Self {
        match e.code {
            "pluginLogin" => Self::Code,
            "pluginCertificate" => Self::Certificate,
            "pluginUpload" => Self::Upload(e.detail),
            _ => Self::Offline(e.detail),
        }
    }
}

pub type Result<T> = std::result::Result<T, BambuError>;
