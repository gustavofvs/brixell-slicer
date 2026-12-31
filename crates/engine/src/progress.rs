//! How much of a slice is done at the end of each stage (0 to 1), from the time
//! they take on dense models.

pub const CUT: f64 = 0.05;
pub const WALLS: f64 = 0.25;
pub const INSIDE: f64 = 0.62;
pub const REGIONS: f64 = 0.72;
pub const SUPPORTS: f64 = 0.76;
pub const PATHS: f64 = 0.9;
/// The G-code is written; the file and its summary come after.
pub const TEXT: f64 = 0.98;
