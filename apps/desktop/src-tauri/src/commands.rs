//! Tauri commands for the slicer screen. Thin wrappers: the logic lives in
//! `workspace.rs` and the crates.
//!
//! Plain functions are marked `command(async)`: without it they run on the
//! window's own thread, and waiting there for the workspace (busy cutting or
//! preparing a big part) freezes the app.

use crate::plugin_commands::PluginState;
use crate::plugin_hooks;
use crate::workspace::{
    AppError, ModelInfo, OpenedDetails, OpenedProject, PrinterSetup, ProfileDetail, ProjectObject,
    SliceRequest, SliceResult, Workspace,
};
use brixell_core::engine::{CancelToken, SliceError, SliceJob, SliceOutput, SlicerEngine};
use brixell_core::gcode::PrintedPart;
use brixell_core::print_file::PrintFile;
use brixell_core::profiles::{MachineInfo, ProfileKind, ProfileLibrary};
use brixell_core::vendor::NOZZLE_KEY;
use brixell_engine::{BrixellEngine, ENGINE_ID};
use brixell_mesh::Primitive;
use brixell_orca_bridge::{OrcaEngine, find_installations};
use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead as _, BufReader, Read as _, Seek as _, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::ipc::Response;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

/// The packed preview of the last G-code read; empty once the window has it.
type ToolpathsCache = Arc<Mutex<Option<(PathBuf, Option<Vec<u8>>)>>>;

pub struct AppState {
    pub workspace: Arc<Mutex<Workspace>>,
    /// The slices running now: two tabs may slice at once.
    pub cancel: Mutex<Vec<CancelToken>>,
    /// The last file read for the preview's code panel.
    pub gcode_lines: Mutex<Option<Arc<GcodeLines>>>,
    /// Recent slices by what went in, so slicing the same plate again is instant.
    pub slice_cache: Arc<Mutex<Vec<(u64, SliceOutput)>>>,
    /// Packed binary toolpaths of the last viewed G-code, avoiding disk re-read and re-parse.
    pub toolpaths_cache: ToolpathsCache,
    /// Persistent Brixell engine holding the 4-stage incremental slicing cache.
    pub brixell_engine: BrixellEngine,
}

/// How many slices the cache keeps.
const SLICE_CACHE: usize = 6;

/// Fast parallel deterministic hash of a slice job (avoids `Debug`-formatting millions of floats).
fn slice_key(job: &SliceJob, engine: &str, extra: &impl std::fmt::Debug) -> u64 {
    use rayon::prelude::*;
    use std::fmt::Write;
    use std::hash::{Hash, Hasher};

    struct HashWriter(std::collections::hash_map::DefaultHasher);
    impl std::fmt::Write for HashWriter {
        fn write_str(&mut self, s: &str) -> std::fmt::Result {
            self.0.write(s.as_bytes());
            Ok(())
        }
    }

    let hash_mesh = |h: &mut std::collections::hash_map::DefaultHasher,
                     mesh: &brixell_mesh::Mesh| {
        const PAR_THRESHOLD: usize = 65_536;
        const CHUNK: usize = 16_384;
        mesh.vertices.len().hash(h);
        if mesh.vertices.len() >= PAR_THRESHOLD {
            let partials: Vec<u64> = mesh
                .vertices
                .par_chunks(CHUNK)
                .map(|chunk| {
                    let mut ch = std::collections::hash_map::DefaultHasher::new();
                    for v in chunk {
                        v.x.to_bits().hash(&mut ch);
                        v.y.to_bits().hash(&mut ch);
                        v.z.to_bits().hash(&mut ch);
                    }
                    ch.finish()
                })
                .collect();
            for p in partials {
                p.hash(h);
            }
        } else {
            for v in &mesh.vertices {
                v.x.to_bits().hash(h);
                v.y.to_bits().hash(h);
                v.z.to_bits().hash(h);
            }
        }
        mesh.triangles.len().hash(h);
        if mesh.triangles.len() >= PAR_THRESHOLD {
            let partials: Vec<u64> = mesh
                .triangles
                .par_chunks(CHUNK)
                .map(|chunk| {
                    let mut ch = std::collections::hash_map::DefaultHasher::new();
                    for t in chunk {
                        t.hash(&mut ch);
                    }
                    ch.finish()
                })
                .collect();
            for p in partials {
                p.hash(h);
            }
        } else {
            for t in &mesh.triangles {
                t.hash(h);
            }
        }
    };

    let mut w = HashWriter(Default::default());
    engine.hash(&mut w.0);
    job.objects.len().hash(&mut w.0);
    for o in &job.objects {
        o.name.hash(&mut w.0);
        o.filament.hash(&mut w.0);
        hash_mesh(&mut w.0, &o.mesh);
        o.extras.volumes.len().hash(&mut w.0);
        for v in &o.extras.volumes {
            std::mem::discriminant(&v.kind).hash(&mut w.0);
            v.filament.hash(&mut w.0);
            hash_mesh(&mut w.0, &v.mesh);
            let _ = write!(w, "{:?}", v.settings);
        }
        let _ = write!(
            w,
            "{:?}|{:?}|{:?}|{:?}|{:?}",
            o.extras.settings,
            o.extras.ranges,
            o.extras.layer_heights,
            o.extras.paint,
            o.extras.brim_ears
        );
    }
    let _ = write!(
        w,
        "{:?}|{:?}|{:?}|{:?}|{:?}",
        job.machine, job.process, job.filaments, job.plate, extra
    );
    w.0.finish()
}

impl AppState {
    pub fn load(app: &AppHandle) -> Self {
        let library = app
            .path()
            .resolve("profiles", tauri::path::BaseDirectory::Resource)
            .ok()
            .and_then(|dir| ProfileLibrary::load_dir(&dir).ok())
            .unwrap_or_default();
        let mut workspace = Workspace::new(library);
        if let Ok(dir) = app.path().app_config_dir() {
            let (loaded, errors) = workspace.with_user_profiles(dir.join("profiles"));
            for e in errors {
                eprintln!("skipped user profile: {e}");
            }
            workspace = loaded;
        }
        Self {
            workspace: Arc::new(Mutex::new(workspace)),
            cancel: Mutex::new(Vec::new()),
            gcode_lines: Mutex::new(None),
            slice_cache: Arc::new(Mutex::new(Vec::new())),
            toolpaths_cache: Arc::new(Mutex::new(None)),
            brixell_engine: BrixellEngine::new(),
        }
    }
}

