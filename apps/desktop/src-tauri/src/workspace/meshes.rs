//! Model loading, primitives, CSG/mesh editing, inspection, and viewport packing.

use super::profiles::allow_printer;
use super::{AppError, CatalogEstimate, Model, ModelInfo, OpenedDetails, OpenedVolume, Workspace};
use brixell_core::cost::{self, CostInputs};
use brixell_core::engine::{CancelToken, PlacedObject, SliceJob, SlicerEngine};
use brixell_core::profiles::{FilamentInfo, MachineInfo, Profile, ProfileKind, use_nozzle_values};
use brixell_core::settings::{self, Overrides};
use brixell_engine::BrixellEngine;
use brixell_mesh::{
    BoolOp, CutError, CutOptions, LoadedObject, MadePiece, Mesh, MeshReport, PaintTrees, PartKind,
    Primitive, PrintabilityReport, Shaded, TextOptions, Transform, analyze_printability, heal,
    paint_on, repair_mesh,
};
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// Half a millimetre of slack for rounding at the bed edges.
const FIT_TOLERANCE: f32 = 0.5;
/// Bends sharper than this are drawn as edges; gentler ones as a curve.
const SHARP_EDGE_DEG: f32 = 35.0;
const SHARP_LIGHT_EDGE_DEG: f32 = 55.0;

/// Parts with more triangles get a light copy: the plate shows it first, picks
/// on it, and turns it on slow computers.
pub const DISPLAY_LOD_THRESHOLD: usize = 150_000;

/// Triangles of the light copy: a quarter, within what looks right and what
/// any computer can turn.
pub fn display_lod_target(triangles: usize) -> usize {
    (triangles / 4).clamp(75_000, 300_000)
}

/// The profiles behind a quick estimate (see [`Workspace::estimate_setup`]).
pub struct EstimateSetup {
    machine: MachineInfo,
    machine_values: Map<String, Value>,
    process_values: Map<String, Value>,
    filament_info: FilamentInfo,
    filament_values: Map<String, Value>,
}

/// Which piece of a cut a part is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CutRole {
    Lower,
    Upper,
    Dowel,
}

/// A part read from a file, before it has a place in the workspace.
pub(crate) struct Opened {
    pub(crate) model: Model,
    filament: u8,
    paint: PaintTrees,
    settings: Overrides,
    volumes: Vec<OpenedPart>,
}

struct OpenedPart {
    model: Model,
    kind: PartKind,
    filament: u8,
    settings: Overrides,
}

/// The settings a part may have of its own, out of what a file gives it.
fn known_settings(values: &BTreeMap<String, String>) -> Overrides {
    let text = |(k, v): (&String, &String)| (k.clone(), Value::String(v.clone()));
    let profile = Profile {
        name: String::new(),
        kind: ProfileKind::Process,
        path: PathBuf::new(),
        values: values.iter().map(text).collect(),
        user: false,
    };
    values
        .keys()
        .filter(|k| brixell_engine::REGION_KEYS.contains(&k.as_str()))
        .filter_map(|k| {
            let def = settings::find(k)?;
            let value = def.read(&profile)?;
            def.validate(&value).is_ok().then(|| (k.clone(), value))
        })
        .collect()
}

fn boolean_error(e: brixell_mesh::BooleanError) -> AppError {
    use brixell_mesh::BooleanError;
    match e {
        BooleanError::NotClosed(d) => AppError::new("booleanNotClosed", d),
        BooleanError::Empty => AppError::new("booleanEmpty", ""),
        BooleanError::Failed(d) => AppError::new("booleanFailed", d),
    }
}

