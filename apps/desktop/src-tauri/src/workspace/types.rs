//! Request and response DTOs shared between the workspace and Tauri IPC.

use brixell_core::cost::{CostBreakdown, CostInputs};
use brixell_core::gcode;
use brixell_core::profiles::{FilamentInfo, MachineInfo, ProfileKind};
use brixell_core::settings::{Overrides, SettingDef, SettingValue, Strength};
use brixell_core::tuning::Tuning;
use brixell_core::user_profiles::ProfileField;
use brixell_mesh::MeshReport;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    pub id: u32,
    pub name: String,
    pub source: String,
    pub report: MeshReport,
}

/// What a file told about a part besides its mesh. Slots are the file's own, from 1.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedDetails {
    /// The part's model.
    pub id: u32,
    pub filament: u8,
    pub paint: brixell_mesh::PaintTrees,
    pub settings: Overrides,
    /// Attached to the part, where the file had them.
    pub volumes: Vec<OpenedVolume>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedVolume {
    pub model: ModelInfo,
    pub kind: brixell_mesh::PartKind,
    /// 0 prints with the part's.
    pub filament: u8,
    pub settings: Overrides,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessInfo {
    pub name: String,
    pub layer_height: f64,
    /// Current values of every setting in this preset, for the settings panel.
    pub values: BTreeMap<String, SettingValue>,
    /// One the user saved.
    pub user: bool,
}

/// A profile as the profile editor shows it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileDetail {
    pub name: String,
    pub kind: ProfileKind,
    pub user: bool,
    /// The bundled profile a user profile was copied from.
    pub base: Option<String>,
    pub values: Map<String, Value>,
    pub fields: Vec<ProfileField>,
}

/// What the interface needs to draw the bed and fill the pickers.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterSetup {
    pub machine: MachineInfo,
    pub processes: Vec<ProcessInfo>,
    pub default_process: String,
    pub filaments: Vec<FilamentInfo>,
    pub default_filament: String,
    pub settings: &'static [SettingDef],
    /// Values behind the simple-mode strength picker, lightest first.
    pub strengths: Vec<StrengthPreset>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StrengthPreset {
    pub id: Strength,
    pub values: Overrides,
}