pub(crate) fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    // A panic while holding the lock leaves plain data behind; keep going.
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

#[tauri::command(async)]
pub fn get_printer_setup(
    state: State<'_, AppState>,
    machine: Option<String>,
) -> Result<PrinterSetup, AppError> {
    let machine = machine.unwrap_or_else(|| crate::workspace::DEFAULT_MACHINE.to_owned());
    lock(&state.workspace).printer_setup(&machine)
}

#[tauri::command(async)]
pub fn get_profile(
    state: State<'_, AppState>,
    kind: ProfileKind,
    name: String,
) -> Result<ProfileDetail, AppError> {
    lock(&state.workspace).profile_detail(kind, &name)
}

#[tauri::command(async)]
pub fn compare_profiles(
    state: State<'_, AppState>,
    kind: ProfileKind,
    a: String,
    b: String,
) -> Result<Vec<crate::workspace::ProfileDiff>, AppError> {
    lock(&state.workspace).compare_profiles(kind, &a, &b)
}

#[tauri::command(async)]
pub fn save_user_profile(
    state: State<'_, AppState>,
    kind: ProfileKind,
    base: String,
    name: String,
    changes: serde_json::Map<String, serde_json::Value>,
    replace: bool,
) -> Result<ProfileDetail, AppError> {
    let mut workspace = lock(&state.workspace);
    // Another profile of theirs goes only when they say so.
    if !replace
        && let Some(own) = workspace.own_profile(kind, &name)
        && own != base
    {
        return Err(AppError::new("profileExists", own));
    }
    workspace.save_user_profile(kind, &base, &name, &changes)
}

#[tauri::command(async)]
pub fn delete_user_profile(
    state: State<'_, AppState>,
    kind: ProfileKind,
    name: String,
) -> Result<(), AppError> {
    lock(&state.workspace).delete_user_profile(kind, &name)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileError {
    pub path: String,
    pub error: AppError,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenResult {
    pub models: Vec<ModelInfo>,
    /// Filaments, paint, parts and settings of the models that came with any.
    pub details: Vec<OpenedDetails>,
    /// By file: the filaments of the project it was saved from, slot 1 first.
    pub filaments: HashMap<String, Vec<brixell_mesh::FileFilament>>,
    pub errors: Vec<FileError>,
}

/// Opens several files in parallel off the UI thread; parsing and LOD generation happen outside the workspace lock.
#[tauri::command]
pub async fn open_models(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<OpenResult, AppError> {
    use rayon::prelude::*;
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || {
        let parsed: Vec<_> = paths
            .into_par_iter()
            .map(|path| {
                let res = Workspace::read_file_models(Path::new(&path));
                (path, res)
            })
            .collect();
        let mut result = OpenResult {
            models: Vec::new(),
            details: Vec::new(),
            filaments: HashMap::new(),
            errors: Vec::new(),
        };
        for (path, res) in &parsed {
            if res.is_ok() && path.to_ascii_lowercase().ends_with(".3mf") {
                let used = brixell_mesh::read_3mf_filaments(Path::new(path));
                if !used.is_empty() {
                    result.filaments.insert(path.clone(), used);
                }
            }
        }
        let mut guard = lock(&ws);
        for (path, res) in parsed {
            match res {
                Ok(opened) => {
                    let (models, details) = guard.insert_opened(opened);
                    result.models.extend(models);
                    result.details.extend(details);
                }
                Err(error) => result.errors.push(FileError { path, error }),
            }
        }
        result
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))
}

#[tauri::command]
pub async fn get_mesh(state: State<'_, AppState>, id: u32) -> Result<Response, AppError> {
    let ws = Arc::clone(&state.workspace);
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let mesh = lock(&ws).clone_mesh(id)?;
        Ok::<_, AppError>(Workspace::pack_mesh_bytes(&mesh))
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))??;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn get_mesh_lod(state: State<'_, AppState>, id: u32) -> Result<Response, AppError> {
    let ws = Arc::clone(&state.workspace);
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let source = match lock(&ws).display_mesh_or_source(id)? {
            Ok(ready) => return Ok::<_, AppError>(ready),
            Err(mesh) => mesh,
        };
        let lod = Arc::new(brixell_mesh::simplify_fast_lod(
            &source,
            crate::workspace::display_lod_target(source.triangles.len()),
        ));
        let packed = Workspace::pack_light_mesh_bytes(&lod);
        lock(&ws).set_display_mesh(id, lod);
        Ok(Some(packed))
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))??;
    Ok(Response::new(bytes.unwrap_or_default()))
}

#[tauri::command(async)]
pub fn add_primitive(
    state: State<'_, AppState>,
    kind: Primitive,
    size: f32,
    name: Option<String>,
) -> Result<ModelInfo, AppError> {
    let mut workspace = lock(&state.workspace);
    let added = workspace.add_primitive(kind, size)?;
    // The screen knows the language; the shape's own name is Portuguese.
    match name {
        Some(name) => workspace.rename(added.id, name),
        None => Ok(added),
    }
}

/// How to fix a translation, in the browser.
#[tauri::command]
pub async fn open_translation_help(app: AppHandle) -> Result<(), AppError> {
    const PAGE: &str = "https://github.com/gustavofvs/brixell-slicer/blob/main/docs/translating.md";
    app.opener()
        .open_url(PAGE, None::<&str>)
        .map_err(|e| AppError::new("unknown", e))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairResult {
    pub model: ModelInfo,
    pub report: brixell_mesh::RepairReport,
}

#[tauri::command]
pub async fn repair_model(state: State<'_, AppState>, id: u32) -> Result<RepairResult, AppError> {
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || {
        let mesh = lock(&ws).clone_mesh(id)?;
        let (repaired, report) = brixell_mesh::repair_mesh(&mesh);
        let mesh_report = repaired.report();
        let model = lock(&ws).insert_reshaped(id, repaired, mesh_report)?;
        Ok(RepairResult { model, report })
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))?
}

#[tauri::command]
pub async fn import_profiles(
    state: State<'_, AppState>,
    path: String,
    machine: String,
) -> Result<Vec<crate::workspace::ImportedProfile>, AppError> {
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || {
        lock(&ws).import_profiles(Path::new(&path), &machine)
    })
    .await
    .map_err(|e| AppError::new("profileImport", e))?
}

