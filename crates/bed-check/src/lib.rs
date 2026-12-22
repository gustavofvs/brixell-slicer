//! Tells from camera pictures whether anything was left on the build plate.
//!
//! The one mistake that must not happen is calling a plate empty with a part
//! on it, so "clear" is never the default answer. It has to be earned:
//!
//! 1. The plate is photographed at several positions along Y and each picture
//!    is compared with one of the same plate, known to be empty, at the same
//!    position ([`Calibration`]).
//! 2. Each picture has to look like its own position more than like any other.
//!    That proves the bed really moved and the video is not frozen.
//! 3. Each square centimetre of the plate has to be seen well (not in glare,
//!    not in the dark, not out of the picture) from at least two positions.
//! 4. Nothing may differ, at any of three sizes, in brightness, colour or
//!    edges.
//!
//! Anything else is [`Status::Occupied`] or [`Status::Uncertain`], and neither
//! lets a print start by itself.

mod calibration;
mod detect;
mod frame;
mod geometry;
mod judge;

pub use calibration::{Calibration, CalibrationError, PlateSetup};
pub use frame::{Frame, FrameError};
pub use judge::{PlateArea, Reason, Report, Shot, Status, judge};
