//! Anycubic Cloud client (`brixell-anycubic-cloud`).
//!
//! The Kobra 4 Combo in cloud mode only takes jobs through the Anycubic
//! Cloud, so this is how the slicer sends a print. Anycubic does not publish
//! this API: the calls follow what the Anycubic Cloud website does in the
//! browser (community projects documented the same calls). Nothing here uses
//! the private certificate of Anycubic Slicer Next.
//!
//! Flow for one print:
//! 1. the user signs in on the Anycubic website inside the app and the app
//!    keeps the website token ([`CloudClient::new`]);
//! 2. [`CloudClient::printers`] and [`CloudClient::printer_detail`] list the
//!    printers of the account and the ACE slots;
//! 3. [`CloudClient::upload_gcode`] reserves space, sends the file to the
//!    address the cloud gives and confirms it;
//! 4. [`CloudClient::start_print`] tells the printer to print that file with
//!    the chosen ACE slots;
//! 5. [`CloudClient::current_job`] and [`CloudClient::control`] follow and
//!    control the job;
//! 6. [`CloudClient::live`] reads everything the printer panel shows and
//!    [`CloudClient::act`] sends its orders (temperatures, fan, light, speed,
//!    axes, ACE drying and feeding).

mod actions;
mod client;
mod live;
mod model;
mod prepare;
mod sign;

pub use actions::{Axis, HomeAxis, PrinterAction};
pub use client::{CloudClient, DEFAULT_BASE_URL, LOGIN_URL};
pub use live::{
    AceUnit, DeviceInfo, Drying, JobMaterial, LiveJob, LiveStatus, SpeedMode, Stage, Temps,
};
pub use model::{
    AceBox, AceSlot, CloudJob, CloudPrinter, CloudUser, JobControl, JobState, PrinterDetail,
    SlotMapping,
};
pub use prepare::prepare_gcode;
pub use sign::{WebKeys, signature};

/// What went wrong talking to the Anycubic Cloud. Messages never contain the token.
#[derive(Debug, thiserror::Error)]
pub enum CloudError {
    #[error("not signed in to the Anycubic Cloud")]
    NoToken,
    #[error("the Anycubic Cloud session expired; sign in again")]
    Expired,
    #[error("could not reach the Anycubic Cloud: {0}")]
    Network(String),
    #[error("the Anycubic Cloud refused the request: {0}")]
    Refused(String),
    #[error("unexpected answer from the Anycubic Cloud: {0}")]
    Parse(String),
    #[error("{0}")]
    Invalid(Problem),
}

/// Why a print cannot be sent, found before talking to the printer. The app
/// shows its own text for each one.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum Problem {
    #[error("the printer is offline")]
    Offline,
    #[error("the printer is already printing")]
    Busy,
    #[error("this printer has no ACE; send without choosing slots")]
    NoAce,
    #[error("choose one ACE slot for each filament ({needed} needed, {chosen} chosen)")]
    SlotCount { needed: usize, chosen: usize },
    #[error("filament {0} has two slots")]
    FilamentTwice(u32),
    #[error("ACE slot {0} does not exist")]
    NoSuchSlot(u32),
    #[error("ACE slot {0} is empty")]
    EmptySlot(u32),
    #[error("the G-code file is empty")]
    EmptyFile,
    #[error("the G-code file is too big")]
    FileTooBig,
    #[error("the Anycubic Cloud did not finish reading the file in time")]
    FileNotRead,
    #[error("bad address: {0}")]
    BadAddress(String),
    #[error("value outside what the printer accepts")]
    OutOfRange,
    #[error("the printer is printing; the axes cannot move now")]
    PrintingNow,
    #[error("image address not allowed")]
    BadImage,
}

impl Problem {
    /// Stable key for the app's texts, with the slot or filament number when there is one.
    pub fn key(&self) -> String {
        match self {
            Self::Offline => "offline".into(),
            Self::Busy => "busy".into(),
            Self::NoAce => "noAce".into(),
            Self::SlotCount { .. } => "slotCount".into(),
            Self::FilamentTwice(n) => format!("filamentTwice:{n}"),
            Self::NoSuchSlot(n) => format!("noSuchSlot:{n}"),
            Self::EmptySlot(n) => format!("emptySlot:{n}"),
            Self::EmptyFile => "emptyFile".into(),
            Self::FileTooBig => "fileTooBig".into(),
            Self::FileNotRead => "fileNotRead".into(),
            Self::BadAddress(_) => "badAddress".into(),
            Self::OutOfRange => "outOfRange".into(),
            Self::PrintingNow => "printingNow".into(),
            Self::BadImage => "badImage".into(),
        }
    }
}