#[tauri::command]
pub async fn adaptive_layers(
    state: State<'_, AppState>,
    id: u32,
    matrix: [f32; 16],
    machine: String,
    quality: f64,
) -> Result<Vec<(f64, f64)>, AppError> {
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || {
        lock(&ws).adaptive_layers(id, &matrix, &machine, quality)
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))?
}

/// The part's thinnest wall in mm as it was drawn, when under `limit`.
#[tauri::command]
pub async fn thinnest_wall(
    state: State<'_, AppState>,
    id: u32,
    limit: f32,
) -> Result<Option<f32>, AppError> {
    let mesh = lock(&state.workspace).mesh_of(id)?;
    tauri::async_runtime::spawn_blocking(move || brixell_mesh::thinnest_wall(&mesh, limit))
        .await
        .map_err(|e| AppError::new("readFailed", e))
}

/// A solid of a part, as it stands; `negative` ones are cut out of the others.
#[derive(serde::Deserialize)]
pub struct StandingSolid {
    id: u32,
    matrix: [f32; 16],
    negative: bool,
}

/// What of a part would fall without support.
#[derive(serde::Serialize)]
pub struct SupportNeed {
    /// Surface, mm².
    area: f64,
    places: usize,
    /// Places with nothing at all under them.
    floating: usize,
    /// Places worth a warning; the others only come out rough underneath.
    serious: usize,
}

/// What of the part, as it stands, would fall without support when it is
/// printed with the weakest of `materials` over air.
#[tauri::command]
pub async fn support_need(
    state: State<'_, AppState>,
    solids: Vec<StandingSolid>,
    angle: f64,
    materials: Vec<String>,
) -> Result<SupportNeed, AppError> {
    /// The answer hardly depends on it, so it does not follow the preset.
    const LAYER: f64 = 0.2;
    let meshes = {
        let ws = lock(&state.workspace);
        solids
            .iter()
            .map(|s| ws.mesh_of(s.id))
            .collect::<Result<Vec<_>, _>>()?
    };
    tauri::async_runtime::spawn_blocking(move || {
        let (mut parts, mut cuts) = (Vec::new(), Vec::new());
        for (s, mesh) in solids.iter().zip(&meshes) {
            let standing = mesh.transformed(&crate::workspace::from_three(&s.matrix));
            if s.negative { &mut cuts } else { &mut parts }.push(standing);
        }
        let stretch = materials
            .iter()
            .map(|m| brixell_engine::hold::stretch(m))
            .fold(1.0, f64::min);
        let need = brixell_engine::hold::support_need(&parts, &cuts, LAYER, angle, stretch);
        SupportNeed {
            area: need.area,
            places: need.places,
            floating: need.floating,
            serious: need.serious,
        }
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))
}

// Simplify, reload and replace work outside the workspace lock (a big mesh
// takes a while) and return a new model, so the old shape is there for undo.

#[tauri::command]
pub async fn simplify_model(
    state: State<'_, AppState>,
    id: u32,
    share: f64,
) -> Result<ModelInfo, AppError> {
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || {
        let mesh = lock(&ws).clone_mesh(id)?;
        let mesh = Workspace::simplified(&mesh, share);
        let report = mesh.report();
        lock(&ws).insert_reshaped(id, mesh, report)
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))?
}

#[tauri::command]
pub async fn reload_model(state: State<'_, AppState>, id: u32) -> Result<ModelInfo, AppError> {
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || {
        let (source, name) = lock(&ws).source_of(id)?;
        let mesh = Workspace::read_again(&source, &name)?;
        let report = mesh.report();
        lock(&ws).insert_reshaped(id, mesh, report)
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))?
}

/// The new shape for a part; the app puts it in the part's place.
#[tauri::command]
pub async fn replace_model(
    state: State<'_, AppState>,
    path: String,
) -> Result<ModelInfo, AppError> {
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || {
        let model = Workspace::read_replacement(Path::new(&path))?;
        Ok(lock(&ws).insert(model))
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))?
}

#[tauri::command]
pub async fn duplicate_model(state: State<'_, AppState>, id: u32) -> Result<ModelInfo, AppError> {
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || lock(&ws).duplicate(id))
        .await
        .map_err(|e| AppError::new("readFailed", e))?
}

/// A piece of a cut part, and which one it is.
#[derive(serde::Serialize)]
pub struct CutPiece {
    role: crate::workspace::CutRole,
    model: ModelInfo,
}

/// Cuts a part with a plane, maybe with a joint; see `Workspace::cut`.
#[tauri::command]
pub async fn cut_model(
    state: State<'_, AppState>,
    id: u32,
    matrix: [f32; 16],
    options: brixell_mesh::CutOptions,
    pin: String,
) -> Result<Vec<CutPiece>, AppError> {
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || {
        // The plate stays free while the shape is worked out, here and below.
        let model = lock(&ws).model(id)?.clone();
        let parts = Workspace::cut(&model, &matrix, &options, &pin)?;
        let mut ws = lock(&ws);
        Ok(parts
            .into_iter()
            .map(|(role, m)| CutPiece {
                role,
                model: ws.insert(m),
            })
            .collect())
    })
    .await
    .map_err(|e| AppError::new("booleanFailed", e))?
}

/// One part of a boolean: a model where it sits, and how it joins the ones before it.
#[derive(serde::Deserialize)]
pub struct BooleanItem {
    id: u32,
    matrix: [f32; 16],
    op: brixell_mesh::BoolOp,
}

/// Union, subtraction or intersection of placed parts; see `Workspace::boolean`.
#[tauri::command]
pub async fn boolean_models(
    state: State<'_, AppState>,
    base: u32,
    matrix: [f32; 16],
    others: Vec<BooleanItem>,
) -> Result<ModelInfo, AppError> {
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || {
        let (base, others) = {
            let ws = lock(&ws);
            let others: Result<Vec<_>, AppError> = others
                .into_iter()
                .map(|o| Ok((ws.model(o.id)?.clone(), o.matrix, o.op)))
                .collect();
            (ws.model(base)?.clone(), others?)
        };
        let joined = Workspace::boolean((&base, &matrix), &others)?;
        Ok(lock(&ws).insert(joined))
    })
    .await
    .map_err(|e| AppError::new("booleanFailed", e))?
}

