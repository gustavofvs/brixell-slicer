//! The slicer screen's state, kept apart from Tauri so it can be tested
//! like plain Rust: loaded models, profiles and the last slice.

use brixell_core::cost::{self, CostBreakdown, CostInputs};
use brixell_core::engine::{
    CancelToken, HeightRange, ObjectExtras, Paint, PlacedObject, PlateExtras, SliceJob,
    SliceOutput, SlicerEngine, Volume, VolumeKind,
};
use brixell_core::gcode::{self, LayerPaths};
use brixell_core::profiles::{
    FilamentInfo, MachineInfo, ProfileError, ProfileKind, ProfileLibrary,
};
use brixell_core::settings::{self, Overrides, SettingDef, SettingValue, Strength};
use brixell_core::user_profiles::{self, ProfileField};
use brixell_engine::BrixellEngine;
use brixell_mesh::{
    BoolOp, CutError, CutOptions, Mesh, MeshReport, Primitive, PrintabilityReport, TextOptions,
    Transform, WriteItem, analyze_printability, repair_mesh,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};

/// OrcaSlicer refuses a process or filament whose `compatible_printers` does
/// not name the printer. The user's own printers are not in the bundled
/// lists, so the copy handed to the engine names it.
fn allow_printer(values: &mut Map<String, Value>, machine: &str) {
    if let Some(Value::Array(list)) = values.get_mut("compatible_printers")
        && !list.is_empty()
        && !list.iter().any(|v| v.as_str() == Some(machine))
    {
        list.push(Value::String(machine.to_owned()));
    }
}

/// For a user profile (`"from": "User"`) the CLI checks compatibility
/// against the printer named in `inherits`, which our flattened copies leave
/// empty, and refuses the job. Handed over as system profiles, the CLI checks
/// against the printer's own name, which `allow_printer` adds to the lists.
fn as_system(mut values: Map<String, Value>) -> Map<String, Value> {
    if values.get("from").and_then(Value::as_str) == Some("User") {
        values.insert("from".to_owned(), Value::String("system".to_owned()));
    }
    values
}

/// Error sent to the interface: a stable code for the translated message,
/// plus technical detail for the log.
#[derive(Debug, Clone, PartialEq, Serialize, thiserror::Error)]
#[serde(rename_all = "camelCase")]
#[error("{code}: {detail}")]
pub struct AppError {
    pub code: &'static str,
    pub detail: String,
}

impl AppError {
    pub fn new(code: &'static str, detail: impl ToString) -> Self {
        Self {
            code,
            detail: detail.to_string(),
        }
    }
}

impl From<ProfileError> for AppError {
    fn from(e: ProfileError) -> Self {
        Self::new("profile", e)
    }
}

/// A model on the plate.
#[derive(Debug, Clone)]
pub(crate) struct Model {
    name: String,
    source: PathBuf,
    mesh: Mesh,
    report: MeshReport,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    pub id: u32,
    pub name: String,
    pub source: String,
    pub report: MeshReport,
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
    /// (triangle, filament slot from 1).
    #[serde(default)]
    pub colors: Vec<(u32, u8)>,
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
}

/// Where the Brixell settings live inside a project 3MF.
const PROJECT_META: &str = "Metadata/brixell_project.json";
const PROJECT_VERSION: u32 = 1;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectObject {
    pub id: u32,
    /// three.js `Matrix4.elements`, as in `PlacedRequest`.
    pub matrix: [f32; 16],
}

#[derive(Debug, Serialize, Deserialize)]
struct ProjectMeta {
    version: u32,
    matrices: Vec<[f32; 16]>,
    /// Plate and print settings as the app saved them.
    app: serde_json::Value,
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
    pub objects: Vec<PlacedRequest>,
    pub cost: CostInputs,
    /// Filament changes set on the preview: (height mm, ACE slot from 1).
    #[serde(default)]
    pub color_changes: Vec<(f64, u8)>,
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

/// Writes the purge volumes into the process values, in Orca's format
/// (strings), when the matrix is square and matches the filaments sent.
fn apply_flush(values: &mut Map<String, Value>, flush: &FlushRequest, filaments: usize) {
    let n = filaments;
    if n < 2
        || flush.volumes.len() != n * n
        || flush.volumes.iter().any(|v| !v.is_finite() || *v < 0.0)
    {
        return;
    }
    let text = |v: f64| Value::String(format!("{}", v.round()));
    values.insert(
        "flush_volumes_matrix".into(),
        Value::Array(flush.volumes.iter().map(|v| text(*v)).collect()),
    );
    let m = if flush.multiplier.is_finite() {
        flush.multiplier.clamp(0.0, 3.0)
    } else {
        1.0
    };
    values.insert("flush_multiplier".into(), Value::String(format!("{m}")));
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalibrationRequest {
    #[serde(default)]
    pub bands: Vec<brixell_core::calibration::Band>,
    /// The speed test goes past the filament's flow limit: raise it to this (mm³/s).
    #[serde(default)]
    pub max_volumetric_speed: Option<f64>,
}

/// Takes Orca's `post_process` scripts out of the job (printer or process
/// profile), one command per line.
pub fn take_post_process(job: &mut SliceJob) -> Vec<String> {
    let mut out = Vec::new();
    for map in [&mut job.machine, &mut job.process] {
        let lines: Vec<String> = match map.remove("post_process") {
            Some(Value::String(s)) => s.lines().map(str::to_owned).collect(),
            Some(Value::Array(a)) => a
                .iter()
                .filter_map(Value::as_str)
                .flat_map(|s| s.lines().map(str::to_owned).collect::<Vec<_>>())
                .collect(),
            _ => Vec::new(),
        };
        out.extend(
            lines
                .into_iter()
                .map(|l| l.trim().to_owned())
                .filter(|l| !l.is_empty()),
        );
    }
    out
}

/// Runs each script with the G-code path at the end, through the system
/// shell, as Orca does. A script that fails stops the slice with its error.
pub fn run_post_process(scripts: &[String], gcode: &Path) -> Result<(), AppError> {
    let quoted = format!("\"{}\"", gcode.display());
    for script in scripts {
        let line = format!("{script} {quoted}");
        #[cfg(windows)]
        let out = std::process::Command::new("cmd")
            .args(["/C", &line])
            .output();
        #[cfg(not(windows))]
        let out = std::process::Command::new("sh")
            .args(["-c", &line])
            .output();
        let out = out.map_err(|e| AppError::new("postProcessFailed", format!("{script}: {e}")))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr);
            return Err(AppError::new(
                "postProcessFailed",
                format!("{script}: {}", err.trim()),
            ));
        }
    }
    Ok(())
}

/// One setting two profiles disagree on (`None`: the profile doesn't set it).
#[derive(Debug, Clone, Serialize)]
pub struct ProfileDiff {
    pub key: String,
    pub a: Option<String>,
    pub b: Option<String>,
}

/// What the calibration pass needs to know about a job: firmware flavor and
/// the retraction length the slicer used.
pub fn calibration_inputs(job: &SliceJob) -> (String, f64) {
    let num = |v: Option<&Value>| -> Option<f64> {
        match v? {
            Value::Number(n) => n.as_f64(),
            Value::String(s) => s.trim().parse().ok(),
            Value::Array(a) => match a.first()? {
                Value::Number(n) => n.as_f64(),
                Value::String(s) => s.trim().parse().ok(),
                _ => None,
            },
            _ => None,
        }
    };
    let flavor = job
        .machine
        .get("gcode_flavor")
        .and_then(Value::as_str)
        .unwrap_or("marlin")
        .to_owned();
    let retraction = num(job
        .filaments
        .first()
        .and_then(|f| f.get("filament_retraction_length")))
    .or_else(|| num(job.machine.get("retraction_length")))
    .unwrap_or(0.8);
    (flavor, retraction)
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
}

pub const DEFAULT_MACHINE: &str = "Anycubic Kobra 4 0.4 nozzle";
const DEFAULT_PROCESS: &str = "0.20mm Standard @Anycubic Kobra 4 0.4 nozzle";
const DEFAULT_FILAMENT: &str = "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle";

#[derive(Debug, Default)]
pub struct Workspace {
    library: ProfileLibrary,
    /// Where the user's own profiles are saved (None in tests that don't save).
    user_dir: Option<PathBuf>,
    models: HashMap<u32, Model>,
    next_id: u32,
    last_gcode: Option<PathBuf>,
    /// Every G-code sliced this session (one per plate), the only files the
    /// preview and export may read.
    sliced: HashSet<PathBuf>,
}

impl Workspace {
    pub fn new(library: ProfileLibrary) -> Self {
        Self {
            library,
            ..Default::default()
        }
    }

    /// Adds the user's saved profiles and remembers where to save new ones.
    /// Returns the files that could not be read.
    pub fn with_user_profiles(mut self, dir: PathBuf) -> (Self, Vec<ProfileError>) {
        let errors = self.library.load_user_dir(&dir);
        self.user_dir = Some(dir);
        (self, errors)
    }

    pub fn profile_detail(&self, kind: ProfileKind, name: &str) -> Result<ProfileDetail, AppError> {
        let p = self.library.get(kind, name)?;
        Ok(ProfileDetail {
            name: p.name.clone(),
            kind,
            user: p.user,
            base: p.base().map(str::to_owned),
            values: user_profiles::read_fields(p),
            fields: user_profiles::fields_for(kind).copied().collect(),
        })
    }

    /// Orca's "Compare presets": every setting where two profiles of the same
    /// kind differ, by key, with each one's value as text.
    pub fn compare_profiles(
        &self,
        kind: ProfileKind,
        a: &str,
        b: &str,
    ) -> Result<Vec<ProfileDiff>, AppError> {
        const META: &[&str] = &[
            "name",
            "inherits",
            "from",
            "setting_id",
            "instantiation",
            "version",
            "type",
            "filament_id",
            "filament_settings_id",
            "print_settings_id",
            "printer_settings_id",
            "compatible_printers",
            "compatible_printers_condition",
            "compatible_prints",
            "compatible_prints_condition",
            "is_custom_defined",
        ];
        let text = |v: &Value| match v {
            Value::String(s) => s.clone(),
            Value::Array(items) => items
                .iter()
                .map(|i| i.as_str().map_or_else(|| i.to_string(), str::to_owned))
                .collect::<Vec<_>>()
                .join(", "),
            other => other.to_string(),
        };
        let (pa, pb) = (self.library.get(kind, a)?, self.library.get(kind, b)?);
        let keys: std::collections::BTreeSet<&String> =
            pa.values.keys().chain(pb.values.keys()).collect();
        Ok(keys
            .into_iter()
            .filter(|k| !META.contains(&k.as_str()))
            .filter_map(|k| {
                let (va, vb) = (pa.values.get(k).map(text), pb.values.get(k).map(text));
                (va != vb).then(|| ProfileDiff {
                    key: k.clone(),
                    a: va,
                    b: vb,
                })
            })
            .collect())
    }

