//! What the app shows. The names match the ones of the Anycubic Cloud, so
//! both kinds of printer share the same screens; what only a Bambu Lab
//! printer has comes on top.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Printer {
    pub id: i64,
    pub name: String,
    pub model: String,
    pub online: bool,
    pub busy: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Slot {
    /// Across every AMS and then the external spools, from 0.
    pub index: u32,
    pub material: String,
    pub color: [u8; 3],
    pub loaded: bool,
    pub rfid: bool,
    /// Percent left, when the spool tells.
    pub remain: Option<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Drying {
    pub active: bool,
    pub target_temp: u32,
    pub duration_minutes: u32,
    pub remaining_minutes: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AmsBox {
    /// The printer's own number: 0 to 3 an AMS, 128 on an AMS HT, 254 and
    /// 255 the spools outside.
    pub id: i64,
    pub name: Option<String>,
    pub temp: Option<i32>,
    pub humidity: Option<i32>,
    pub loaded_slot: Option<i32>,
    pub auto_feed: Option<bool>,
    pub drying: Option<Drying>,
    pub slots: Vec<Slot>,
    /// A spool outside the AMS.
    pub external: bool,
    /// Warms its filament, up to this temperature.
    pub dry_max: Option<u32>,
    /// The nozzle it feeds, on a printer with two.
    pub nozzle: Option<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Nozzle {
    /// 0 is the right one (the only one on most printers), 1 the left one.
    pub id: u8,
    pub temp: i32,
    pub target: i32,
    pub active: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Temperatures {
    pub nozzle: Option<i32>,
    pub target_nozzle: Option<i32>,
    pub bed: Option<i32>,
    pub target_bed: Option<i32>,
    pub nozzle_limit: Option<[i32; 2]>,
    pub bed_limit: Option<[i32; 2]>,
    /// Every nozzle, only on a printer with two.
    pub nozzles: Vec<Nozzle>,
    pub chamber: Option<i32>,
    pub target_chamber: Option<i32>,
    pub chamber_limit: Option<[i32; 2]>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Features {
    pub auto_leveling: Option<bool>,
    pub timelapse: Option<bool>,
    pub vibration_compensation: Option<bool>,
    pub flow_calibration: Option<bool>,
    pub camera: Option<bool>,
    pub axis_move: Option<bool>,
    pub light: Option<bool>,
    pub light_types: Vec<i32>,
    pub ai_detection: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AmsFirmware {
    pub box_id: i64,
    pub name: String,
    pub version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub firmware: Option<String>,
    pub latest_firmware: Option<String>,
    pub firmware_update_available: bool,
    pub print_count: Option<u64>,
    pub total_print_time: Option<String>,
    pub material_used: Option<String>,
    pub nozzle_diameter: Option<f64>,
    pub build_volume: Option<[f64; 3]>,
    pub mac: Option<String>,
    pub serial: Option<String>,
    pub ace_firmware: Vec<AmsFirmware>,
}

/// Speed of each fan, in percent.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Fans {
    pub part: Option<u8>,
    pub aux: Option<u8>,
    #[serde(rename = "box")]
    pub chamber: Option<u8>,
}

/// Whether the printer takes orders from this program.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Control {
    Full,
    /// Developer Mode is off: it can only be watched.
    ReadOnly,
    /// It did not say, and nobody has asked yet.
    #[default]
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Alert {
    /// The code on the printer's screen, `0300_0100_0001_0001`.
    pub code: String,
    /// Bambu Lab's own page about it.
    pub url: String,
    /// 1 stops the printer, 2 is serious, 3 common, 4 only says something.
    pub severity: u8,
}

/// What a Bambu Lab printer says besides the shared part.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Local {
    pub control: Control,
    /// Why there is no connection: a key of `BambuError`.
    pub problem: Option<String>,
    pub alerts: Vec<Alert>,
    pub fans: Fans,
    pub light_on: Option<bool>,
    /// The live view is off on the printer.
    pub camera_off: bool,
    pub ai_on: Option<bool>,
    pub dual: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Detail {
    pub printer: Printer,
    pub ace: Vec<AmsBox>,
    pub temperatures: Temperatures,
    pub device: Device,
    pub features: Features,
    pub local: Local,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum JobState {
    Printing,
    Paused,
    Finished,
    Cancelled,
    Preparing,
    Unknown,
}

/// What the printer is doing right now, or why it stopped.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    Downloading,
    Heating,
    Homing,
    Levelling,
    Calibrating,
    Cleaning,
    ChangingFilament,
    Inspecting,
    Cooling,
    PausedByUser,
    PausedByFile,
    FilamentOut,
    CoverOpen,
    TemperatureFault,
    NozzleClogged,
    AmsLost,
    LostSteps,
    Fault,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeedMode {
    pub mode: i32,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub project_id: i64,
    pub printer_id: i64,
    pub name: String,
    pub state: JobState,
    pub status_code: Option<i64>,
    pub progress: u8,
    pub remaining_minutes: Option<u32>,
    pub elapsed_minutes: Option<u32>,
    pub current_layer: Option<u32>,
    pub total_layers: Option<u32>,
    pub layer_height: Option<f64>,
    pub total_time: Option<String>,
    pub filament_used_mm: Option<u64>,
    pub fan_speed: Option<u8>,
    pub target_nozzle_temp: Option<i32>,
    pub target_bed_temp: Option<i32>,
    pub speed_mode: Option<i32>,
    pub speed_modes: Vec<SpeedMode>,
    pub reason: Option<String>,
    pub image_url: Option<String>,
    pub stage: Option<Stage>,
    /// Numbers of the parts already left out.
    pub skipped: Vec<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum JobControl {
    Pause,
    Resume,
    Stop,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MoveAxis {
    X,
    Y,
    Z,
    Xy,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MoveDirection {
    Negative,
    Positive,
    Home,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FanChannel {
    Part,
    Aux,
    Box,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FeedAction {
    Feed,
    Retract,
    Finish,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSettings {
    pub enabled: bool,
    pub sensitivity: u8,
    pub notice_mode: u8,
}

/// Checks the printer may do before the print.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PrintOptions {
    pub auto_leveling: bool,
    pub timelapse: bool,
    pub vibration_compensation: bool,
    pub flow_calibration: bool,
}

/// Which slot feeds each filament of the print.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotMapping {
    pub filament: u32,
    /// Position of [`Slot::index`].
    pub slot: u32,
    pub material: String,
    pub color: [u8; 3],
    pub grams: f64,
}
