//! Tauri commands for the slicer screen. Thin wrappers: the logic lives in
//! `workspace.rs` and the crates.

use crate::workspace::{
    AppError, ModelInfo, OpenedProject, PrinterSetup, ProfileDetail, ProjectObject, SliceRequest,
    SliceResult, Workspace, pack_toolpaths,
};
use brixell_core::engine::{CancelToken, SliceError, SliceJob, SliceOutput, SlicerEngine};
use brixell_core::profiles::{MachineInfo, ProfileKind, ProfileLibrary};
use brixell_engine::{BrixellEngine, ENGINE_ID};
use brixell_mesh::Primitive;
use brixell_orca_bridge::{OrcaEngine, find_installations};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::ipc::Response;
use tauri::{AppHandle, Manager, State};

pub struct AppState {
    pub workspace: Arc<Mutex<Workspace>>,
    pub cancel: Mutex<Option<CancelToken>>,
    /// Lines of the last G-code read for the preview panel, kept so scrolling
    /// through moves does not read the file again.
    pub gcode_lines: Mutex<Option<(PathBuf, Arc<Vec<String>>)>>,
    /// Recent slices by what went in, so slicing the same plate again is instant.
    pub slice_cache: Mutex<Vec<(u64, SliceOutput)>>,
}

/// How many slices the cache keeps.
const SLICE_CACHE: usize = 16;

/// Feeds formatted text straight into a hasher, without building the string.
struct HashWriter(std::collections::hash_map::DefaultHasher);

impl std::fmt::Write for HashWriter {
    fn write_str(&mut self, s: &str) -> std::fmt::Result {
        std::hash::Hasher::write(&mut self.0, s.as_bytes());
        Ok(())
    }
}

/// What a slice depends on: meshes, settings, engine and the passes after it.
/// The work folder is left out, it changes every time.
fn slice_key(job: &SliceJob, engine: &str, extra: &impl std::fmt::Debug) -> u64 {
    use std::fmt::Write;
    let mut w = HashWriter(Default::default());
    let _ = write!(
        w,
        "{engine}|{:?}|{:?}|{:?}|{:?}|{:?}|{:?}",
        job.objects, job.machine, job.process, job.filaments, job.plate, extra
    );
    std::hash::Hasher::finish(&w.0)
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
            cancel: Mutex::new(None),
            gcode_lines: Mutex::new(None),
            slice_cache: Mutex::new(Vec::new()),
        }
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    // A panic while holding the lock leaves plain data behind; keep going.
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

#[tauri::command]
pub fn get_printer_setup(
    state: State<'_, AppState>,
    machine: Option<String>,
) -> Result<PrinterSetup, AppError> {
    let machine = machine.unwrap_or_else(|| crate::workspace::DEFAULT_MACHINE.to_owned());
    lock(&state.workspace).printer_setup(&machine)
}

#[tauri::command]
pub fn get_profile(
    state: State<'_, AppState>,
    kind: ProfileKind,
    name: String,
) -> Result<ProfileDetail, AppError> {
    lock(&state.workspace).profile_detail(kind, &name)
}

#[tauri::command]
pub fn compare_profiles(
    state: State<'_, AppState>,
    kind: ProfileKind,
    a: String,
    b: String,
) -> Result<Vec<crate::workspace::ProfileDiff>, AppError> {
    lock(&state.workspace).compare_profiles(kind, &a, &b)
}

#[tauri::command]
pub fn save_user_profile(
    state: State<'_, AppState>,
    kind: ProfileKind,
    base: String,
    name: String,
    changes: serde_json::Map<String, serde_json::Value>,
) -> Result<ProfileDetail, AppError> {
    lock(&state.workspace).save_user_profile(kind, &base, &name, &changes)
}

#[tauri::command]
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
    pub errors: Vec<FileError>,
}