    /// Saves `base` with the user's changes as the user profile `name`.
    /// Saving under the name of one's own profile updates it; a bundled
    /// profile's name is refused. For a process, `changes` are the settings
    /// panel's values (as in a slice request).
    pub fn save_user_profile(
        &mut self,
        kind: ProfileKind,
        base: &str,
        name: &str,
        changes: &Map<String, Value>,
    ) -> Result<ProfileDetail, AppError> {
        let dir = self
            .user_dir
            .clone()
            .ok_or_else(|| AppError::new("profileSave", "no folder for user profiles"))?;
        let name = user_profiles::check_name(name).map_err(|e| AppError::new("profileName", e))?;
        if self.library.get(kind, name).is_ok_and(|p| !p.user) {
            return Err(AppError::new("profileNameTaken", name));
        }
        let base = self.library.get(kind, base)?.clone();
        let values = match kind {
            ProfileKind::Process => {
                let overrides: Overrides = serde_json::from_value(Value::Object(changes.clone()))
                    .map_err(|e| AppError::new("invalidSetting", e))?;
                settings::apply(&base, &overrides)
                    .map_err(|e| AppError::new("invalidSetting", e))?
            }
            _ => {
                let mut values = base.values.clone();
                user_profiles::apply_fields(&mut values, kind, changes)
                    .map_err(|e| AppError::new("invalidSetting", e))?;
                values
            }
        };
        if kind == ProfileKind::Machine {
            // Refuse what the bed view could not draw.
            let probe = brixell_core::profiles::Profile {
                values: values.clone(),
                ..base.clone()
            };
            MachineInfo::from_profile(&probe)?;
        }
        let values = user_profiles::finish(&base, name, values);
        let saved =
            user_profiles::save(&dir, kind, values).map_err(|e| AppError::new("profileSave", e))?;
        self.library.insert(saved);
        self.profile_detail(kind, name)
    }

    /// Brings in presets from OrcaSlicer or Bambu Studio (a `.json` or a
    /// bundle) as the user's own, each made from the closest Brixell profile
    /// for `machine`: the one it inherits from when we have it, else the
    /// filament of the same material or the process of the nearest layer
    /// height.
    pub fn import_profiles(
        &mut self,
        path: &Path,
        machine: &str,
    ) -> Result<Vec<ImportedProfile>, AppError> {
        let dir = self
            .user_dir
            .clone()
            .ok_or_else(|| AppError::new("profileSave", "no folder for user profiles"))?;
        let bytes = std::fs::read(path).map_err(|e| AppError::new("readFailed", e))?;
        let found = brixell_core::import::read_profiles(&bytes)
            .map_err(|e| AppError::new("profileImport", e))?;
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Importado")
            .to_owned();
        let mut out = Vec::new();
        for raw in found {
            let Some(kind) = brixell_core::import::kind_of(&raw) else {
                continue;
            };
            let Some(base) = self.import_base(kind, &raw, machine) else {
                continue;
            };
            let (values, taken) = brixell_core::import::merge_into(&base, &raw);
            let wanted = brixell_core::import::name_of(&raw).unwrap_or(&stem);
            let wanted = user_profiles::check_name(wanted).unwrap_or("Importado");
            let mut name = wanted.to_owned();
            let mut n = 1;
            while self.library.get(kind, &name).is_ok() {
                n += 1;
                name = if n == 2 {
                    format!("{wanted} (importado)")
                } else {
                    format!("{wanted} (importado {n})")
                };
            }
            if kind == ProfileKind::Machine {
                let probe = brixell_core::profiles::Profile {
                    values: values.clone(),
                    ..base.clone()
                };
                if MachineInfo::from_profile(&probe).is_err() {
                    continue;
                }
            }
            let values = user_profiles::finish(&base, &name, values);
            let saved = user_profiles::save(&dir, kind, values)
                .map_err(|e| AppError::new("profileSave", e))?;
            self.library.insert(saved);
            out.push(ImportedProfile {
                kind,
                name,
                base: base.name.clone(),
                settings: taken,
            });
        }
        if out.is_empty() {
            return Err(AppError::new(
                "profileImport",
                "nothing in the file matched a Brixell profile",
            ));
        }
        Ok(out)
    }

    fn import_base(
        &self,
        kind: ProfileKind,
        raw: &Map<String, Value>,
        machine: &str,
    ) -> Option<brixell_core::profiles::Profile> {
        if let Some(parent) = raw.get("inherits").and_then(Value::as_str)
            && let Ok(p) = self.library.get(kind, parent)
        {
            return Some(p.clone());
        }
        let first = |v: Option<&Value>| -> Option<String> {
            match v? {
                Value::String(s) => Some(s.clone()),
                Value::Array(a) => a.first()?.as_str().map(str::to_owned),
                _ => None,
            }
        };
        match kind {
            ProfileKind::Machine => self.library.get(kind, machine).ok().cloned(),
            ProfileKind::Filament => {
                let material = first(raw.get("filament_type"));
                let all: Vec<_> = self
                    .library
                    .compatible(kind, machine)
                    .filter(|p| !p.user)
                    .collect();
                all.iter()
                    .find(|p| {
                        material.is_some() && first(p.values.get("filament_type")) == material
                    })
                    .or_else(|| all.first())
                    .map(|p| (*p).clone())
            }
            ProfileKind::Process => {
                let want = first(raw.get("layer_height"))
                    .and_then(|s| s.parse::<f64>().ok())
                    .unwrap_or(0.2);
                self.library
                    .compatible(kind, machine)
                    .filter(|p| !p.user)
                    .min_by(|a, b| {
                        let d = |p: &brixell_core::profiles::Profile| {
                            (p.get_f64("layer_height").unwrap_or(0.2) - want).abs()
                        };
                        d(a).total_cmp(&d(b))
                    })
                    .cloned()
            }
        }
    }