#[tauri::command]
pub async fn add_calibration(
    state: State<'_, AppState>,
    shape: brixell_mesh::CalibrationShape,
    labels: Vec<String>,
    height: f32,
    name: String,
) -> Result<ModelInfo, AppError> {
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || {
        lock(&ws).add_calibration(shape, &labels, height, &name)
    })
    .await
    .map_err(|e| AppError::new("invalidJob", e))?
}

#[tauri::command]
pub async fn add_text(
    state: State<'_, AppState>,
    options: brixell_mesh::TextOptions,
) -> Result<ModelInfo, AppError> {
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || lock(&ws).add_text(&options))
        .await
        .map_err(|e| AppError::new("textFailed", e))?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PiecePart {
    letters: bool,
    ring: usize,
    foot: bool,
    /// Bytes of its mesh, in `get_mesh` layout, one after the other.
    bytes: usize,
    /// Where each copy goes once the piece is put together, as 3 rows of 4.
    poses: Vec<[[f32; 4]; 3]>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PieceHead {
    parts: Vec<PiecePart>,
    /// Of the piece itself as it prints, without its feet, mm.
    size: [f32; 3],
    thin: bool,
    missing: Vec<String>,
}

/// A personalized piece to look at while it is being typed: a JSON header
/// (its length first, padded to 4 bytes) and the mesh of each color.
#[tauri::command]
pub async fn preview_piece(options: brixell_mesh::MakerOptions) -> Result<Response, AppError> {
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let piece = brixell_mesh::make(&options).map_err(|e| AppError::new("makeFailed", e))?;
        let mut head = PieceHead {
            parts: Vec::new(),
            size: [0.0; 3],
            thin: piece.thin,
            missing: piece.missing,
        };
        let mut meshes = Vec::new();
        for item in &piece.items {
            for part in &item.parts {
                let packed = Workspace::pack_mesh_bytes(&part.mesh);
                head.parts.push(PiecePart {
                    letters: part.letters,
                    ring: part.ring,
                    foot: item.foot,
                    bytes: packed.len(),
                    poses: item.poses.iter().map(|p| p.m).collect(),
                });
                meshes.extend(packed);
                if let Some(b) = part.mesh.bounds().filter(|_| !item.foot) {
                    let s = b.size();
                    head.size = [
                        head.size[0].max(s.x),
                        head.size[1].max(s.y),
                        head.size[2].max(b.max.z),
                    ];
                }
            }
        }
        let mut json = serde_json::to_vec(&head).map_err(|e| AppError::new("makeFailed", e))?;
        json.resize(json.len().next_multiple_of(4), b' ');
        let mut out = (json.len() as u32).to_le_bytes().to_vec();
        out.extend(json);
        out.extend(meshes);
        Ok::<_, AppError>(out)
    })
    .await
    .map_err(|e| AppError::new("makeFailed", e))??;
    Ok(Response::new(bytes))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MadeResult {
    models: Vec<ModelInfo>,
    details: Vec<OpenedDetails>,
    /// Models that are feet.
    feet: Vec<u32>,
}

/// Makes personalized pieces, one per name, ready to go on the plate.
/// `foot` names the feet of the ones that stand.
#[tauri::command]
pub async fn make_pieces(
    state: State<'_, AppState>,
    pieces: Vec<brixell_mesh::MakerOptions>,
    foot: String,
) -> Result<MadeResult, AppError> {
    use rayon::prelude::*;
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || {
        let made = pieces
            .par_iter()
            .map(|o| {
                let piece = brixell_mesh::make(o).map_err(|e| AppError::new("makeFailed", e))?;
                let name = o.text.split_whitespace().collect::<Vec<_>>().join(" ");
                Ok(Workspace::made_to_open(piece, &name, &foot))
            })
            .collect::<Result<Vec<_>, AppError>>()?;
        let (feet, opened): (Vec<bool>, Vec<_>) = made.into_iter().flatten().unzip();
        let (models, details) = lock(&ws).insert_opened(opened);
        let feet = models.iter().zip(feet).filter(|(_, f)| *f);
        Ok(MadeResult {
            feet: feet.map(|(m, _)| m.id).collect(),
            models,
            details,
        })
    })
    .await
    .map_err(|e| AppError::new("makeFailed", e))?
}

/// Font families on this computer, for the 3D text tool.
#[tauri::command]
pub async fn font_families() -> Vec<String> {
    brixell_mesh::font_families()
}

#[tauri::command]
pub async fn split_model(
    state: State<'_, AppState>,
    id: u32,
    matrix: [f32; 16],
) -> Result<Vec<ModelInfo>, AppError> {
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || {
        let model = lock(&ws).model(id)?.clone();
        let parts = Workspace::split(&model, &matrix)?;
        Ok(lock(&ws).insert_all(parts))
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))?
}

#[tauri::command(async)]
pub fn list_printers(state: State<'_, AppState>) -> Vec<MachineInfo> {
    lock(&state.workspace).printers()
}

/// Path of a G-code sliced this session (the last one when `None`) and the
/// pause command of the given printer.
pub fn sliced_gcode(
    state: &AppState,
    requested: Option<&str>,
    machine: Option<&str>,
) -> Result<(PathBuf, String), AppError> {
    let ws = lock(&state.workspace);
    Ok((
        ws.gcode(requested)?,
        ws.pause_gcode(machine.unwrap_or_default()),
    ))
}

/// Writes `src` to `dest` with the pauses set on the preview, as a
/// `.gcode.3mf` package when `file` says what goes around the G-code.
pub(crate) fn write_print(
    src: &Path,
    dest: &Path,
    file: Option<&PrintFile>,
    pauses: &[f64],
    pause: &str,
) -> std::io::Result<()> {
    if file.is_none() && pauses.is_empty() {
        return std::fs::copy(src, dest).map(|_| ());
    }
    let text = std::fs::read_to_string(src)?;
    let text = if pauses.is_empty() {
        text
    } else {
        brixell_core::gcode::insert_pauses(&text, pauses, pause)
    };
    let Some(file) = file else {
        return std::fs::write(dest, text);
    };
    let summary = brixell_core::gcode::summarize(&text);
    let out = std::io::BufWriter::new(std::fs::File::create(dest)?);
    file.write(out, &text, &summary, pauses.len())
}