impl Workspace {
    /// Parses a model file and computes its report without holding the workspace lock.
    pub(crate) fn read_file_models(path: &Path) -> Result<Vec<Opened>, AppError> {
        let model = |name: String, mesh: Mesh| {
            let (mesh, report) = heal(mesh);
            let display_mesh = (mesh.triangles.len() > DISPLAY_LOD_THRESHOLD).then(|| {
                brixell_mesh::simplify_fast_lod(&mesh, display_lod_target(mesh.triangles.len()))
            });
            Model::with_display(name, path.to_owned(), mesh, report, display_mesh)
        };
        let open = |object: LoadedObject| {
            let extras = object.extras;
            let mut parts = extras.parts.into_iter();
            let (mesh, painted) = match parts.next() {
                Some(first) => (first.mesh, first.paint),
                None => (object.mesh, extras.paint),
            };
            let part = model(object.name.clone(), mesh);
            Opened {
                paint: paint_on(&part.mesh, &painted),
                model: part,
                filament: extras.filament,
                settings: known_settings(&extras.settings),
                volumes: parts
                    .map(|p| OpenedPart {
                        model: model(
                            if p.name.is_empty() {
                                object.name.clone()
                            } else {
                                p.name
                            },
                            p.mesh,
                        ),
                        kind: p.kind,
                        filament: p.filament,
                        settings: known_settings(&p.settings),
                    })
                    .collect(),
            }
        };
        Ok(load_objects(path)?.into_iter().map(open).collect())
    }

    /// Adds what a file brought to the workspace, with what it told about each part.
    pub(crate) fn insert_opened(
        &mut self,
        opened: Vec<Opened>,
    ) -> (Vec<ModelInfo>, Vec<OpenedDetails>) {
        let (mut infos, mut details) = (Vec::new(), Vec::new());
        for o in opened {
            let info = self.insert(o.model);
            let volumes: Vec<OpenedVolume> = o
                .volumes
                .into_iter()
                .map(|v| OpenedVolume {
                    model: self.insert(v.model),
                    kind: v.kind,
                    filament: v.filament,
                    settings: v.settings,
                })
                .collect();
            let told = o.filament > 0 || !o.settings.is_empty() || !o.paint.is_empty();
            if told || !volumes.is_empty() {
                details.push(OpenedDetails {
                    id: info.id,
                    filament: o.filament.max(1),
                    paint: o.paint,
                    settings: o.settings,
                    volumes,
                });
            }
            infos.push(info);
        }
        (infos, details)
    }

    /// Loads a model file. A 3MF may hold several objects.
    #[cfg(test)]
    pub fn open(&mut self, path: &Path) -> Result<Vec<ModelInfo>, AppError> {
        let loaded = Self::read_file_models(path)?;
        Ok(self.insert_opened(loaded).0)
    }

    pub(crate) fn insert(&mut self, model: Model) -> ModelInfo {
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
        Ok(self.insert(Model::new(
            kind.name().to_owned(),
            PathBuf::new(),
            mesh,
            report,
        )))
    }

    pub fn rename(&mut self, id: u32, name: String) -> Result<ModelInfo, AppError> {
        if let Some(model) = self.models.get_mut(&id) {
            model.name = name;
        }
        Ok(self.model(id)?.info(id))
    }

    /// A second copy of a model, without reading its file again.
    pub fn duplicate(&mut self, id: u32) -> Result<ModelInfo, AppError> {
        let copy = self.model(id)?.clone();
        Ok(self.insert(copy))
    }