    /// Deletes one of the user's profiles and its file.
    pub fn delete_user_profile(&mut self, kind: ProfileKind, name: &str) -> Result<(), AppError> {
        let removed = self.library.remove_user(kind, name)?;
        match std::fs::remove_file(&removed.path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                // Keep the app and the disk in step.
                let path = removed.path.clone();
                self.library.insert(removed);
                Err(AppError::new(
                    "profileDelete",
                    format!("{}: {e}", path.display()),
                ))
            }
            _ => Ok(()),
        }
    }

    pub fn printer_setup(&self, machine: &str) -> Result<PrinterSetup, AppError> {
        let machine_profile = self.library.get(ProfileKind::Machine, machine)?;
        let processes = self
            .library
            .compatible(ProfileKind::Process, machine)
            .map(|p| ProcessInfo {
                name: p.name.clone(),
                layer_height: p.get_f64("layer_height").unwrap_or(0.2),
                values: settings::SETTINGS
                    .iter()
                    .filter_map(|d| Some((d.id.to_owned(), d.read(p)?)))
                    .collect(),
                user: p.user,
            })
            .collect::<Vec<_>>();
        let filaments: Vec<FilamentInfo> = self
            .library
            .compatible(ProfileKind::Filament, machine)
            .map(FilamentInfo::from_profile)
            .collect();
        let pick = |list: Vec<&str>, preferred: &str| {
            if list.contains(&preferred) {
                preferred.to_owned()
            } else {
                list.first().map(|s| (*s).to_owned()).unwrap_or_default()
            }
        };
        Ok(PrinterSetup {
            machine: MachineInfo::from_profile(machine_profile)?,
            default_process: pick(
                processes.iter().map(|p| p.name.as_str()).collect(),
                DEFAULT_PROCESS,
            ),
            default_filament: pick(
                filaments.iter().map(|f| f.name.as_str()).collect(),
                DEFAULT_FILAMENT,
            ),
            processes,
            filaments,
            settings: settings::SETTINGS,
            strengths: Strength::ALL
                .iter()
                .map(|&id| StrengthPreset {
                    id,
                    values: id.overrides(),
                })
                .collect(),
        })
    }

    /// Parses a model file and computes its report without holding the workspace lock.
    pub(crate) fn read_file_models(path: &Path) -> Result<Vec<Model>, AppError> {
        let objects = brixell_mesh::load(path).map_err(|e| {
            let code = match e {
                brixell_mesh::LoadError::UnsupportedFormat(_) => "unsupportedFormat",
                brixell_mesh::LoadError::Empty => "emptyModel",
                brixell_mesh::LoadError::Io(_) => "readFailed",
                _ => "invalidModel",
            };
            AppError::new(code, e)
        })?;
        Ok(objects
            .into_iter()
            .map(|object| {
                let report = object.mesh.report();
                Model {
                    name: object.name,
                    source: path.to_owned(),
                    mesh: object.mesh,
                    report,
                }
            })
            .collect())
    }

    /// Inserts already-parsed models into the workspace map and assigns unique IDs.
    pub(crate) fn insert_loaded_models(&mut self, loaded: Vec<Model>) -> Vec<ModelInfo> {
        let mut infos = Vec::with_capacity(loaded.len());
        for model in loaded {
            self.next_id += 1;
            let id = self.next_id;
            infos.push(model.info(id));
            self.models.insert(id, model);
        }
        infos
    }

    /// Loads a model file. A 3MF may hold several objects.
    #[cfg(test)]
    pub fn open(&mut self, path: &Path) -> Result<Vec<ModelInfo>, AppError> {
        let loaded = Self::read_file_models(path)?;
        Ok(self.insert_loaded_models(loaded))
    }

    /// Saves the plate as a 3MF that other slicers also open, with the Brixell
    /// settings (`app`, opaque here) in `Metadata/brixell_project.json`.
    pub fn save_project(
        &self,
        path: &Path,
        objects: &[ProjectObject],
        app: serde_json::Value,
    ) -> Result<(), AppError> {
        let mut items = Vec::with_capacity(objects.len());
        for o in objects {
            let model = self.model(o.id)?;
            items.push(WriteItem {
                name: &model.name,
                mesh: &model.mesh,
                transform: from_three(&o.matrix),
            });
        }
        let meta = ProjectMeta {
            version: PROJECT_VERSION,
            matrices: objects.iter().map(|o| o.matrix).collect(),
            app,
        };
        let json = serde_json::to_vec_pretty(&meta).map_err(|e| AppError::new("saveFailed", e))?;
        // Write next to the target and rename, so a failed save never leaves half a file.
        let tmp = path.with_extension("3mf.part");
        let file = std::fs::File::create(&tmp).map_err(|e| AppError::new("saveFailed", e))?;
        brixell_mesh::write_3mf(
            std::io::BufWriter::new(file),
            &items,
            &[(PROJECT_META, &json)],
        )
        .and_then(|()| std::fs::rename(&tmp, path))
        .map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            AppError::new("saveFailed", e)
        })
    }

    /// Exports the parts as they sit on the plate: one merged STL, or a plain
    /// 3MF (no Brixell settings) when the path ends in `.3mf`.
    pub fn export_plate(&self, path: &Path, objects: &[ProjectObject]) -> Result<(), AppError> {
        if objects.is_empty() {
            return Err(AppError::new("emptyPlate", "nothing to export"));
        }
        let is_3mf = path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("3mf"));
        let file = std::fs::File::create(path).map_err(|e| AppError::new("saveFailed", e))?;
        let out = std::io::BufWriter::new(file);
        let result = if is_3mf {
            let mut items = Vec::with_capacity(objects.len());
            for o in objects {
                let model = self.model(o.id)?;
                items.push(WriteItem {
                    name: &model.name,
                    mesh: &model.mesh,
                    transform: from_three(&o.matrix),
                });
            }
            brixell_mesh::write_3mf(out, &items, &[])
        } else {
            let mut merged = Mesh::default();
            for o in objects {
                merged.append(&self.model(o.id)?.mesh.transformed(&from_three(&o.matrix)));
            }
            brixell_mesh::write_stl(&merged, out)
        };
        result.map_err(|e| AppError::new("saveFailed", e))
    }

    /// Opens a project saved by Brixell. `Ok(None)` when the 3MF has no Brixell
    /// settings, so the caller can open it as plain models instead.
    pub fn open_project(&mut self, path: &Path) -> Result<Option<OpenedProject>, AppError> {
        let file = std::fs::File::open(path).map_err(|e| AppError::new("readFailed", e))?;
        let Some(bytes) = brixell_mesh::read_3mf_extra(std::io::BufReader::new(file), PROJECT_META)
        else {
            return Ok(None);
        };
        let meta: ProjectMeta =
            serde_json::from_slice(&bytes).map_err(|e| AppError::new("invalidProject", e))?;
        if meta.version > PROJECT_VERSION {
            return Err(AppError::new(
                "invalidProject",
                format!("project version {} is newer than this app", meta.version),
            ));
        }
        let objects = brixell_mesh::load(path).map_err(|e| AppError::new("invalidModel", e))?;
        if objects.len() != meta.matrices.len() {
            return Err(AppError::new(
                "invalidProject",
                "object count does not match the settings",
            ));
        }
        let mut models = Vec::with_capacity(objects.len());
        for (object, matrix) in objects.into_iter().zip(&meta.matrices) {
            // The file holds each part where it sits; take the placement off to
            // get the part back in its own coordinates.
            let undo = from_three(matrix)
                .inverse()
                .ok_or_else(|| AppError::new("invalidProject", "a part has a flat transform"))?;
            let mesh = object.mesh.transformed(&undo);
            let report = mesh.report();
            models.push(self.insert(Model {
                name: object.name,
                source: path.to_owned(),
                mesh,
                report,
            }));
        }
        Ok(Some(OpenedProject {
            app: meta.app,
            models,
        }))
    }

    fn insert(&mut self, model: Model) -> ModelInfo {
        self.next_id += 1;
        let info = model.info(self.next_id);
        self.models.insert(self.next_id, model);
        info
    }

    /// Adds a ready-made shape, `size` mm across.
    pub fn add_primitive(&mut self, kind: Primitive, size: f32) -> Result<ModelInfo, AppError> {
        if !(1.0..=1000.0).contains(&size) {
            return Err(AppError::new("invalidJob", format!("size {size}")));
        }
        let mesh = kind.mesh(size);
        let report = mesh.report();
        Ok(self.insert(Model {
            name: kind.name().to_owned(),
            source: PathBuf::new(),
            mesh,
            report,
        }))
    }

    /// A second copy of a model, without reading its file again.
    pub fn duplicate(&mut self, id: u32) -> Result<ModelInfo, AppError> {
        let copy = self.model(id)?.clone();
        Ok(self.insert(copy))
    }

    /// Splits a part into its loose pieces where it sits on the plate
    /// (`matrix`, as the slicer gets it). Pieces come in plate coordinates,
    /// biggest first, named "{name} 1", "{name} 2"…; the original stays for undo.
    pub fn split(&mut self, id: u32, matrix: &[f32; 16]) -> Result<Vec<ModelInfo>, AppError> {
        let model = self.model(id)?;
        let placed = model.mesh.transformed(&from_three(matrix));
        let parts = brixell_mesh::split_parts(&placed);
        if parts.len() < 2 {
            return Err(AppError::new("splitOnePiece", model.name.clone()));
        }
        let stem = stem(&model.name);
        let source = model.source.clone();
        Ok(parts
            .into_iter()
            .enumerate()
            .map(|(i, mesh)| {
                let report = mesh.report();
                self.insert(Model {
                    name: format!("{stem} {}", i + 1),
                    source: source.clone(),
                    mesh,
                    report,
                })
            })
            .collect())
    }

    /// Cuts a part where it sits on the plate (`matrix`, as the slicer gets
    /// it) with a plane, maybe tilted, and adds connectors (see
    /// `brixell_mesh::cut_with`). Returns the bottom half, the top half and
    /// any loose pins, in plate coordinates; the original stays for undo.
    pub fn cut(
        &mut self,
        id: u32,
        matrix: &[f32; 16],
        opts: &CutOptions,
    ) -> Result<Vec<ModelInfo>, AppError> {
        let model = self.model(id)?;
        let placed = model.mesh.transformed(&from_three(matrix));
        let parts = brixell_mesh::cut_with(&placed, opts).map_err(|e| match e {
            CutError::Missed => AppError::new("cutMissed", model.name.clone()),
            CutError::ConnectorsDontFit => AppError::new("connectorsDontFit", model.name.clone()),
            CutError::Boolean(b) => AppError::new("booleanFailed", b),
        })?;
        let stem = stem(&model.name);
        let source = model.source.clone();
        let mut out = vec![
            (parts.below, format!("{stem} (A)")),
            (parts.above, format!("{stem} (B)")),
        ];
        for (i, pin) in parts.dowels.into_iter().enumerate() {
            out.push((pin, format!("{stem} pino {}", i + 1)));
        }
        Ok(out
            .into_iter()
            .map(|(mesh, name)| {
                let report = mesh.report();
                self.insert(Model {
                    name,
                    source: source.clone(),
                    mesh,
                    report,
                })
            })
            .collect())
    }

    /// Orca's boolean tool: `base` and then each of `others` in turn (union,
    /// subtraction or intersection), all where they sit on the plate. The
    /// result is a new part in plate coordinates; the originals stay for undo.
    pub fn boolean(
        &mut self,
        base: (u32, &[f32; 16]),
        others: &[(u32, [f32; 16], BoolOp)],
    ) -> Result<ModelInfo, AppError> {
        let first = self.model(base.0)?;
        let name = first.name.clone();
        let source = first.source.clone();
        let mut mesh = first.mesh.transformed(&from_three(base.1));
        for (id, matrix, op) in others {
            let other = self.model(*id)?.mesh.transformed(&from_three(matrix));
            mesh = brixell_mesh::boolean(&mesh, &other, *op).map_err(|e| match e {
                brixell_mesh::BooleanError::NotClosed(d) => AppError::new("booleanNotClosed", d),
                brixell_mesh::BooleanError::Empty => AppError::new("booleanEmpty", ""),
                brixell_mesh::BooleanError::Failed(d) => AppError::new("booleanFailed", d),
            })?;
        }
        let report = mesh.report();
        Ok(self.insert(Model {
            name,
            source,
            mesh,
            report,
        }))
    }

    /// A calibration test shape (see `brixell_mesh::calibration_mesh`).
    pub fn add_calibration(
        &mut self,
        shape: brixell_mesh::CalibrationShape,
        labels: &[String],
        height: f32,
        name: &str,
    ) -> Result<ModelInfo, AppError> {
        let mesh = brixell_mesh::calibration_mesh(shape, labels, height);
        if mesh.triangles.is_empty() {
            return Err(AppError::new("invalidJob", "empty calibration shape"));
        }
        let report = mesh.report();
        Ok(self.insert(Model {
            name: name.to_owned(),
            source: PathBuf::new(),
            mesh,
            report,
        }))
    }

    /// 3D text in one of the computer's fonts, lying on the plate.
    pub fn add_text(&mut self, opts: &TextOptions) -> Result<ModelInfo, AppError> {
        let mesh = brixell_mesh::text_mesh(opts).map_err(|e| AppError::new("textFailed", e))?;
        let report = mesh.report();
        let name: String = opts
            .text
            .lines()
            .next()
            .unwrap_or_default()
            .chars()
            .take(24)
            .collect();
        Ok(self.insert(Model {
            name,
            source: PathBuf::new(),
            mesh,
            report,
        }))
    }

    /// Printers the user can pick: machine profiles meant to be used directly.
    pub fn printers(&self) -> Vec<MachineInfo> {
        self.library
            .of_kind(ProfileKind::Machine)
            .filter(|p| p.get_str("instantiation") != Some("false"))
            .filter_map(|p| MachineInfo::from_profile(p).ok())
            .collect()
    }

    pub fn remove(&mut self, id: u32) {
        self.models.remove(&id);
    }

    /// Packs a mesh for the 3D view: vertex count, triangle count (u32),
    /// positions (f32 x, y, z) and indices (u32), little-endian.
    pub fn mesh_bytes(&self, id: u32) -> Result<Vec<u8>, AppError> {
        Ok(Self::pack_mesh_bytes(&self.model(id)?.mesh))
    }

    pub fn pack_mesh_bytes(m: &Mesh) -> Vec<u8> {
        let mut out = Vec::with_capacity(8 + m.vertices.len() * 12 + m.triangles.len() * 12);
        out.extend_from_slice(&(m.vertices.len() as u32).to_le_bytes());
        out.extend_from_slice(&(m.triangles.len() as u32).to_le_bytes());
        for v in &m.vertices {
            for f in [v.x, v.y, v.z] {
                out.extend_from_slice(&f.to_le_bytes());
            }
        }
        for t in &m.triangles {
            for i in t {
                out.extend_from_slice(&i.to_le_bytes());
            }
        }
        out
    }

    pub fn clone_mesh(&self, id: u32) -> Result<Mesh, AppError> {
        Ok(self.model(id)?.mesh.clone())
    }

    pub fn apply_repaired_mesh(
        &mut self,
        id: u32,
        repaired: Mesh,
        mesh_report: MeshReport,
    ) -> Result<ModelInfo, AppError> {
        let model = self
            .models
            .get_mut(&id)
            .ok_or_else(|| AppError::new("modelNotFound", format!("model {id}")))?;
        model.mesh = repaired;
        model.report = mesh_report;
        Ok(model.info(id))
    }

    /// Fewer triangles for a part (Orca's "Simplify model"): `share` of
    /// them is kept, 0.01 to 1.
    pub fn simplify_model(&mut self, id: u32, share: f64) -> Result<ModelInfo, AppError> {
        let model = self
            .models
            .get_mut(&id)
            .ok_or_else(|| AppError::new("modelNotFound", format!("model {id}")))?;
        // The simplifier works on shared vertices: weld a soup (STL) first.
        let (welded, _) = repair_mesh(&model.mesh);
        let target = (welded.triangles.len() as f64 * share.clamp(0.01, 1.0)).round() as usize;
        model.mesh = brixell_mesh::simplify(&welded, target);
        model.report = model.mesh.report();
        Ok(model.info(id))
    }

    /// Reads the part's file again (Orca's "Reload from disk"), keeping its
    /// place on the plate. From a file with several objects, the one with
    /// the same name is taken, or all of them together.
    pub fn reload_model(&mut self, id: u32) -> Result<ModelInfo, AppError> {
        let (source, name) = {
            let m = self.model(id)?;
            (m.source.clone(), m.name.clone())
        };
        if source.as_os_str().is_empty() || !source.exists() {
            return Err(AppError::new("sourceMissing", source.display().to_string()));
        }
        let objects = load_objects(&source)?;
        let mesh = match objects.iter().find(|o| o.name == name) {
            Some(o) if objects.len() > 1 => o.mesh.clone(),
            _ => merge(objects),
        };
        self.put_mesh(id, None, mesh)
    }

    /// Swaps the part's shape for another file (Orca's "Replace with STL"),
    /// keeping its place, turn, size and filament.
    pub fn replace_model(&mut self, id: u32, path: &Path) -> Result<ModelInfo, AppError> {
        let (name, mesh) = Self::load_merged_mesh(path)?;
        let model = self
            .models
            .get_mut(&id)
            .ok_or_else(|| AppError::new("modelNotFound", format!("model {id}")))?;
        model.source = path.to_owned();
        self.put_mesh(id, Some(name), mesh)
    }

    fn put_mesh(
        &mut self,
        id: u32,
        name: Option<String>,
        mesh: Mesh,
    ) -> Result<ModelInfo, AppError> {
        let model = self
            .models
            .get_mut(&id)
            .ok_or_else(|| AppError::new("modelNotFound", format!("model {id}")))?;
        if let Some(name) = name {
            model.name = name;
        }
        model.mesh = mesh;
        model.report = model.mesh.report();
        Ok(model.info(id))
    }

    pub fn load_merged_mesh(path: &Path) -> Result<(String, Mesh), AppError> {
        let objects = load_objects(path)?;
        let name = objects
            .first()
            .map(|o| o.name.clone())
            .unwrap_or_else(|| "model".to_owned());
        Ok((name, merge(objects)))
    }

    pub fn inspect_file(
        path: &Path,
        nozzle_diameter: f32,
        overhang_angle_deg: f32,
    ) -> Result<PrintabilityReport, AppError> {
        let (_, mesh) = Self::load_merged_mesh(path)?;
        Ok(analyze_printability(
            &mesh,
            nozzle_diameter,
            overhang_angle_deg,
        ))
    }

    pub fn preview_mesh_bytes(path: &Path) -> Result<Vec<u8>, AppError> {
        let (_, mesh) = Self::load_merged_mesh(path)?;
        Ok(Self::pack_mesh_bytes(&mesh))
    }

    #[allow(clippy::too_many_arguments)]
    pub fn estimate_file(
        &self,
        path: &Path,
        machine_name: &str,
        process_name: &str,
        overrides: &Overrides,
        filament_name: &str,
        cost_inputs: &CostInputs,
        scale: f32,
        work_dir: PathBuf,
    ) -> Result<CatalogEstimate, AppError> {
        let (name, raw_mesh) = Self::load_merged_mesh(path)?;
        let scale = if scale.is_finite() && scale > 0.01 {
            scale
        } else {
            1.0
        };
        let mut mesh = if (scale - 1.0).abs() > 1e-4 {
            raw_mesh.transformed(&Transform::scale(scale))
        } else {
            raw_mesh
        };

        let machine_profile = self.library.get(ProfileKind::Machine, machine_name)?;
        let machine = MachineInfo::from_profile(machine_profile)?;
        let process = self.library.get(ProfileKind::Process, process_name)?;
        let mut process_values =
            settings::apply(process, overrides).map_err(|e| AppError::new("invalidSetting", e))?;
        allow_printer(&mut process_values, machine_name);

        let filament_profile = self.library.get(ProfileKind::Filament, filament_name)?;
        let filament_info = FilamentInfo::from_profile(filament_profile);
        let mut filament_values = filament_profile.values.clone();
        allow_printer(&mut filament_values, machine_name);

        if let Some(b) = mesh.bounds() {
            let center = b.center();
            let shift = Transform {
                m: [
                    [1.0, 0.0, 0.0, machine.bed_size[0] as f32 * 0.5 - center.x],
                    [0.0, 1.0, 0.0, machine.bed_size[1] as f32 * 0.5 - center.y],
                    [0.0, 0.0, 1.0, -b.min.z],
                ],
            };
            mesh = mesh.transformed(&shift);
        }

        if check_fits(&name, &mesh, &machine).is_ok() {
            let job = SliceJob {
                objects: vec![PlacedObject {
                    name: name.clone(),
                    mesh: mesh.clone(),
                    filament: 1,
                    extras: Default::default(),
                }],
                machine: machine_profile.values.clone(),
                process: process_values.clone(),
                filaments: vec![filament_values],
                work_dir: work_dir.clone(),
                plate: Default::default(),
            };
            if job.validate().is_ok()
                && let Ok(out) = BrixellEngine::new().slice(&job, &CancelToken::default())
                && let Ok(cost) = cost::compute(
                    &out.summary.grams_per_filament,
                    out.summary.print_seconds,
                    cost_inputs,
                )
            {
                let grams_total: f64 = out.summary.grams_per_filament.iter().sum();
                let _ = std::fs::remove_dir_all(&work_dir);
                return Ok(CatalogEstimate {
                    mode: "sliced",
                    print_seconds: out.summary.print_seconds,
                    grams_total: (grams_total * 10.0).round() / 10.0,
                    layer_count: out.summary.layer_count,
                    cost,
                });
            }
        }
        let _ = std::fs::remove_dir_all(&work_dir);

        // Fast volumetric fallback when mesh is non-manifold or larger than bed before scaling.
        let report = mesh.report();
        let infill_pct = overrides
            .get("sparse_infill_density")
            .and_then(|v| match v {
                SettingValue::Number(n) => Some(*n),
                _ => None,
            })
            .unwrap_or(15.0)
            .clamp(0.0, 100.0)
            / 100.0;
        let walls = overrides
            .get("wall_loops")
            .and_then(|v| match v {
                SettingValue::Number(n) => Some(*n),
                _ => None,
            })
            .unwrap_or(2.0)
            .clamp(1.0, 10.0);
        let layer_h = overrides
            .get("layer_height")
            .and_then(|v| match v {
                SettingValue::Number(n) => Some(*n),
                _ => None,
            })
            .unwrap_or(0.2)
            .clamp(0.04, 0.36);

        let shell_mm3 = report.surface_area_mm2 * walls * machine.nozzle_diameter * 0.9;
        let vol_mm3 = if report.volume_mm3 > 1.0 {
            report.volume_mm3
        } else {
            let s = report.bounds.size();
            f64::from(s.x * s.y * s.z) * 0.35
        };
        let used_mm3 = shell_mm3.min(vol_mm3) + (vol_mm3 - shell_mm3.min(vol_mm3)) * infill_pct;
        let grams_total = ((used_mm3 / 1000.0) * filament_info.density).max(0.1);
        let flow_mm3_s = 10.0;
        let print_seconds = ((used_mm3 / flow_mm3_s) * 1.35).round().max(60.0) as u64;
        let layer_count = (f64::from(report.bounds.size().z) / layer_h)
            .ceil()
            .max(1.0) as u32;
        let cost = cost::compute(&[grams_total], print_seconds, cost_inputs)
            .map_err(|e| AppError::new("invalidCost", e))?;

        Ok(CatalogEstimate {
            mode: "fast",
            print_seconds,
            grams_total: (grams_total * 10.0).round() / 10.0,
            layer_count,
            cost,
        })
    }

    fn model(&self, id: u32) -> Result<&Model, AppError> {
        self.models
            .get(&id)
            .ok_or_else(|| AppError::new("modelNotFound", format!("model {id}")))
    }

    /// Turns the interface's request into a job the engine can run.
    pub fn build_job(&self, req: &SliceRequest, work_dir: PathBuf) -> Result<SliceJob, AppError> {
        let machine_profile = self.library.get(ProfileKind::Machine, &req.machine)?;
        let machine = MachineInfo::from_profile(machine_profile)?;
        let process = self.library.get(ProfileKind::Process, &req.process)?;
        let mut process_values = settings::apply(process, &req.overrides)
            .map_err(|e| AppError::new("invalidSetting", e))?;
        allow_printer(&mut process_values, &req.machine);
        let mut process_values = as_system(process_values);
        if let Some(flush) = &req.flush {
            apply_flush(&mut process_values, flush, req.filaments.len());
        }
        if req.filaments.is_empty() {
            return Err(AppError::new("noFilament", "no filament selected"));
        }
        let filaments = req
            .filaments
            .iter()
            .map(|name| {
                let mut values = self
                    .library
                    .get(ProfileKind::Filament, name)?
                    .values
                    .clone();
                allow_printer(&mut values, &req.machine);
                Ok(as_system(values))
            })
            .collect::<Result<Vec<_>, AppError>>()?;
        let mut filaments = filaments;
        if let Some(mvs) = req
            .calibration
            .as_ref()
            .and_then(|c| c.max_volumetric_speed)
        {
            for f in &mut filaments {
                f.insert(
                    "filament_max_volumetric_speed".into(),
                    Value::Array(vec![Value::String(format!("{mvs}"))]),
                );
            }
        }

        let mut objects = Vec::with_capacity(req.objects.len());
        for placed in &req.objects {
            let model = self.model(placed.id)?;
            let mesh = model.mesh.transformed(&from_three(&placed.matrix));
            // Its volumes go down with it, so they stay where they were put.
            let drop = mesh.bounds().map_or(0.0, |b| b.min.z);
            let mesh = drop_to_bed(mesh);
            check_fits(&model.name, &mesh, &machine)?;
            let extras = self.object_extras(&placed.extras, drop)?;
            objects.push(PlacedObject {
                name: model.name.clone(),
                mesh,
                filament: placed.filament,
                extras,
            });
        }
        if objects.is_empty() {
            return Err(AppError::new("emptyPlate", "nothing on the plate"));
        }

        let job = SliceJob {
            objects,
            machine: as_system(machine_profile.values.clone()),
            process: process_values,
            filaments,
            work_dir,
            plate: PlateExtras {
                color_changes: req.color_changes.clone(),
            },
        };
        job.validate().map_err(|e| AppError::new("invalidJob", e))?;
        Ok(job)
    }

    /// Adaptive layer heights for a part as it sits on the plate.
    pub fn adaptive_layers(
        &self,
        id: u32,
        matrix: &[f32; 16],
        machine: &str,
        quality: f64,
    ) -> Result<Vec<(f64, f64)>, AppError> {
        let m = MachineInfo::from_profile(self.library.get(ProfileKind::Machine, machine)?)?;
        let model = self.model(id)?;
        let mesh = drop_to_bed(model.mesh.transformed(&from_three(matrix)));
        Ok(brixell_mesh::adaptive_layers(
            &mesh,
            m.min_layer_height,
            m.max_layer_height,
            quality,
        ))
    }

    /// An object's own settings, height ranges and volumes for the engine.
    /// `drop` is how far the object went down to the bed.
    fn object_extras(&self, req: &ExtrasRequest, drop: f32) -> Result<ObjectExtras, AppError> {
        let orca =
            |o: &Overrides| settings::to_orca(o).map_err(|e| AppError::new("invalidSetting", e));
        let lower = Transform {
            m: [
                [1.0, 0.0, 0.0, 0.0],
                [0.0, 1.0, 0.0, 0.0],
                [0.0, 0.0, 1.0, -drop],
            ],
        };
        let mut volumes = Vec::with_capacity(req.volumes.len());
        for v in &req.volumes {
            let model = self.model(v.id)?;
            let mesh = model
                .mesh
                .transformed(&from_three(&v.matrix))
                .transformed(&lower);
            volumes.push(Volume {
                kind: match v.kind {
                    VolumeKindRequest::Part => VolumeKind::Part,
                    VolumeKindRequest::Negative => VolumeKind::Negative,
                    VolumeKindRequest::Modifier => VolumeKind::Modifier,
                    VolumeKindRequest::SupportBlocker => VolumeKind::SupportBlocker,
                    VolumeKindRequest::SupportEnforcer => VolumeKind::SupportEnforcer,
                },
                mesh,
                settings: orca(&v.settings)?,
            });
        }
        let ranges = req
            .ranges
            .iter()
            .map(|r| {
                Ok(HeightRange {
                    from_z: r.from_z,
                    to_z: r.to_z,
                    settings: orca(&r.settings)?,
                })
            })
            .collect::<Result<Vec<_>, AppError>>()?;
        Ok(ObjectExtras {
            settings: orca(&req.settings)?,
            ranges,
            volumes,
            layer_heights: req.layer_heights.clone(),
            paint: Paint {
                support_enforce: req.paint.support_enforce.clone(),
                support_block: req.paint.support_block.clone(),
                seam_enforce: req.paint.seam_enforce.clone(),
                seam_block: req.paint.seam_block.clone(),
                colors: req.paint.colors.clone(),
            },
        })
    }

    /// Prices the slice with the user's numbers and keeps the G-code for the preview.
    pub fn finish_slice(
        &mut self,
        out: SliceOutput,
        inputs: &CostInputs,
    ) -> Result<SliceResult, AppError> {
        let cost = cost::compute(
            &out.summary.grams_per_filament,
            out.summary.print_seconds,
            inputs,
        )
        .map_err(|e| AppError::new("invalidCost", e))?;
        self.last_gcode = Some(out.gcode_path.clone());
        self.sliced.insert(out.gcode_path.clone());
        Ok(SliceResult {
            engine: out.engine,
            summary: out.summary,
            cost,
            gcode_path: out.gcode_path.to_string_lossy().into_owned(),
        })
    }

    /// What the printer runs for a pause (`machine_pause_gcode`); `M600` when the profile has none.
    pub fn pause_gcode(&self, machine: &str) -> String {
        self.library
            .get(ProfileKind::Machine, machine)
            .ok()
            .and_then(|p| p.get_str("machine_pause_gcode"))
            .filter(|g| !g.trim().is_empty())
            .unwrap_or("M600")
            .to_owned()
    }

    /// The G-code of one plate's slice (by the path its result gave), or the
    /// last slice. Only files this session sliced, so the frontend can't read
    /// anything else through it.
    pub fn gcode(&self, requested: Option<&str>) -> Result<PathBuf, AppError> {
        match requested {
            None => self
                .last_gcode
                .clone()
                .ok_or_else(|| AppError::new("noSlice", "nothing sliced yet")),
            Some(p) => self
                .sliced
                .get(Path::new(p))
                .cloned()
                .ok_or_else(|| AppError::new("noSlice", "unknown slice")),
        }
    }
}