/// Opens the sliced plate in Bambu Connect, Bambu Lab's own program that sends
/// files to its printers: they take files from no other program.
#[tauri::command]
pub async fn open_in_bambu_connect(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
    gcode: Option<String>,
    pauses: Vec<f64>,
    machine: String,
) -> Result<(), AppError> {
    let (src, file, pause) = {
        let ws = lock(&state.workspace);
        let src = ws.gcode(gcode.as_deref())?;
        let file = ws.print_files.get(&src).cloned();
        (src, file, ws.pause_gcode(&machine))
    };
    let Some(file) = file else {
        return Err(AppError::new("notBambu", machine));
    };
    let name: String = name
        .chars()
        .map(|c| {
            if c.is_control() || "/\\:*?\"<>|".contains(c) {
                '_'
            } else {
                c
            }
        })
        .take(80)
        .collect();
    let dest = src.with_file_name(format!("{}.gcode.3mf", name.trim()));
    let path = dest.clone();
    tauri::async_runtime::spawn_blocking(move || {
        write_print(&src, &dest, Some(&file), &pauses, &pause)
    })
    .await
    .map_err(|e| AppError::new("saveFailed", e))?
    .map_err(|e| AppError::new("saveFailed", e))?;
    let encode = |s: &str| utf8_percent_encode(s, NON_ALPHANUMERIC).to_string();
    let url = format!(
        "bambu-connect://import-file?path={}&name={}&version=1.0.0",
        encode(&path.to_string_lossy()),
        encode(name.trim()),
    );
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| AppError::new("bambuConnectMissing", e))
}

/// Writes the last sliced G-code where the user chose, with the pauses set on
/// the preview (heights in mm) added for the given printer. A name ending in
/// `.3mf` gets the package Bambu Lab's printers take.
#[tauri::command]
pub async fn save_gcode(
    state: State<'_, AppState>,
    dest: String,
    gcode: Option<String>,
    pauses: Option<Vec<f64>>,
    machine: Option<String>,
) -> Result<(), AppError> {
    let dest = PathBuf::from(dest);
    let package = dest
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("3mf"));
    let (src, file, pause) = {
        let ws = lock(&state.workspace);
        let src = ws.gcode(gcode.as_deref())?;
        let file = ws.print_files.get(&src).filter(|_| package).cloned();
        let pause = ws.pause_gcode(machine.as_deref().unwrap_or_default());
        (src, file, pause)
    };
    if package && file.is_none() {
        return Err(AppError::new("notBambu", dest.display()));
    }
    let pauses = pauses.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        write_print(&src, &dest, file.as_ref(), &pauses, &pause)
    })
    .await
    .map_err(|e| AppError::new("saveFailed", e))?
    .map_err(|e| AppError::new("saveFailed", e))?;
    Ok(())
}

#[tauri::command]
pub async fn save_project(
    state: State<'_, AppState>,
    path: String,
    objects: Vec<ProjectObject>,
    app: serde_json::Value,
) -> Result<(), AppError> {
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || {
        let parts = lock(&ws).placed(&objects)?;
        Workspace::save_project(Path::new(&path), &parts, app)
    })
    .await
    .map_err(|e| AppError::new("saveFailed", e))?
}

#[tauri::command]
pub async fn export_plate(
    state: State<'_, AppState>,
    path: String,
    objects: Vec<ProjectObject>,
) -> Result<(), AppError> {
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || {
        let parts = lock(&ws).placed(&objects)?;
        Workspace::export_plate(Path::new(&path), &parts)
    })
    .await
    .map_err(|e| AppError::new("saveFailed", e))?
}

/// `None` when the file is a plain 3MF without Brixell settings.
#[tauri::command]
pub async fn open_project(
    state: State<'_, AppState>,
    path: String,
) -> Result<Option<OpenedProject>, AppError> {
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || {
        let read = Workspace::read_project(Path::new(&path))?;
        Ok(read.map(|(app, models)| OpenedProject {
            app,
            models: lock(&ws).insert_all(models),
        }))
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))?
}

#[tauri::command(async)]
pub fn remove_model(state: State<'_, AppState>, id: u32) {
    let empty = {
        let mut ws = lock(&state.workspace);
        ws.remove(id);
        ws.models.is_empty()
    };
    if empty {
        clear_cached_outputs(&state);
    }
}

fn clear_cached_outputs(state: &AppState) {
    *lock(&state.gcode_lines) = None;
    *lock(&state.toolpaths_cache) = None;
    let mut cache = lock(&state.slice_cache);
    cache.clear();
    cache.shrink_to_fit();
    state.brixell_engine.clear_cache();
}

/// Drops cached preview toolpaths, G-code text, and idle engine stage caches.
#[tauri::command(async)]
pub fn release_preview_cache(state: State<'_, AppState>) {
    *lock(&state.gcode_lines) = None;
    *lock(&state.toolpaths_cache) = None;
    if lock(&state.workspace).models.is_empty() {
        let mut cache = lock(&state.slice_cache);
        cache.clear();
        cache.shrink_to_fit();
        state.brixell_engine.clear_cache();
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlicerInstall {
    pub id: &'static str,
    pub name: &'static str,
    pub version: Option<String>,
    pub path: String,
}

#[tauri::command(async)]
pub fn find_slicers(custom_path: Option<String>) -> Vec<SlicerInstall> {
    find_installations(custom_path.as_deref().map(Path::new))
        .into_iter()
        .map(|i| SlicerInstall {
            id: i.flavor.id(),
            name: i.flavor.display_name(),
            version: i.version,
            path: i.exe.to_string_lossy().into_owned(),
        })
        .collect()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SliceArgs {
    pub request: SliceRequest,
    pub slicer_path: Option<String>,
    /// Sliced behind what is on screen: it does not show progress there, take
    /// the place of its preview or stop with its Cancel button.
    #[serde(default)]
    pub quiet: bool,
}

fn work_dir(app: &AppHandle) -> Result<PathBuf, AppError> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or_default();
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| AppError::new("cacheDir", e))?
        .join("slices")
        .join(stamp.to_string());
    std::fs::create_dir_all(&dir).map_err(|e| AppError::new("cacheDir", e))?;
    Ok(dir)
}

/// Which engine slices. `BRIXELL_ENGINE=brixell` or `=orca` forces one (for
/// tests and the benchmark). Otherwise Orca (or Anycubic Slicer Next) while
/// the Brixell engine is still catching up, and the Brixell engine when no
/// Orca is installed, so slicing always works.
/// The Brixell engine is the default (decided 2026-12-18). `BRIXELL_ENGINE=orca`
/// forces OrcaSlicer or Anycubic Slicer Next. When Brixell refuses a job it
/// cannot do yet, the slice falls back to Orca if one is installed.
fn pick_engine(
    brixell: &BrixellEngine,
    slicer_path: Option<&str>,
) -> Result<Box<dyn SlicerEngine>, AppError> {
    let forced = std::env::var("BRIXELL_ENGINE").unwrap_or_default();
    if forced != "orca" {
        return Ok(Box::new(brixell.clone()));
    }
    orca_engine(slicer_path).ok_or_else(|| {
        AppError::new(
            "slicerNotFound",
            "no OrcaSlicer or Anycubic Slicer Next found",
        )
    })
}

fn orca_engine(slicer_path: Option<&str>) -> Option<Box<dyn SlicerEngine>> {
    find_installations(slicer_path.map(Path::new))
        .into_iter()
        .next()
        .map(|install| Box::new(OrcaEngine::new(install)) as Box<dyn SlicerEngine>)
}

/// Keeps a slice on the list "Cancel" stops until it is over, however it ends.
struct Running<'a>(&'a AppState, &'a CancelToken);

impl Drop for Running<'_> {
    fn drop(&mut self) {
        lock(&self.0.cancel).retain(|c| !c.is(self.1));
    }
}