/// Opens several files off the UI thread; parsing happens outside the workspace lock.
#[tauri::command]
pub async fn open_models(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<OpenResult, AppError> {
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || {
        let mut result = OpenResult {
            models: Vec::new(),
            errors: Vec::new(),
        };
        for path in paths {
            match Workspace::read_file_models(Path::new(&path)) {
                Ok(loaded) => {
                    let infos = lock(&ws).insert_loaded_models(loaded);
                    result.models.extend(infos);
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
    let bytes = tauri::async_runtime::spawn_blocking(move || lock(&ws).mesh_bytes(id))
        .await
        .map_err(|e| AppError::new("readFailed", e))??;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub fn add_primitive(
    state: State<'_, AppState>,
    kind: Primitive,
    size: f32,
) -> Result<ModelInfo, AppError> {
    lock(&state.workspace).add_primitive(kind, size)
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
        let model = lock(&ws).apply_repaired_mesh(id, repaired, mesh_report)?;
        Ok(RepairResult { model, report })
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))?
}

#[tauri::command]
pub fn import_profiles(
    state: State<'_, AppState>,
    path: String,
    machine: String,
) -> Result<Vec<crate::workspace::ImportedProfile>, AppError> {
    lock(&state.workspace).import_profiles(Path::new(&path), &machine)
}

#[tauri::command]
pub fn adaptive_layers(
    state: State<'_, AppState>,
    id: u32,
    matrix: [f32; 16],
    machine: String,
    quality: f64,
) -> Result<Vec<(f64, f64)>, AppError> {
    lock(&state.workspace).adaptive_layers(id, &matrix, &machine, quality)
}

#[tauri::command]
pub fn simplify_model(
    state: State<'_, AppState>,
    id: u32,
    share: f64,
) -> Result<ModelInfo, AppError> {
    lock(&state.workspace).simplify_model(id, share)
}

#[tauri::command]
pub fn reload_model(state: State<'_, AppState>, id: u32) -> Result<ModelInfo, AppError> {
    lock(&state.workspace).reload_model(id)
}

#[tauri::command]
pub fn replace_model(
    state: State<'_, AppState>,
    id: u32,
    path: String,
) -> Result<ModelInfo, AppError> {
    lock(&state.workspace).replace_model(id, Path::new(&path))
}

#[tauri::command]
pub fn duplicate_model(state: State<'_, AppState>, id: u32) -> Result<ModelInfo, AppError> {
    lock(&state.workspace).duplicate(id)
}

/// Cuts a part with a plane and maybe connectors; see `Workspace::cut`.
#[tauri::command]
pub fn cut_model(
    state: State<'_, AppState>,
    id: u32,
    matrix: [f32; 16],
    options: brixell_mesh::CutOptions,
) -> Result<Vec<ModelInfo>, AppError> {
    lock(&state.workspace).cut(id, &matrix, &options)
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
pub fn boolean_models(
    state: State<'_, AppState>,
    base: u32,
    matrix: [f32; 16],
    others: Vec<BooleanItem>,
) -> Result<ModelInfo, AppError> {
    let others: Vec<_> = others.into_iter().map(|o| (o.id, o.matrix, o.op)).collect();
    lock(&state.workspace).boolean((base, &matrix), &others)
}

#[tauri::command]
pub fn add_calibration(
    state: State<'_, AppState>,
    shape: brixell_mesh::CalibrationShape,
    labels: Vec<String>,
    height: f32,
    name: String,
) -> Result<ModelInfo, AppError> {
    lock(&state.workspace).add_calibration(shape, &labels, height, &name)
}

#[tauri::command]
pub fn add_text(
    state: State<'_, AppState>,
    options: brixell_mesh::TextOptions,
) -> Result<ModelInfo, AppError> {
    lock(&state.workspace).add_text(&options)
}

/// Font families on this computer, for the 3D text tool.
#[tauri::command]
pub async fn font_families() -> Vec<String> {
    brixell_mesh::font_families()
}

#[tauri::command]
pub fn split_model(
    state: State<'_, AppState>,
    id: u32,
    matrix: [f32; 16],
) -> Result<Vec<ModelInfo>, AppError> {
    lock(&state.workspace).split(id, &matrix)
}

#[tauri::command]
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

/// Writes the last sliced G-code where the user chose, with the pauses set on
/// the preview (heights in mm) added for the given printer.
#[tauri::command]
pub async fn save_gcode(
    state: State<'_, AppState>,
    dest: String,
    gcode: Option<String>,
    pauses: Option<Vec<f64>>,
    machine: Option<String>,
) -> Result<(), AppError> {
    let (src, pause) = {
        let ws = lock(&state.workspace);
        let src = ws.gcode(gcode.as_deref())?;
        (src, ws.pause_gcode(machine.as_deref().unwrap_or_default()))
    };
    let pauses = pauses.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || -> std::io::Result<()> {
        if pauses.is_empty() {
            return std::fs::copy(&src, &dest).map(|_| ());
        }
        let text = std::fs::read_to_string(&src)?;
        std::fs::write(
            &dest,
            brixell_core::gcode::insert_pauses(&text, &pauses, &pause),
        )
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
    lock(&state.workspace).save_project(Path::new(&path), &objects, app)
}

#[tauri::command]
pub async fn export_plate(
    state: State<'_, AppState>,
    path: String,
    objects: Vec<ProjectObject>,
) -> Result<(), AppError> {
    lock(&state.workspace).export_plate(Path::new(&path), &objects)
}

/// `None` when the file is a plain 3MF without Brixell settings.
#[tauri::command]
pub async fn open_project(
    state: State<'_, AppState>,
    path: String,
) -> Result<Option<OpenedProject>, AppError> {
    let ws = Arc::clone(&state.workspace);
    tauri::async_runtime::spawn_blocking(move || lock(&ws).open_project(Path::new(&path)))
        .await
        .map_err(|e| AppError::new("readFailed", e))?
}

#[tauri::command]
pub fn remove_model(state: State<'_, AppState>, id: u32) {
    lock(&state.workspace).remove(id);
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlicerInstall {
    pub id: &'static str,
    pub name: &'static str,
    pub version: Option<String>,
    pub path: String,
}

#[tauri::command]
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
fn pick_engine(slicer_path: Option<&str>) -> Result<Box<dyn SlicerEngine>, AppError> {
    let forced = std::env::var("BRIXELL_ENGINE").unwrap_or_default();
    if forced != "orca" {
        return Ok(Box::new(BrixellEngine::new()));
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

#[tauri::command]
pub async fn slice(
    app: AppHandle,
    state: State<'_, AppState>,
    args: SliceArgs,
) -> Result<SliceResult, AppError> {
    let engine = pick_engine(args.slicer_path.as_deref())?;
    let mut job = lock(&state.workspace).build_job(&args.request, work_dir(&app)?)?;
    // The scripts run here, after the slice, so an engine never runs them a second time.
    let scripts = crate::workspace::take_post_process(&mut job);
    let bands = args
        .request
        .calibration
        .as_ref()
        .map(|c| c.bands.clone())
        .unwrap_or_default();
    let (flavor, base_retraction) = crate::workspace::calibration_inputs(&job);
    let key = slice_key(&job, &engine.info().id, &(&bands, &scripts));
    let hit = lock(&state.slice_cache)
        .iter()
        .find(|(k, out)| *k == key && out.gcode_path.exists())
        .map(|(_, out)| out.clone());
    if let Some(out) = hit {
        // Same plate, same settings: the G-code from before is the answer.
        let _ = std::fs::remove_dir(&job.work_dir);
        return lock(&state.workspace).finish_slice(out, &args.request.cost);
    }

    let cancel = CancelToken::default();
    *lock(&state.cancel) = Some(cancel.clone());
    let fallback = if engine.info().id == ENGINE_ID
        && std::env::var("BRIXELL_ENGINE").as_deref() != Ok(ENGINE_ID)
    {
        orca_engine(args.slicer_path.as_deref())
    } else {
        None
    };
    let run = tauri::async_runtime::spawn_blocking(move || match engine.slice(&job, &cancel) {
        // Something the Brixell engine cannot print yet: let Orca do it.
        Err(SliceError::Engine(_)) if fallback.is_some() && !cancel.is_cancelled() => {
            fallback.expect("checked").slice(&job, &cancel)
        }
        other => other,
    })
    .await;
    *lock(&state.cancel) = None;

    let output = match run {
        Ok(Ok(out)) => out,
        Ok(Err(SliceError::Cancelled)) => return Err(AppError::new("cancelled", "cancelled")),
        Ok(Err(e)) => return Err(AppError::new("sliceFailed", e)),
        Err(e) => return Err(AppError::new("sliceFailed", e)),
    };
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
    {
        let mut cache = lock(&state.slice_cache);
        cache.retain(|(k, _)| *k != key);
        cache.push((key, output.clone()));
        if cache.len() > SLICE_CACHE {
            cache.remove(0);
        }
    }
    lock(&state.workspace).finish_slice(output, &args.request.cost)
}

#[tauri::command]
pub fn cancel_slice(state: State<'_, AppState>) {
    if let Some(c) = lock(&state.cancel).as_ref() {
        c.cancel();
    }
}

#[tauri::command]
pub async fn get_toolpaths(
    state: State<'_, AppState>,
    gcode: Option<String>,
) -> Result<Response, AppError> {
    let path = lock(&state.workspace).gcode(gcode.as_deref())?;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let text = std::fs::read_to_string(&path).map_err(|e| AppError::new("readFailed", e))?;
        Ok::<_, AppError>(pack_toolpaths(&brixell_core::gcode::toolpaths(&text)))
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))??;
    Ok(Response::new(bytes))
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
        .filter(|(p, _)| *p == path)
        .map(|(_, l)| Arc::clone(l));
    let lines = match cached {
        Some(l) => l,
        None => {
            let read = path.clone();
            let lines = tauri::async_runtime::spawn_blocking(move || {
                std::fs::read_to_string(&read)
                    .map(|t| Arc::new(t.lines().map(str::to_owned).collect::<Vec<_>>()))
                    .map_err(|e| AppError::new("readFailed", e))
            })
            .await
            .map_err(|e| AppError::new("readFailed", e))??;
            *lock(&state.gcode_lines) = Some((path, Arc::clone(&lines)));
            lines
        }
    };
    Ok(gcode_window(&lines, from, count))
}

fn gcode_window(lines: &[String], from: u32, count: u32) -> Vec<String> {
    let start = (from.max(1) - 1) as usize;
    let count = count.min(500) as usize;
    lines.iter().skip(start).take(count).cloned().collect()
}

#[cfg(test)]
mod tests {
    use super::gcode_window;

    #[test]
    fn gcode_window_is_one_based_and_capped() {
        let lines: Vec<String> = (1..=10).map(|n| format!("L{n}")).collect();
        assert_eq!(gcode_window(&lines, 1, 2), vec!["L1", "L2"]);
        assert_eq!(gcode_window(&lines, 0, 1), vec!["L1"]);
        assert_eq!(gcode_window(&lines, 9, 5), vec!["L9", "L10"]);
        assert!(gcode_window(&lines, 20, 5).is_empty());
    }
}