impl Model {
    fn info(&self, id: u32) -> ModelInfo {
        ModelInfo {
            id,
            name: self.name.clone(),
            source: self.source.to_string_lossy().into_owned(),
            report: self.report.clone(),
        }
    }
}

fn load_objects(path: &Path) -> Result<Vec<brixell_mesh::LoadedObject>, AppError> {
    brixell_mesh::load(path).map_err(|e| {
        let code = match e {
            brixell_mesh::LoadError::UnsupportedFormat(_) => "unsupportedFormat",
            brixell_mesh::LoadError::Empty => "emptyModel",
            brixell_mesh::LoadError::Io(_) => "readFailed",
            _ => "invalidModel",
        };
        AppError::new(code, e)
    })
}

fn merge(objects: Vec<brixell_mesh::LoadedObject>) -> Mesh {
    let mut merged = Mesh::default();
    for obj in objects {
        merged.append(&obj.mesh);
    }
    merged
}

/// three.js matrices are column-major: element 12 is the x translation.
/// A part's name without the file extension.
fn stem(name: &str) -> String {
    name.rsplit_once('.').map_or(name, |(s, _)| s).to_owned()
}

fn from_three(e: &[f32; 16]) -> Transform {
    Transform {
        m: [
            [e[0], e[4], e[8], e[12]],
            [e[1], e[5], e[9], e[13]],
            [e[2], e[6], e[10], e[14]],
        ],
    }
}