#[tauri::command]
pub async fn slice(
    app: AppHandle,
    state: State<'_, AppState>,
    args: SliceArgs,
) -> Result<SliceResult, AppError> {
    let engine = pick_engine(&state.brixell_engine, args.slicer_path.as_deref())?;
    let engine_id = engine.info().id;
    let work = work_dir(&app)?;
    let ws = Arc::clone(&state.workspace);
    let cache = Arc::clone(&state.slice_cache);
    let request = args.request.clone();
    let bands = args
        .request
        .calibration
        .as_ref()
        .map(|c| c.bands.clone())
        .unwrap_or_default();

    let cancel = CancelToken::default();
    if !args.quiet {
        lock(&state.cancel).push(cancel.clone());
    }
    let fallback =
        if engine_id == ENGINE_ID && std::env::var("BRIXELL_ENGINE").as_deref() != Ok(ENGINE_ID) {
            orca_engine(args.slicer_path.as_deref())
        } else {
            None
        };

    let bands_for_key = bands.clone();
    let cancel_run = cancel.clone();
    // What the active plugins do to this slice.
    let plugins = app.state::<PluginState>();
    let window: Arc<dyn plugin_hooks::Window> = Arc::new(app.clone());
    let mut steps = plugin_hooks::steps(&lock(&plugins.store), &window, &plugins.asks);
    let prep_and_run = tauri::async_runtime::spawn_blocking(move || {
        let mut job = lock(&ws).build_job(&request, work)?;
        let scripts = crate::workspace::take_post_process(&mut job);
        let (flavor, base_retraction) = crate::workspace::calibration_inputs(&job);
        job.plate.hooks = std::mem::take(&mut steps.layers);
        let key = slice_key(&job, &engine_id, &(&bands_for_key, &scripts, steps.key()));
        if engine_id != ENGINE_ID && !job.plate.hooks.is_empty() {
            return Err(AppError::new("pluginEngine", &engine_id));
        }
        let after = (steps.gcode, plugin_hooks::limits(&job));
        let file = PrintFile::new(&job, |view, size| brixell_engine::picture(&job, view, size));
        let hit = {
            let mut cache = lock(&cache);
            let at = cache
                .iter()
                .position(|(k, out)| *k == key && out.gcode_path.exists());
            // Back to the end of the queue: the plates in use stay longest.
            at.map(|i| {
                let entry = cache.remove(i);
                let out = entry.1.clone();
                cache.push(entry);
                out
            })
        };
        if let Some(out) = hit {
            let _ = std::fs::remove_dir(&job.work_dir);
            return Ok::<_, AppError>((
                out,
                file,
                key,
                flavor,
                base_retraction,
                scripts,
                after,
                true,
            ));
        }

        let res = match engine.slice(&job, &cancel_run) {
            // Something the Brixell engine cannot print yet: let Orca do it.
            // Orca would call the filament changer, so swaps by hand never go there.
            Err(SliceError::Engine(_))
                if fallback.is_some()
                    && !job.plate.manual_changes
                    && job.plate.hooks.is_empty()
                    // It does not know which nozzle the person chose either.
                    && !job.filaments.iter().any(|f| f.contains_key(NOZZLE_KEY))
                    && !cancel_run.is_cancelled() =>
            {
                fallback.expect("checked").slice(&job, &cancel_run)
            }
            other => other,
        };
        let output = match res {
            Ok(out) => out,
            Err(SliceError::Cancelled) => return Err(AppError::new("cancelled", "cancelled")),
            Err(SliceError::Hook(e)) => return Err(AppError::new("pluginHook", e)),
            Err(SliceError::Plate(code, parts)) => return Err(AppError::new(code, parts)),
            Err(e) => return Err(AppError::new("sliceFailed", e)),
        };
        Ok((
            output,
            file,
            key,
            flavor,
            base_retraction,
            scripts,
            after,
            false,
        ))
    })
    .await;
    let _running = Running(&state, &cancel);

    let (mut output, file, key, flavor, base_retraction, scripts, after, from_cache) =
        match prep_and_run {
            Ok(Ok(val)) => val,
            Ok(Err(e)) => return Err(e),
            Err(e) => return Err(AppError::new("sliceFailed", e)),
        };
    if from_cache {
        if !args.quiet {
            read_ahead(&state, &output.gcode_path);
        }
        return lock(&state.workspace).finish_slice(output, file, &args.request.cost, !args.quiet);
    }
    if !bands.is_empty() {
        // The calibration's changes along the height go into the finished G-code.
        let path = output.gcode_path.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<(), AppError> {
            let text =
                std::fs::read_to_string(&path).map_err(|e| AppError::new("sliceFailed", e))?;
            let done = brixell_core::calibration::apply(&text, &bands, &flavor, base_retraction)
                .map_err(|e| AppError::new("calibrationFailed", e))?;
            std::fs::write(&path, done).map_err(|e| AppError::new("sliceFailed", e))
        })
        .await
        .map_err(|e| AppError::new("sliceFailed", e))??;
    }
    if !scripts.is_empty() {
        let path = output.gcode_path.clone();
        tauri::async_runtime::spawn_blocking(move || {
            crate::workspace::run_post_process(&scripts, &path)
        })
        .await
        .map_err(|e| AppError::new("postProcessFailed", e))??;
    }
    let (gcode_steps, limits) = after;
    if !gcode_steps.is_empty() {
        let (path, cancel) = (output.gcode_path.clone(), cancel.clone());
        output.summary = tauri::async_runtime::spawn_blocking(move || {
            plugin_hooks::change_gcode(&gcode_steps, &path, &limits, &cancel)?;
            std::fs::read_to_string(&path)
                .map(|text| brixell_core::gcode::summarize(&text))
                .map_err(|e| AppError::new("sliceFailed", e))
        })
        .await
        .map_err(|e| AppError::new("sliceFailed", e))??;
    }
    {
        let mut cache = lock(&state.slice_cache);
        cache.retain(|(k, _)| *k != key);
        cache.push((key, output.clone()));
        if cache.len() > SLICE_CACHE {
            cache.remove(0);
        }
    }
    if !args.quiet {
        read_ahead(&state, &output.gcode_path);
    }
    lock(&state.workspace).finish_slice(output, file, &args.request.cost, !args.quiet)
}