/// One object as placed by the interface.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlacedRequest {
    pub id: u32,
    /// three.js `Matrix4.elements` (column-major), bed coordinates, Z up.
    pub matrix: [f32; 16],
    /// ACE slot, from 1.
    pub filament: u8,
    /// Its own settings, height ranges and attached volumes.
    #[serde(default)]
    pub extras: ExtrasRequest,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtrasRequest {
    #[serde(default)]
    pub settings: Overrides,
    #[serde(default)]
    pub ranges: Vec<RangeRequest>,
    #[serde(default)]
    pub volumes: Vec<VolumeRequest>,
    /// Variable layer height: (z, height) going up; empty for none.
    #[serde(default)]
    pub layer_heights: Vec<(f64, f64)>,
    /// Painted triangles, by index into the part's mesh.
    #[serde(default)]
    pub paint: PaintRequest,
    /// Brim ears put by hand: (x, y, radius), mm on the bed.
    #[serde(default)]
    pub brim_ears: Vec<(f64, f64, f64)>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaintRequest {
    #[serde(default)]
    pub support_enforce: Vec<u32>,
    #[serde(default)]
    pub support_block: Vec<u32>,
    #[serde(default)]
    pub seam_enforce: Vec<u32>,
    #[serde(default)]
    pub seam_block: Vec<u32>,
    /// Walls that print rough.
    #[serde(default)]
    pub fuzzy: Vec<u32>,
    /// (triangle, filament slot from 1).
    #[serde(default)]
    pub colors: Vec<(u32, u8)>,
    /// Triangles painted in part: [triangle, kind, u₁, v₁, u₂, v₂, u₃, v₃]
    /// (see `brixell_core::engine::PaintPiece`).
    #[serde(default)]
    pub pieces: Vec<[u32; 8]>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RangeRequest {
    pub from_z: f64,
    pub to_z: f64,
    #[serde(default)]
    pub settings: Overrides,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum VolumeKindRequest {
    Part,
    Negative,
    Modifier,
    SupportBlocker,
    SupportEnforcer,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeRequest {
    /// Workspace model with its mesh.
    pub id: u32,
    pub kind: VolumeKindRequest,
    /// Model-to-bed matrix, like `PlacedRequest::matrix`.
    pub matrix: [f32; 16],
    #[serde(default)]
    pub settings: Overrides,
    /// Filament slot of its own, from 1; 0 for the part's.
    #[serde(default)]
    pub filament: u8,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectObject {
    pub id: u32,
    /// three.js `Matrix4.elements`, as in `PlacedRequest`.
    pub matrix: [f32; 16],
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedProject {
    pub app: serde_json::Value,
    /// One per saved part, in the saved order.
    pub models: Vec<ModelInfo>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SliceRequest {
    pub machine: String,
    pub process: String,
    #[serde(default)]
    pub overrides: Overrides,
    /// Filament profile per ACE slot, slot 1 first.
    pub filaments: Vec<String>,
    /// The nozzle of each on a printer with two, 0 the left one. Missing:
    /// the one that takes the material, the main one first.
    #[serde(default)]
    pub nozzles: Vec<Option<u8>>,
    /// What this print changes in each of those filaments: temperatures, fan.
    #[serde(default)]
    pub tuning: Vec<Tuning>,
    /// Colour of the filament in each slot, `#RRGGBB`, for the pictures of the
    /// plate and for printers that match slots by colour.
    #[serde(default)]
    pub colors: Vec<String>,
    pub objects: Vec<PlacedRequest>,
    pub cost: CostInputs,
    /// Filament changes set on the preview: (height mm, ACE slot from 1).
    #[serde(default)]
    pub color_changes: Vec<(f64, u8)>,
    /// The person swaps the spools at every filament change.
    #[serde(default)]
    pub manual_changes: bool,
    /// A calibration print: what changes along its height.
    #[serde(default)]
    pub calibration: Option<CalibrationRequest>,
    /// Purge between filaments, set on the "Flushing volumes" window.
    #[serde(default)]
    pub flush: Option<FlushRequest>,
}

/// Orca's `flush_volumes_matrix` (mm³, row = from, column = to, one row per
/// filament sent) and `flush_multiplier`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlushRequest {
    pub volumes: Vec<f64>,
    pub multiplier: f64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalibrationRequest {
    #[serde(default)]
    pub bands: Vec<brixell_core::calibration::Band>,
    /// The speed test goes past the filament's flow limit: raise it to this (mm³/s).
    #[serde(default)]
    pub max_volumetric_speed: Option<f64>,
    /// Tests that change the speed must not be slowed down to cool: the shortest layer, s.
    #[serde(default)]
    pub layer_time: Option<f64>,
}

/// One setting two profiles disagree on (`None`: the profile doesn't set it).
#[derive(Debug, Clone, Serialize)]
pub struct ProfileDiff {
    pub key: String,
    pub a: Option<String>,
    pub b: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogEstimate {
    pub mode: &'static str,
    pub print_seconds: u64,
    pub grams_total: f64,
    pub layer_count: u32,
    pub cost: CostBreakdown,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SliceResult {
    pub engine: brixell_core::engine::EngineInfo,
    pub summary: gcode::GcodeSummary,
    pub cost: CostBreakdown,
    pub gcode_path: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImportedProfile {
    pub kind: ProfileKind,
    pub name: String,
    /// The Brixell profile it was made from.
    pub base: String,
    /// Settings that came from the file and differ from the base.
    pub settings: usize,
    /// The file asked to run commands after slicing; they were left out.
    pub scripts_left_out: bool,
}
