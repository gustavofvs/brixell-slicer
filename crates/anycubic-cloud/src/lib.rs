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
//!    control the job.

mod client;
mod model;
mod sign;

pub use client::{CloudClient, DEFAULT_BASE_URL, LOGIN_URL};
pub use model::{
    AceBox, AceSlot, CloudJob, CloudPrinter, CloudUser, JobControl, JobState, PrinterDetail,
    SlotMapping,
};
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
    Invalid(String),
}