/// How far the slice in progress is, from 0 to 1; 0 when there is none.
#[tauri::command]
pub fn slice_progress(state: State<'_, AppState>) -> f64 {
    lock(&state.cancel)
        .last()
        .map_or(0.0, |c| c.progress().get())
}

#[tauri::command]
pub fn cancel_slice(state: State<'_, AppState>) {
    for c in lock(&state.cancel).iter() {
        c.cancel();
    }
}

/// The packed preview of a G-code file, read once: whoever comes second waits
/// for the first instead of reading the file again.
fn pack_preview(cache: &ToolpathsCache, path: &Path) -> Result<(), AppError> {
    let mut slot = lock(cache);
    if slot.as_ref().is_some_and(|(cached, _)| cached == path) {
        return Ok(());
    }
    *slot = Some((path.to_owned(), Some(read_toolpaths(path)?)));
    Ok(())
}

fn read_toolpaths(path: &Path) -> Result<Vec<u8>, AppError> {
    let text = std::fs::read_to_string(path).map_err(|e| AppError::new("readFailed", e))?;
    Ok(brixell_core::preview::pack_toolpaths(
        &brixell_core::gcode::toolpaths(&text),
    ))
}

/// Prepares the preview of a fresh slice while the window shows the result.
fn read_ahead(state: &AppState, path: &Path) {
    let (cache, path) = (Arc::clone(&state.toolpaths_cache), path.to_owned());
    tauri::async_runtime::spawn_blocking(move || pack_preview(&cache, &path));
}

#[tauri::command]
pub async fn get_toolpaths(
    state: State<'_, AppState>,
    gcode: Option<String>,
) -> Result<Response, AppError> {
    let path = lock(&state.workspace).gcode(gcode.as_deref())?;
    let cache = Arc::clone(&state.toolpaths_cache);
    tauri::async_runtime::spawn_blocking(move || {
        pack_preview(&cache, &path)?;
        // The window keeps its own copy, tens of MB on a detailed print: this
        // one goes, and the file is read again if it ever asks twice.
        let ready = lock(&cache)
            .as_mut()
            .filter(|(cached, _)| *cached == path)
            .and_then(|(_, bytes)| bytes.take());
        ready
            .map_or_else(|| read_toolpaths(&path), Ok)
            .map(Response::new)
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))?
}

/// Where the G-code a printer is printing now is kept, so its panel can draw the
/// real part being built even after the app restarts or slices something else.
fn printing_gcode_path(app: &AppHandle, printer_id: i64) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("brixell-data"))
        .join("printing")
        .join(format!("{printer_id}.gcode"))
}

/// Keeps a copy of a slice just sent to a printer (only slices of this session).
#[tauri::command]
pub async fn keep_printing_gcode(
    app: AppHandle,
    state: State<'_, AppState>,
    printer_id: i64,
    gcode: Option<String>,
) -> Result<(), AppError> {
    let from = lock(&state.workspace).gcode(gcode.as_deref())?;
    let to = printing_gcode_path(&app, printer_id);
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(dir) = to.parent() {
            std::fs::create_dir_all(dir).map_err(|e| AppError::new("writeFailed", e))?;
        }
        std::fs::copy(&from, &to).map_err(|e| AppError::new("writeFailed", e))?;
        Ok(())
    })
    .await
    .map_err(|e| AppError::new("writeFailed", e))?
}

/// Toolpaths of what a printer is printing, in the layout of `get_toolpaths`.
#[tauri::command]
pub async fn printing_toolpaths(app: AppHandle, printer_id: i64) -> Result<Response, AppError> {
    let path = printing_gcode_path(&app, printer_id);
    tauri::async_runtime::spawn_blocking(move || {
        if !path.exists() {
            return Err(AppError::new("noSlice", "nothing kept for this printer"));
        }
        read_toolpaths(&path).map(Response::new)
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))?
}