    /// Splits a part into its loose pieces where it sits on the plate
    /// (`matrix`, as the slicer gets it). Pieces come in plate coordinates,
    /// biggest first, named "{name} 1", "{name} 2"…; the original stays for undo.
    pub fn split(model: &Model, matrix: &[f32; 16]) -> Result<Vec<Model>, AppError> {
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
                Model::new(format!("{stem} {}", i + 1), source.clone(), mesh, report)
            })
            .collect())
    }

    /// Cuts a part where it sits on the plate (`matrix`, as the slicer gets
    /// it) with a plane and adds the joint (see `brixell_mesh::cut_with`).
    /// Returns what was kept: the lower half, the upper half and any loose
    /// pins (named `pin`), in plate coordinates; the original stays for undo.
    pub fn cut(
        model: &Model,
        matrix: &[f32; 16],
        opts: &CutOptions,
        pin: &str,
    ) -> Result<Vec<(CutRole, Model)>, AppError> {
        let placed = model.mesh.transformed(&from_three(matrix));
        let parts = brixell_mesh::cut_with(&placed, opts).map_err(|e| match e {
            CutError::Missed => AppError::new("cutMissed", model.name.clone()),
            CutError::ConnectorsDontFit => AppError::new("connectorsDontFit", model.name.clone()),
            CutError::GrooveDoesntFit => AppError::new("grooveDoesntFit", model.name.clone()),
            CutError::Boolean(b) => boolean_error(b),
        })?;
        let stem = stem(&model.name);
        let source = model.source.clone();
        let halves = [
            (CutRole::Lower, parts.lower, format!("{stem} (B)")),
            (CutRole::Upper, parts.upper, format!("{stem} (A)")),
        ];
        let pins = parts
            .dowels
            .into_iter()
            .enumerate()
            .map(|(i, mesh)| (CutRole::Dowel, mesh, format!("{stem} {pin} {}", i + 1)));
        Ok(halves
            .into_iter()
            .filter_map(|(role, mesh, name)| Some((role, mesh?, name)))
            .chain(pins)
            .map(|(role, mesh, name)| {
                let report = mesh.report();
                (role, Model::new(name, source.clone(), mesh, report))
            })
            .collect())
    }

    /// Orca's boolean tool: `base` and then each of `others` in turn (union,
    /// subtraction or intersection), all where they sit on the plate. The
    /// result is a new part in plate coordinates; the originals stay for undo.
    pub fn boolean(
        base: (&Model, &[f32; 16]),
        others: &[(Model, [f32; 16], BoolOp)],
    ) -> Result<Model, AppError> {
        let first = base.0;
        let name = first.name.clone();
        let source = first.source.clone();
        let mut mesh = first.mesh.transformed(&from_three(base.1));
        for (other, matrix, op) in others {
            let other = other.mesh.transformed(&from_three(matrix));
            mesh = brixell_mesh::boolean(&mesh, &other, *op).map_err(boolean_error)?;
        }
        let report = mesh.report();
        Ok(Model::new(name, source, mesh, report))
    }

    /// Puts parts made from others (see `split`, `cut`) with the rest.
    pub fn insert_all(&mut self, models: Vec<Model>) -> Vec<ModelInfo> {
        models.into_iter().map(|m| self.insert(m)).collect()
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
        Ok(self.insert(Model::new(name.to_owned(), PathBuf::new(), mesh, report)))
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
        Ok(self.insert(Model::new(name, PathBuf::new(), mesh, report)))
    }

    /// A personalized piece (see `brixell_mesh::make`) ready for the plate:
    /// the base with the letters attached to it, and each foot on its own.
    /// The base prints with filament 1 and the letters with 2.
    pub(crate) fn made_to_open(piece: MadePiece, name: &str, foot: &str) -> Vec<(bool, Opened)> {
        let model = |name: &str, mesh: Mesh| {
            let report = mesh.report();
            Model::new(name.to_owned(), PathBuf::new(), mesh, report)
        };
        let mut all = Vec::new();
        for item in piece.items {
            let copies = item.poses.len().max(1);
            let colors = item.colors();
            let name = if item.foot {
                format!("{name} · {foot}")
            } else {
                name.to_owned()
            };
            for _ in 0..if item.foot { copies } else { 1 } {
                let mut parts = colors.iter();
                let Some((_, base)) = parts.next() else {
                    continue;
                };
                let opened = Opened {
                    model: model(&name, base.clone()),
                    filament: 1,
                    settings: Overrides::default(),
                    paint: Default::default(),
                    volumes: parts
                        .map(|(_, mesh)| OpenedPart {
                            model: model(&name, mesh.clone()),
                            kind: PartKind::Part,
                            filament: 2,
                            settings: Overrides::default(),
                        })
                        .collect(),
                };
                all.push((item.foot, opened));
            }
        }
        all
    }

    /// Returns cached display LOD bytes if already built, or an `Arc<Mesh>` to simplify off-lock.
    pub fn display_mesh_or_source(
        &self,
        id: u32,
    ) -> Result<Result<Option<Vec<u8>>, Arc<Mesh>>, AppError> {
        let model = self.model(id)?;
        if model.mesh.triangles.len() <= DISPLAY_LOD_THRESHOLD {
            return Ok(Ok(None));
        }
        if let Some(lod) = model.display_mesh.as_ref() {
            return Ok(Ok(Some(Self::pack_light_mesh_bytes(lod))));
        }
        Ok(Err(Arc::clone(&model.mesh)))
    }

    /// Stores a lazily built display LOD (if the model still exists and is still dense).
    pub fn set_display_mesh(&mut self, id: u32, lod: Arc<Mesh>) {
        if let Some(model) = self.models.get_mut(&id)
            && model.mesh.triangles.len() > DISPLAY_LOD_THRESHOLD
            && model.display_mesh.is_none()
        {
            model.display_mesh = Some(lod);
        }
    }

    /// Vertex and triangle counts (u32), positions (3 × f32), triangles
    /// (3 × u32) and normals (4 × i8, the last one unused).
    pub fn pack_mesh_bytes(m: &Mesh) -> Vec<u8> {
        Self::pack_shaded(&brixell_mesh::shade(m, SHARP_EDGE_DEG))
    }

    /// The same for a light copy, whose own small bends are not real edges.
    pub fn pack_light_mesh_bytes(m: &Mesh) -> Vec<u8> {
        Self::pack_shaded(&brixell_mesh::shade(m, SHARP_LIGHT_EDGE_DEG))
    }

    fn pack_shaded(m: &Shaded) -> Vec<u8> {
        let mut out = Vec::with_capacity(8 + m.vertices.len() * 16 + m.triangles.len() * 12);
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
        for n in &m.normals {
            out.extend_from_slice(&n.map(|v| v as u8));
        }
        out
    }

    pub fn clone_mesh(&self, id: u32) -> Result<Arc<Mesh>, AppError> {
        Ok(Arc::clone(&self.model(id)?.mesh))
    }

    /// Adds a part's new shape as a model of its own. The old one stays as it
    /// was, so undo in the app brings the old shape back.
    pub(crate) fn insert_reshaped(
        &mut self,
        id: u32,
        mesh: Mesh,
        report: MeshReport,
    ) -> Result<ModelInfo, AppError> {
        let old = self.model(id)?;
        let model = Model::new(old.name.clone(), old.source.clone(), mesh, report);
        Ok(self.insert(model))
    }

    /// Fewer triangles for a part (Orca's "Simplify model"): `share` of
    /// them is kept, 0.01 to 1.
    pub(crate) fn simplified(mesh: &Mesh, share: f64) -> Mesh {
        // The simplifier works on shared vertices: weld a soup (STL) first.
        let (welded, _) = repair_mesh(mesh);
        let target = (welded.triangles.len() as f64 * share.clamp(0.01, 1.0)).round() as usize;
        brixell_mesh::simplify(&welded, target)
    }

    /// The part's file and its name there, to read it again.
    pub(crate) fn source_of(&self, id: u32) -> Result<(PathBuf, String), AppError> {
        let m = self.model(id)?;
        Ok((m.source.clone(), m.name.clone()))
    }

    /// Reads a part's file again (Orca's "Reload from disk"). From a file
    /// with several objects, the one with the same name is taken, or all of
    /// them together.
    pub(crate) fn read_again(source: &Path, name: &str) -> Result<Mesh, AppError> {
        if source.as_os_str().is_empty() || !source.exists() {
            return Err(AppError::new("sourceMissing", source.display().to_string()));
        }
        let mut objects = load_objects(source)?;
        let mesh = match objects.iter().position(|o| o.name == name) {
            Some(i) if objects.len() > 1 => main_mesh(objects.swap_remove(i)),
            _ if objects.len() == 1 => main_mesh(objects.swap_remove(0)),
            _ => merge(objects),
        };
        Ok(heal(mesh).0)
    }

    /// Another file as one shape (Orca's "Replace with STL").
    pub(crate) fn read_replacement(path: &Path) -> Result<Model, AppError> {
        let (name, mesh) = Self::load_merged_mesh(path)?;
        let (mesh, report) = heal(mesh);
        Ok(Model::new(name, path.to_owned(), mesh, report))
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
            &heal(mesh).0,
            nozzle_diameter,
            overhang_angle_deg,
        ))
    }

    pub fn preview_mesh_bytes(path: &Path) -> Result<Vec<u8>, AppError> {
        let (_, mesh) = Self::load_merged_mesh(path)?;
        Ok(Self::pack_mesh_bytes(&mesh))
    }

    /// Everything an estimate needs from the profiles, so the slow part runs without the workspace.
    pub fn estimate_setup(
        &self,
        machine_name: &str,
        process_name: &str,
        overrides: &Overrides,
        filament_name: &str,
    ) -> Result<EstimateSetup, AppError> {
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
        use_nozzle_values(&mut filament_values, &machine_profile.values);
        Ok(EstimateSetup {
            machine,
            machine_values: machine_profile.values.clone(),
            process_values,
            filament_info,
            filament_values,
        })
    }

    pub fn estimate_file(
        path: &Path,
        setup: EstimateSetup,
        cost_inputs: &CostInputs,
        scale: f32,
        work_dir: PathBuf,
    ) -> Result<CatalogEstimate, AppError> {
        let EstimateSetup {
            machine,
            machine_values,
            process_values,
            filament_info,
            filament_values,
        } = setup;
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
                machine: machine_values,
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
        let number = |id: &str, default: f64| {
            process_values
                .get(id)
                .and_then(first_number)
                .unwrap_or(default)
        };
        let infill_pct = number("sparse_infill_density", 15.0).clamp(0.0, 100.0) / 100.0;
        let walls = number("wall_loops", 2.0).clamp(1.0, 10.0);
        let layer_h = number("layer_height", 0.2).clamp(0.04, 0.36);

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
}