/// Moves the mesh so its lowest point touches the bed.
fn drop_to_bed(mesh: Mesh) -> Mesh {
    let Some(b) = mesh.bounds() else { return mesh };
    if b.min.z == 0.0 {
        return mesh;
    }
    let lift = Transform {
        m: [
            [1.0, 0.0, 0.0, 0.0],
            [0.0, 1.0, 0.0, 0.0],
            [0.0, 0.0, 1.0, -b.min.z],
        ],
    };
    mesh.transformed(&lift)
}

/// Half a millimetre of slack for rounding at the bed edges.
const FIT_TOLERANCE: f32 = 0.5;

fn check_fits(name: &str, mesh: &Mesh, machine: &MachineInfo) -> Result<(), AppError> {
    let b = mesh
        .bounds()
        .ok_or_else(|| AppError::new("emptyModel", name.to_owned()))?;
    let [w, d] = machine.bed_size;
    let (w, d, h) = (w as f32, d as f32, machine.max_height as f32);
    let t = FIT_TOLERANCE;
    if b.min.x < -t || b.min.y < -t || b.max.x > w + t || b.max.y > d + t {
        return Err(AppError::new("outsideBed", name.to_owned()));
    }
    if b.max.z > h + t {
        return Err(AppError::new("tooTall", name.to_owned()));
    }
    Ok(())
}