/// The parts of what a printer is printing that it can leave out. Empty when
/// the file came from elsewhere or was sliced without the marks.
pub(crate) async fn kept_parts(
    app: &AppHandle,
    printer_id: i64,
) -> Result<Vec<PrintedPart>, AppError> {
    let path = printing_gcode_path(app, printer_id);
    tauri::async_runtime::spawn_blocking(move || match std::fs::File::open(&path) {
        Ok(f) => Ok(brixell_core::gcode::printed_parts(std::io::BufReader::new(
            f,
        ))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(AppError::new("readFailed", e)),
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))?
}

#[tauri::command]
pub async fn printing_parts(app: AppHandle, printer_id: i64) -> Result<Vec<PrintedPart>, AppError> {
    kept_parts(&app, printer_id).await
}

/// The parts to leave out now: those asked for that are in the print and still
/// going. Never all that is left, which is what stopping is for.
pub(crate) fn to_skip(
    parts: Vec<PrintedPart>,
    skipped: &[u32],
    asked: &[u32],
) -> Result<Vec<PrintedPart>, AppError> {
    let going: Vec<PrintedPart> = parts
        .into_iter()
        .filter(|p| !skipped.contains(&p.id))
        .collect();
    let all = going.len();
    let chosen: Vec<PrintedPart> = going
        .into_iter()
        .filter(|p| asked.contains(&p.id))
        .collect();
    if chosen.is_empty() || chosen.len() == all {
        return Err(AppError::new("skipNothingLeft", all));
    }
    Ok(chosen)
}

/// Two PNGs of a sliced G-code, the whole print and a close-up of its surface,
/// as the first one's length (u32) and then both files. `colors` are the slots'.
#[tauri::command]
pub async fn slice_pictures(
    state: State<'_, AppState>,
    gcode: String,
    colors: Vec<String>,
    width: u32,
    height: u32,
    closeup: u32,
) -> Result<Response, AppError> {
    let path = lock(&state.workspace).gcode(Some(&gcode))?;
    tauri::async_runtime::spawn_blocking(move || {
        let text = std::fs::read_to_string(&path).map_err(|e| AppError::new("readFailed", e))?;
        let p = brixell_engine::picture::pictures(
            &brixell_core::gcode::toolpaths(&text),
            &colors,
            (width.clamp(16, 1600), height.clamp(16, 1600)),
            closeup.clamp(16, 800),
        );
        let mut out = (p.whole.len() as u32).to_le_bytes().to_vec();
        out.extend(p.whole);
        out.extend(p.closeup);
        Ok(Response::new(out))
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))?
}

/// G-code lines `from..from+count` (from 1) of the last slice, for the preview panel.
#[tauri::command]
pub async fn get_gcode_lines(
    state: State<'_, AppState>,
    from: u32,
    count: u32,
    gcode: Option<String>,
) -> Result<Vec<String>, AppError> {
    let path = lock(&state.workspace).gcode(gcode.as_deref())?;
    let cached = lock(&state.gcode_lines)
        .as_ref()
        .filter(|l| l.path == path)
        .map(Arc::clone);
    let (lines, window) = tauri::async_runtime::spawn_blocking(move || {
        let lines = match cached {
            Some(lines) => lines,
            None => Arc::new(GcodeLines::open(path)?),
        };
        let window = lines.window(from, count)?;
        Ok((lines, window))
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))?
    .map_err(|e: std::io::Error| AppError::new("readFailed", e))?;
    *lock(&state.gcode_lines) = Some(lines);
    Ok(window)
}

/// Where one line in every `STRIDE` of a G-code file starts, so any window of
/// it is read straight from the disk: the text of a big print takes tens of
/// MB, and the panel shows a few lines at a time.
pub struct GcodeLines {
    path: PathBuf,
    marks: Vec<u64>,
}

impl GcodeLines {
    const STRIDE: usize = 1024;

    fn open(path: PathBuf) -> std::io::Result<Self> {
        let mut file = File::open(&path)?;
        let mut marks = vec![0];
        let mut block = vec![0; 1 << 16];
        let (mut start, mut lines) = (0u64, 0);
        loop {
            let read = file.read(&mut block)?;
            if read == 0 {
                return Ok(Self { path, marks });
            }
            for (at, _) in block[..read]
                .iter()
                .enumerate()
                .filter(|(_, b)| **b == b'\n')
            {
                lines += 1;
                if lines % Self::STRIDE == 0 {
                    marks.push(start + at as u64 + 1);
                }
            }
            start += read as u64;
        }
    }

    /// Lines `from..from+count`, counting from 1.
    fn window(&self, from: u32, count: u32) -> std::io::Result<Vec<String>> {
        let start = (from.max(1) - 1) as usize;
        let Some(&mark) = self.marks.get(start / Self::STRIDE) else {
            return Ok(Vec::new());
        };
        let mut file = File::open(&self.path)?;
        file.seek(SeekFrom::Start(mark))?;
        BufReader::new(file)
            .lines()
            .skip(start % Self::STRIDE)
            .take(count.min(500) as usize)
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::{GcodeLines, PrintedPart, to_skip};
    use std::io::Write as _;

    #[test]
    fn leaves_out_some_parts_but_never_the_last() {
        let parts = || -> Vec<PrintedPart> {
            (1..=3)
                .map(|id| PrintedPart {
                    id,
                    label: format!("p_id_{id}"),
                    name: "p".into(),
                    outline: Vec::new(),
                })
                .collect()
        };
        let ids = |skipped: &[u32], asked: &[u32]| {
            to_skip(parts(), skipped, asked).map(|p| p.iter().map(|p| p.id).collect::<Vec<_>>())
        };
        assert_eq!(ids(&[], &[2, 9]).unwrap(), [2]);
        assert_eq!(ids(&[1], &[1, 3]).unwrap(), [3]);
        for (skipped, asked) in [(&[][..], &[1, 2, 3][..]), (&[1, 2], &[3]), (&[2], &[2])] {
            assert_eq!(ids(skipped, asked).unwrap_err().code, "skipNothingLeft");
        }
    }

    fn numbered(lines: usize) -> (tempfile::NamedTempFile, GcodeLines) {
        let mut file = tempfile::NamedTempFile::new().unwrap();
        let text: String = (1..=lines).map(|n| format!("L{n}\n")).collect();
        file.write_all(text.as_bytes()).unwrap();
        let lines = GcodeLines::open(file.path().to_owned()).unwrap();
        (file, lines)
    }

    #[test]
    fn code_window_is_one_based_and_capped() {
        let (_file, text) = numbered(10);
        assert_eq!(text.window(1, 2).unwrap(), ["L1", "L2"]);
        assert_eq!(text.window(0, 1).unwrap(), ["L1"]);
        assert_eq!(text.window(9, 5).unwrap(), ["L9", "L10"]);
        assert!(text.window(20, 5).unwrap().is_empty());
    }

    #[test]
    fn code_window_reaches_any_line_of_a_long_file() {
        let (_file, text) = numbered(5000);
        for n in [1, 1023, 1024, 1025, 2048, 2049, 5000] {
            assert_eq!(text.window(n, 1).unwrap(), [format!("L{n}")]);
        }
        assert_eq!(text.window(1024, 2).unwrap(), ["L1024", "L1025"]);
        assert_eq!(text.window(1, 9999).unwrap().len(), 500);
        assert!(text.window(5001, 1).unwrap().is_empty());
    }
}