/// The part itself, as it was opened: what is attached to it has models of its own.
fn main_mesh(mut object: LoadedObject) -> Mesh {
    match object.extras.parts.is_empty() {
        true => object.mesh,
        false => object.extras.parts.swap_remove(0).mesh,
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

/// The number in a profile value: `"15%"`, `"0.2"`, `["2"]` or `3`.
fn first_number(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().trim_end_matches('%').parse().ok(),
        Value::Array(a) => a.first().and_then(first_number),
        _ => None,
    }
}

fn merge(objects: Vec<brixell_mesh::LoadedObject>) -> Mesh {
    let mut merged = Mesh::default();
    for obj in objects {
        merged.append(&obj.mesh);
    }
    merged
}

/// A part's name without the file extension.
fn stem(name: &str) -> String {
    name.rsplit_once('.').map_or(name, |(s, _)| s).to_owned()
}

/// three.js matrices are column-major: element 12 is the x translation.
pub(crate) fn from_three(e: &[f32; 16]) -> Transform {
    Transform {
        m: [
            [e[0], e[4], e[8], e[12]],
            [e[1], e[5], e[9], e[13]],
            [e[2], e[6], e[10], e[14]],
        ],
    }
}

/// Moves the mesh so its lowest point touches the bed.
pub(crate) fn drop_to_bed(mesh: Mesh) -> Mesh {
    let Some(b) = mesh.bounds() else { return mesh };
    lowered(mesh, b.min.z)
}

/// The mesh `by` mm further down.
pub(crate) fn lowered(mesh: Mesh, by: f32) -> Mesh {
    if by == 0.0 {
        return mesh;
    }
    mesh.transformed(&Transform {
        m: [
            [1.0, 0.0, 0.0, 0.0],
            [0.0, 1.0, 0.0, 0.0],
            [0.0, 0.0, 1.0, -by],
        ],
    })
}

pub(crate) fn check_fits(name: &str, mesh: &Mesh, machine: &MachineInfo) -> Result<(), AppError> {
    let b = mesh
        .bounds()
        .ok_or_else(|| AppError::new("emptyModel", name.to_owned()))?;
    let [w, d] = machine.bed_size;
    let (w, d, h) = (w as f32, d as f32, machine.max_height as f32);
    let t = FIT_TOLERANCE;
    if b.min.x < -t || b.min.y < -t || b.max.x > w + t || b.max.y > d + t {
        return Err(AppError::new("outsideBed", name.to_owned()));
    }
    let t = f64::from(t);
    let (min, max) = (b.min, b.max);
    if machine.blocked.iter().any(|[x0, y0, x1, y1]| {
        f64::from(min.x) < x1 - t
            && f64::from(max.x) > x0 + t
            && f64::from(min.y) < y1 - t
            && f64::from(max.y) > y0 + t
    }) {
        return Err(AppError::new("outsideBed", name.to_owned()));
    }
    if b.max.z > h + FIT_TOLERANCE {
        return Err(AppError::new("tooTall", name.to_owned()));
    }
    Ok(())
}