/// Packs tool paths for the preview: layer count (u32), then per layer
/// z (f32), segment count (u32), travel seconds (f32), segments (f32 × 4
/// each), features (u8 each), tools (u8 each), zero-padded to 4 bytes, then
/// G-code lines (u32 each) and seconds (f32 each).
pub fn pack_toolpaths(layers: &[LayerPaths]) -> Vec<u8> {
    let total_bytes: usize = 4 + layers
        .iter()
        .map(|l| {
            let n = l.features.len();
            let head = 12 + n * 16 + n * 2;
            let aligned1 = (head + 3) & !3;
            let tail = n * 4 + n * 4 + n * 12;
            (aligned1 + tail + 3) & !3
        })
        .sum::<usize>();
    let mut out = Vec::with_capacity(total_bytes);
    out.extend_from_slice(&(layers.len() as u32).to_le_bytes());
    for l in layers {
        out.extend_from_slice(&l.z.to_le_bytes());
        out.extend_from_slice(&(l.features.len() as u32).to_le_bytes());
        out.extend_from_slice(&l.travel_seconds.to_le_bytes());
        for f in &l.segments {
            out.extend_from_slice(&f.to_le_bytes());
        }
        out.extend_from_slice(&l.features);
        out.extend_from_slice(&l.tools);
        while out.len() % 4 != 0 {
            out.push(0);
        }
        for n in &l.lines {
            out.extend_from_slice(&n.to_le_bytes());
        }
        for s in &l.seconds {
            out.extend_from_slice(&s.to_le_bytes());
        }
        // Preview colors: speed, width, height, fan, temperature and flow of
        // each segment, as u16 (0.1 mm/s, µm, µm, 0.01 %, 0.1 °C, 0.01 mm³/s).
        let n = l.features.len();
        let quantized: [(&[f32], f32); 6] = [
            (&l.speeds, 10.0),
            (&l.widths, 1000.0),
            (&l.heights, 1000.0),
            (&l.fans, 100.0),
            (&l.temps, 10.0),
            (&l.flows, 100.0),
        ];
        for (values, scale) in quantized {
            for i in 0..n {
                let v = values.get(i).copied().unwrap_or(0.0) * scale;
                out.extend_from_slice(&(v.round().clamp(0.0, 65535.0) as u16).to_le_bytes());
            }
        }
        while out.len() % 4 != 0 {
            out.push(0);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use brixell_core::settings::SettingValue;

    fn library() -> ProfileLibrary {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../resources/profiles");
        ProfileLibrary::load_dir(&dir).unwrap()
    }

    fn write_cube(dir: &Path, name: &str, size: f32) -> PathBuf {
        use brixell_mesh::Vec3;
        let s = size;
        let v = |x: f32, y: f32, z: f32| Vec3::new(x, y, z);
        let mesh = Mesh {
            vertices: vec![
                v(0.0, 0.0, 0.0),
                v(s, 0.0, 0.0),
                v(s, s, 0.0),
                v(0.0, s, 0.0),
                v(0.0, 0.0, s),
                v(s, 0.0, s),
                v(s, s, s),
                v(0.0, s, s),
            ],
            triangles: vec![
                [0, 2, 1],
                [0, 3, 2],
                [4, 5, 6],
                [4, 6, 7],
                [0, 1, 5],
                [0, 5, 4],
                [1, 2, 6],
                [1, 6, 5],
                [2, 3, 7],
                [2, 7, 6],
                [3, 0, 4],
                [3, 4, 7],
            ],
        };
        let path = dir.join(name);
        brixell_mesh::write_stl(&mesh, std::fs::File::create(&path).unwrap()).unwrap();
        path
    }

    fn translate(x: f32, y: f32, z: f32) -> [f32; 16] {
        [
            1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, x, y, z, 1.0,
        ]
    }

    fn request(objects: Vec<PlacedRequest>) -> SliceRequest {
        SliceRequest {
            machine: DEFAULT_MACHINE.into(),
            process: DEFAULT_PROCESS.into(),
            overrides: Overrides::from([("wall_loops".into(), SettingValue::Number(3.0))]),
            filaments: vec![DEFAULT_FILAMENT.into()],
            objects,
            cost: CostInputs::default(),
            color_changes: Default::default(),
            calibration: Default::default(),
            flush: None,
        }
    }

    #[test]
    fn flush_volumes_go_into_the_process() {
        let mut values = Map::new();
        let flush = FlushRequest {
            volumes: vec![0.0, 150.4, 320.0, 0.0],
            multiplier: 1.2,
        };
        apply_flush(&mut values, &flush, 2);
        assert_eq!(
            values["flush_volumes_matrix"],
            serde_json::json!(["0", "150", "320", "0"])
        );
        assert_eq!(values["flush_multiplier"], serde_json::json!("1.2"));

        // A matrix that does not match the filaments sent is left out.
        let mut values = Map::new();
        apply_flush(&mut values, &flush, 3);
        apply_flush(&mut values, &flush, 1);
        assert!(values.is_empty());
    }

    #[test]
    fn setup_lists_kobra_presets_and_defaults() {
        let ws = Workspace::new(library());
        let setup = ws.printer_setup(DEFAULT_MACHINE).unwrap();
        assert_eq!(setup.processes.len(), 9);
        assert_eq!(setup.default_process, DEFAULT_PROCESS);
        assert_eq!(setup.default_filament, DEFAULT_FILAMENT);
        let p = setup
            .processes
            .iter()
            .find(|p| p.name == DEFAULT_PROCESS)
            .unwrap();
        assert_eq!(p.values["wall_loops"], SettingValue::Number(2.0));
        assert_eq!(p.values.len(), settings::SETTINGS.len());
    }

    #[test]
    fn opens_models_and_packs_meshes() {
        let dir = tempfile::tempdir().unwrap();
        let mut ws = Workspace::new(library());
        let infos = ws.open(&write_cube(dir.path(), "cubo.stl", 20.0)).unwrap();
        assert_eq!(infos.len(), 1);
        assert_eq!(infos[0].name, "cubo");
        assert!(infos[0].report.is_watertight);
        let bytes = ws.mesh_bytes(infos[0].id).unwrap();
        assert_eq!(&bytes[..4], &8u32.to_le_bytes());
        assert_eq!(bytes.len(), 8 + 8 * 12 + 12 * 12);
    }

    #[test]
    fn reloads_replaces_and_simplifies_a_part() {
        let dir = tempfile::tempdir().unwrap();
        let mut ws = Workspace::new(library());
        let path = write_cube(dir.path(), "a.stl", 20.0);
        let id = ws.open(&path).unwrap()[0].id;
        // The file changes on disk: reload picks up the new size, same id.
        write_cube(dir.path(), "a.stl", 30.0);
        let info = ws.reload_model(id).unwrap();
        assert_eq!(info.id, id);
        assert!((info.report.bounds.size().x - 30.0).abs() < 1e-4);
        // Replace with another file: new name and shape.
        let other = write_cube(dir.path(), "b.stl", 5.0);
        let info = ws.replace_model(id, &other).unwrap();
        assert_eq!(info.name, "b");
        assert!((info.report.bounds.size().x - 5.0).abs() < 1e-4);
        // A gone file says so.
        std::fs::remove_file(&other).unwrap();
        assert_eq!(ws.reload_model(id).unwrap_err().code, "sourceMissing");
        // A cube cannot get simpler than its 12 triangles' outline; it stays a closed box.
        let info = ws.simplify_model(id, 0.5).unwrap();
        assert!(info.report.triangle_count <= 12);
    }

    #[test]
    fn builds_a_job_with_positions_and_overrides() {
        let dir = tempfile::tempdir().unwrap();
        let mut ws = Workspace::new(library());
        let id = ws.open(&write_cube(dir.path(), "a.stl", 20.0)).unwrap()[0].id;
        // Placed in the middle of the bed and lifted 5 mm: it must drop to the bed.
        let job = ws
            .build_job(
                &request(vec![PlacedRequest {
                    id,
                    matrix: translate(120.0, 120.0, 5.0),
                    filament: 1,
                    extras: Default::default(),
                }]),
                dir.path().join("w"),
            )
            .unwrap();
        let b = job.objects[0].mesh.bounds().unwrap();
        assert_eq!((b.min.x, b.min.y, b.min.z), (120.0, 120.0, 0.0));
        assert_eq!(job.process["wall_loops"], "3");
        assert_eq!(job.filaments.len(), 1);
    }

    #[test]
    fn builds_a_job_with_object_settings_ranges_and_volumes() {
        let dir = tempfile::tempdir().unwrap();
        let mut ws = Workspace::new(library());
        let id = ws.open(&write_cube(dir.path(), "a.stl", 20.0)).unwrap()[0].id;
        let hole = ws.open(&write_cube(dir.path(), "b.stl", 5.0)).unwrap()[0].id;
        let extras = ExtrasRequest {
            settings: Overrides::from([(
                "sparse_infill_density".into(),
                SettingValue::Number(40.0),
            )]),
            ranges: vec![RangeRequest {
                from_z: 0.0,
                to_z: 4.0,
                settings: Overrides::from([("wall_loops".into(), SettingValue::Number(5.0))]),
            }],
            volumes: vec![VolumeRequest {
                id: hole,
                kind: VolumeKindRequest::Negative,
                matrix: translate(125.0, 125.0, 7.0),
                settings: Overrides::new(),
            }],
            layer_heights: Default::default(),
            paint: Default::default(),
        };
        let job = ws
            .build_job(
                &request(vec![PlacedRequest {
                    id,
                    matrix: translate(120.0, 120.0, 5.0),
                    filament: 1,
                    extras,
                }]),
                dir.path().join("w"),
            )
            .unwrap();
        let e = &job.objects[0].extras;
        assert_eq!(e.settings["sparse_infill_density"], "40%");
        assert_eq!(e.ranges[0].settings["wall_loops"], "5");
        assert_eq!(e.volumes[0].kind, VolumeKind::Negative);
        // The object dropped 5 mm to the bed; its hole went with it.
        let b = e.volumes[0].mesh.bounds().unwrap();
        assert_eq!((b.min.x, b.min.z), (125.0, 2.0));
    }

    #[test]
    fn suggests_adaptive_layers_for_a_part() {
        let dir = tempfile::tempdir().unwrap();
        let mut ws = Workspace::new(library());
        let id = ws.open(&write_cube(dir.path(), "a.stl", 20.0)).unwrap()[0].id;
        let p = ws
            .adaptive_layers(id, &translate(100.0, 100.0, 3.0), DEFAULT_MACHINE, 0.5)
            .unwrap();
        // A box has only flat faces and walls: thick layers all the way.
        assert!(p.iter().all(|&(_, h)| h > 0.2), "{p:?}");
        assert!((p.last().unwrap().0 - 20.0).abs() < 1e-3);
    }

    #[test]
    fn refuses_objects_outside_the_bed_or_too_tall() {
        let dir = tempfile::tempdir().unwrap();
        let mut ws = Workspace::new(library());
        let id = ws.open(&write_cube(dir.path(), "a.stl", 20.0)).unwrap()[0].id;
        let err = ws
            .build_job(
                &request(vec![PlacedRequest {
                    id,
                    matrix: translate(250.0, 10.0, 0.0),
                    filament: 1,
                    extras: Default::default(),
                }]),
                dir.path().into(),
            )
            .unwrap_err();
        assert_eq!(err.code, "outsideBed");

        let tall = ws.open(&write_cube(dir.path(), "t.stl", 270.0)).unwrap()[0].id;
        let err = ws
            .build_job(
                &request(vec![PlacedRequest {
                    id: tall,
                    matrix: translate(0.0, 0.0, 0.0),
                    filament: 1,
                    extras: Default::default(),
                }]),
                dir.path().into(),
            )
            .unwrap_err();
        assert!(err.code == "tooTall" || err.code == "outsideBed");
    }

    #[test]
    fn refuses_bad_settings_and_unknown_models() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(library());
        let err = ws
            .build_job(
                &request(vec![PlacedRequest {
                    id: 99,
                    matrix: translate(0.0, 0.0, 0.0),
                    filament: 1,
                    extras: Default::default(),
                }]),
                dir.path().into(),
            )
            .unwrap_err();
        assert_eq!(err.code, "modelNotFound");

        let mut req = request(vec![]);
        req.overrides
            .insert("layer_height".into(), SettingValue::Number(3.0));
        assert_eq!(
            ws.build_job(&req, dir.path().into()).unwrap_err().code,
            "invalidSetting"
        );
    }

    #[test]
    fn packs_toolpaths_aligned() {
        let layers = vec![LayerPaths {
            z: 0.2,
            segments: vec![0.0, 0.0, 1.0, 1.0],
            features: vec![3],
            tools: vec![1],
            lines: vec![42],
            seconds: vec![0.5],
            travel_seconds: 1.5,
            speeds: vec![120.0],
            widths: vec![0.42],
            heights: vec![0.2],
            fans: vec![100.0],
            temps: vec![210.0],
            flows: vec![12.5],
        }];
        let bytes = pack_toolpaths(&layers);
        assert_eq!(bytes.len() % 4, 0);
        assert_eq!(&bytes[..4], &1u32.to_le_bytes());
        assert_eq!(&bytes[12..16], &1.5f32.to_le_bytes());
        assert_eq!(bytes.len(), 4 + 4 + 4 + 4 + 16 + 2 + 2 + 4 + 4 + 12);
        let colors = bytes.len() - 12;
        assert_eq!(&bytes[colors - 8..colors - 4], &42u32.to_le_bytes());
        assert_eq!(&bytes[colors - 4..colors], &0.5f32.to_le_bytes());
        assert_eq!(&bytes[colors..colors + 2], &1200u16.to_le_bytes());
        assert_eq!(&bytes[colors + 2..colors + 4], &420u16.to_le_bytes());
        assert_eq!(&bytes[colors + 10..colors + 12], &1250u16.to_le_bytes());
    }

    #[test]
    fn imports_orca_presets_onto_the_closest_profile() {
        let dir = tempfile::tempdir().unwrap();
        let (mut ws, _) = Workspace::new(library()).with_user_profiles(dir.path().join("profiles"));
        let file = dir.path().join("meu.json");
        std::fs::write(
            &file,
            r#"{"type": "process", "name": "0.12 fino", "inherits": "0.12mm Standard @BBL X1C",
                "layer_height": "0.12", "wall_loops": "4", "unknown_key": "1"}"#,
        )
        .unwrap();
        let got = ws.import_profiles(&file, DEFAULT_MACHINE).unwrap();
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].name, "0.12 fino");
        assert!(got[0].base.starts_with("0.12mm"), "{}", got[0].base);
        let p = ws.library.get(ProfileKind::Process, "0.12 fino").unwrap();
        assert_eq!(p.get_f64("wall_loops"), Some(4.0));
        assert!(p.user && !p.values.contains_key("unknown_key"));
        // Importing again keeps both.
        let again = ws.import_profiles(&file, DEFAULT_MACHINE).unwrap();
        assert_eq!(again[0].name, "0.12 fino (importado)");
        // A file with nothing usable says so.
        std::fs::write(&file, "{}").unwrap();
        assert_eq!(
            ws.import_profiles(&file, DEFAULT_MACHINE).unwrap_err().code,
            "profileImport"
        );
    }

    #[test]
    fn saves_edits_and_deletes_user_profiles() {
        use serde_json::json;
        let dir = tempfile::tempdir().unwrap();
        let (mut ws, errors) =
            Workspace::new(library()).with_user_profiles(dir.path().join("profiles"));
        assert!(errors.is_empty());
        let changes = |v: Value| v.as_object().unwrap().clone();

        // A printer with a taller frame keeps the Kobra 4's filaments and processes.
        let saved = ws
            .save_user_profile(
                ProfileKind::Machine,
                DEFAULT_MACHINE,
                "Minha Kobra",
                &changes(json!({"printable_height": 300})),
            )
            .unwrap();
        assert!(saved.user);
        assert_eq!(saved.base.as_deref(), Some(DEFAULT_MACHINE));
        let setup = ws.printer_setup("Minha Kobra").unwrap();
        assert_eq!(setup.machine.max_height, 300.0);
        assert!(setup.machine.user);
        assert_eq!(setup.default_filament, DEFAULT_FILAMENT);
        assert!(ws.printers().iter().any(|p| p.name == "Minha Kobra"));

        // Filament edits, then saving again under the same name updates it.
        ws.save_user_profile(
            ProfileKind::Filament,
            DEFAULT_FILAMENT,
            "Meu PLA",
            &changes(json!({"nozzle_temperature": 210})),
        )
        .unwrap();
        let again = ws
            .save_user_profile(
                ProfileKind::Filament,
                "Meu PLA",
                "Meu PLA",
                &changes(json!({"nozzle_temperature": 215})),
            )
            .unwrap();
        assert_eq!(again.values["nozzle_temperature"], json!(215.0));
        assert_eq!(again.base.as_deref(), Some(DEFAULT_FILAMENT));

        // The settings panel's values become a process preset.
        let process = ws
            .save_user_profile(
                ProfileKind::Process,
                DEFAULT_PROCESS,
                "Minha 0.20",
                &changes(json!({"wall_loops": 4})),
            )
            .unwrap();
        assert!(process.user);
        let setup = ws.printer_setup("Minha Kobra").unwrap();
        let mine = setup
            .processes
            .iter()
            .find(|p| p.name == "Minha 0.20")
            .unwrap();
        assert_eq!(mine.values["wall_loops"], SettingValue::Number(4.0));

        // Orca must accept the bundled process for the user's printer.
        let req = SliceRequest {
            machine: "Minha Kobra".into(),
            process: DEFAULT_PROCESS.into(),
            overrides: Overrides::new(),
            filaments: vec!["Meu PLA".into()],
            objects: vec![],
            cost: CostInputs::default(),
            color_changes: Default::default(),
            calibration: Default::default(),
            flush: None,
        };
        let mut values = ws
            .library
            .get(ProfileKind::Process, &req.process)
            .unwrap()
            .values
            .clone();
        allow_printer(&mut values, &req.machine);
        assert!(
            values["compatible_printers"]
                .as_array()
                .unwrap()
                .contains(&json!("Minha Kobra"))
        );

        // The engine gets them as system profiles listing the user's printer.
        let dir2 = tempfile::tempdir().unwrap();
        let id = ws.open(&write_cube(dir2.path(), "c.stl", 10.0)).unwrap()[0].id;
        let mut req = req;
        req.objects = vec![PlacedRequest {
            id,
            matrix: translate(100.0, 100.0, 0.0),
            filament: 1,
            extras: Default::default(),
        }];
        let job = ws.build_job(&req, dir2.path().join("w")).unwrap();
        assert_eq!(job.machine["from"], json!("system"));
        assert_eq!(job.filaments[0]["from"], json!("system"));
        assert!(
            job.process["compatible_printers"]
                .as_array()
                .unwrap()
                .contains(&json!("Minha Kobra"))
        );

        // Reloading finds them; bundled names and bad values are refused.
        let (reloaded, errors) =
            Workspace::new(library()).with_user_profiles(dir.path().join("profiles"));
        assert!(errors.is_empty(), "{errors:?}");
        assert!(
            reloaded
                .profile_detail(ProfileKind::Filament, "Meu PLA")
                .unwrap()
                .user
        );
        let err = ws
            .save_user_profile(
                ProfileKind::Filament,
                DEFAULT_FILAMENT,
                DEFAULT_FILAMENT,
                &Map::new(),
            )
            .unwrap_err();
        assert_eq!(err.code, "profileNameTaken");
        let err = ws
            .save_user_profile(
                ProfileKind::Filament,
                DEFAULT_FILAMENT,
                "Quente",
                &changes(json!({"nozzle_temperature": 999})),
            )
            .unwrap_err();
        assert_eq!(err.code, "invalidSetting");

        ws.delete_user_profile(ProfileKind::Filament, "Meu PLA")
            .unwrap();
        assert!(ws.profile_detail(ProfileKind::Filament, "Meu PLA").is_err());
        assert!(!dir.path().join("profiles/filament/Meu PLA.json").exists());
        assert!(
            ws.delete_user_profile(ProfileKind::Filament, DEFAULT_FILAMENT)
                .is_err()
        );
    }

    /// Slices with the OrcaSlicer or Anycubic Slicer Next installed on this
    /// computer, using a printer and a filament the user saved: the CLI must
    /// accept them. Run on the Mac with `cargo test -p brixell-desktop -- --ignored`.
    #[test]
    #[ignore = "needs OrcaSlicer or Anycubic Slicer Next installed"]
    fn installed_slicer_accepts_user_profiles() {
        use brixell_core::engine::{CancelToken, SlicerEngine};
        use serde_json::json;
        let install = brixell_orca_bridge::find_installations(None)
            .into_iter()
            .next()
            .expect("no slicer installed");
        let dir = tempfile::tempdir().unwrap();
        let (mut ws, _) = Workspace::new(library()).with_user_profiles(dir.path().join("profiles"));
        let changes = |v: Value| v.as_object().unwrap().clone();
        ws.save_user_profile(
            ProfileKind::Machine,
            DEFAULT_MACHINE,
            "Minha Kobra",
            &changes(json!({"z_hop": 0.2})),
        )
        .unwrap();
        ws.save_user_profile(
            ProfileKind::Filament,
            DEFAULT_FILAMENT,
            "Meu PLA",
            &changes(json!({"nozzle_temperature": 211})),
        )
        .unwrap();
        let id = ws.open(&write_cube(dir.path(), "cubo.stl", 20.0)).unwrap()[0].id;
        let mut req = request(vec![PlacedRequest {
            id,
            matrix: translate(120.0, 120.0, 0.0),
            filament: 1,
            extras: Default::default(),
        }]);
        req.machine = "Minha Kobra".into();
        req.filaments = vec!["Meu PLA".into()];
        let job = ws.build_job(&req, dir.path().join("w")).unwrap();
        let out = brixell_orca_bridge::OrcaEngine::new(install)
            .slice(&job, &CancelToken::default())
            .expect("the slicer refused the user's profiles");
        let gcode = std::fs::read_to_string(&out.gcode_path).unwrap();
        assert!(
            // Kobra 4 heats with its own G9111 line; the config block at the end lists it too.
            gcode.contains("M104 S211")
                || gcode.contains("M109 S211")
                || gcode.contains("extruderTemp=211")
                || gcode.contains("nozzle_temperature = 211"),
            "filament temperature not used"
        );
        assert!(out.summary.print_seconds > 0);
    }

    #[test]
    fn splits_loose_pieces_into_parts() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dois.stl");
        let mut both = brixell_mesh::Primitive::Cube.mesh(10.0);
        let far = both.transformed(&Transform {
            m: [
                [1.0, 0.0, 0.0, 30.0],
                [0.0, 1.0, 0.0, 0.0],
                [0.0, 0.0, 1.0, 0.0],
            ],
        });
        both.append(&far);
        brixell_mesh::write_stl(&both, std::fs::File::create(&path).unwrap()).unwrap();
        let mut ws = Workspace::new(library());
        let id = ws.open(&path).unwrap()[0].id;
        let parts = ws.split(id, &translate(100.0, 100.0, 0.0)).unwrap();
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[0].name, "dois 1");
        assert!(parts.iter().all(|p| p.report.is_watertight));
        // The cube is centred on x = 0, so in plate coordinates it starts at 95.
        assert!((parts[0].report.bounds.min.x - 95.0).abs() < 1e-3);

        let single = ws.open(&write_cube(dir.path(), "um.stl", 10.0)).unwrap()[0].id;
        assert_eq!(
            ws.split(single, &translate(0.0, 0.0, 0.0))
                .unwrap_err()
                .code,
            "splitOnePiece"
        );
    }

    #[test]
    fn cuts_a_placed_part_in_two() {
        let mut ws = Workspace::new(library());
        let cube = ws.add_primitive(Primitive::Cube, 20.0).unwrap();
        // Lifted 5 mm: the cut at z = 15 is 10 mm up the cube.
        let opts = |z: f32| CutOptions {
            z,
            tilt_x: 0.0,
            tilt_y: 0.0,
            upper_on_cut: true,
            lower_on_cut: false,
            connectors: None,
        };
        let parts = ws
            .cut(cube.id, &translate(0.0, 0.0, 5.0), &opts(15.0))
            .unwrap();
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[0].name, "Cubo (A)");
        for p in &parts {
            assert!(p.report.is_watertight);
            assert!(
                (p.report.volume_mm3 - 4000.0).abs() < 0.1,
                "{}",
                p.report.volume_mm3
            );
        }
        assert!(ws.model(cube.id).is_ok(), "the original stays for undo");
        assert!(
            ws.cut(cube.id, &translate(0.0, 0.0, 0.0), &opts(50.0))
                .is_err()
        );
    }

    #[cfg(unix)]
    #[test]
    fn post_process_scripts_get_the_gcode_path() {
        let dir = tempfile::tempdir().unwrap();
        let gcode = dir.path().join("a b.gcode");
        std::fs::write(&gcode, "G1 X1\n").unwrap();
        run_post_process(&["sed -i.bak 's/X1/X2/'".to_owned()], &gcode).unwrap();
        assert_eq!(std::fs::read_to_string(&gcode).unwrap(), "G1 X2\n");
        let err = run_post_process(&["false".to_owned()], &gcode).unwrap_err();
        assert_eq!(err.code, "postProcessFailed");
    }

    #[test]
    fn compares_two_profiles() {
        let ws = Workspace::new(library());
        let names: Vec<String> = ws
            .library
            .of_kind(ProfileKind::Filament)
            .take(2)
            .map(|p| p.name.clone())
            .collect();
        let diff = ws
            .compare_profiles(ProfileKind::Filament, &names[0], &names[1])
            .unwrap();
        assert!(diff.iter().all(|d| d.a != d.b && d.key != "name"));
        assert!(
            ws.compare_profiles(ProfileKind::Filament, &names[0], &names[0])
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn subtracts_one_placed_part_from_another() {
        let mut ws = Workspace::new(library());
        let a = ws.add_primitive(Primitive::Cube, 20.0).unwrap();
        let b = ws.add_primitive(Primitive::Cube, 20.0).unwrap();
        // The second cube 10 mm over: half of the first is left.
        let out = ws
            .boolean(
                (a.id, &translate(0.0, 0.0, 0.0)),
                &[(b.id, translate(10.0, 0.0, 0.0), BoolOp::Subtract)],
            )
            .unwrap();
        assert!(
            (out.report.volume_mm3 - 4000.0).abs() < 1.0,
            "{}",
            out.report.volume_mm3
        );
        assert!(
            ws.model(a.id).is_ok() && ws.model(b.id).is_ok(),
            "the originals stay for undo"
        );
        let empty = ws.boolean(
            (a.id, &translate(0.0, 0.0, 0.0)),
            &[(b.id, translate(100.0, 0.0, 0.0), BoolOp::Intersect)],
        );
        assert_eq!(empty.unwrap_err().code, "booleanEmpty");
    }

    #[test]
    fn reads_only_gcode_it_sliced() {
        use brixell_core::cost::CostInputs;
        use brixell_core::engine::EngineInfo;
        let mut ws = Workspace::new(library());
        assert!(ws.gcode(None).is_err());
        let out = |p: &str| SliceOutput {
            gcode_path: PathBuf::from(p),
            summary: Default::default(),
            engine: EngineInfo {
                id: "test".into(),
                name: "Test".into(),
                version: None,
            },
        };
        ws.finish_slice(out("/slices/1/plate_1.gcode"), &CostInputs::default())
            .unwrap();
        ws.finish_slice(out("/slices/2/plate_1.gcode"), &CostInputs::default())
            .unwrap();
        assert_eq!(
            ws.gcode(None).unwrap(),
            Path::new("/slices/2/plate_1.gcode")
        );
        assert_eq!(
            ws.gcode(Some("/slices/1/plate_1.gcode")).unwrap(),
            Path::new("/slices/1/plate_1.gcode")
        );
        assert!(ws.gcode(Some("/etc/passwd")).is_err());
    }

    #[test]
    fn primitives_and_duplicates_get_new_ids() {
        let mut ws = Workspace::new(library());
        let cube = ws.add_primitive(Primitive::Cube, 20.0).unwrap();
        assert_eq!(cube.name, "Cubo");
        assert!(cube.report.is_watertight);
        let copy = ws.duplicate(cube.id).unwrap();
        assert_ne!(copy.id, cube.id);
        assert_eq!(copy.report, cube.report);
        assert!(ws.add_primitive(Primitive::Sphere, 0.0).is_err());
    }

    #[test]
    fn saves_and_reopens_a_project_with_parts_in_their_own_coordinates() {
        let dir = tempfile::tempdir().unwrap();
        let mut ws = Workspace::new(library());
        let cube = ws.add_primitive(Primitive::Cube, 20.0).unwrap();
        let mut matrix = translate(100.0, 80.0, 0.0);
        matrix[0] = -1.0; // mirrored on X
        let path = dir.path().join("plate.3mf");
        let app = serde_json::json!({ "process": "0.20", "objects": [{ "filament": 2 }] });
        ws.save_project(
            &path,
            &[ProjectObject {
                id: cube.id,
                matrix,
            }],
            app.clone(),
        )
        .unwrap();
        assert!(!dir.path().join("plate.3mf.part").exists());

        let opened = ws.open_project(&path).unwrap().unwrap();
        assert_eq!(opened.app, app);
        assert_eq!(opened.models.len(), 1);
        assert_eq!(opened.models[0].name, "Cubo");
        let back = ws
            .model(opened.models[0].id)
            .unwrap()
            .mesh
            .bounds()
            .unwrap();
        let orig = ws.model(cube.id).unwrap().mesh.bounds().unwrap();
        assert!((back.min - orig.min).length() < 1e-3 && (back.max - orig.max).length() < 1e-3);
        assert!(opened.models[0].report.is_watertight);

        // A plain 3MF is not a project.
        let plain = dir.path().join("plain.3mf");
        let mesh = ws.model(cube.id).unwrap().mesh.clone();
        brixell_mesh::write_3mf(
            std::fs::File::create(&plain).unwrap(),
            &[WriteItem {
                name: "x",
                mesh: &mesh,
                transform: Transform::IDENTITY,
            }],
            &[],
        )
        .unwrap();
        assert!(ws.open_project(&plain).unwrap().is_none());

        // Exporting as STL merges the parts where they sit.
        let stl = dir.path().join("plate.stl");
        ws.export_plate(
            &stl,
            &[ProjectObject {
                id: cube.id,
                matrix: translate(100.0, 0.0, 0.0),
            }],
        )
        .unwrap();
        let loaded = brixell_mesh::load(&stl).unwrap();
        let b = loaded[0].mesh.bounds().unwrap();
        assert!(
            (b.center().x - 100.0 - ws.model(cube.id).unwrap().mesh.bounds().unwrap().center().x)
                .abs()
                < 1e-3
        );
        assert!(ws.export_plate(&stl, &[]).is_err());
    }

    #[test]
    fn lists_the_bundled_printer() {
        let ws = Workspace::new(library());
        let names: Vec<_> = ws.printers().into_iter().map(|p| p.name).collect();
        assert_eq!(names, vec![DEFAULT_MACHINE.to_owned()]);
    }
}
