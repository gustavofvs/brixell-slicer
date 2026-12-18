//! Tauri commands for the slicer screen. Thin wrappers: the logic lives in
//! `workspace.rs` and the crates.

use crate::workspace::{
    AppError, ModelInfo, PrinterSetup, SliceRequest, SliceResult, Workspace, pack_toolpaths,
};
use brixell_core::engine::{CancelToken, SliceError, SlicerEngine};
use brixell_core::profiles::{MachineInfo, ProfileLibrary};
use brixell_mesh::Primitive;
use brixell_orca_bridge::{OrcaEngine, find_installations};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::ipc::Response;
use tauri::{AppHandle, Manager, State};

pub struct AppState {
    pub workspace: Mutex<Workspace>,
    pub cancel: Mutex<Option<CancelToken>>,
}

impl AppState {
    pub fn load(app: &AppHandle) -> Self {
        let library = app
            .path()
            .resolve("profiles", tauri::path::BaseDirectory::Resource)
            .ok()
            .and_then(|dir| ProfileLibrary::load_dir(&dir).ok())
            .unwrap_or_default();
        Self {
            workspace: Mutex::new(Workspace::new(library)),
            cancel: Mutex::new(None),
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

/// Opens several files; one bad file does not stop the others.
#[tauri::command]
pub async fn open_models(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<OpenResult, AppError> {
    let mut result = OpenResult {
        models: Vec::new(),
        errors: Vec::new(),
    };
    for path in paths {
        match lock(&state.workspace).open(Path::new(&path)) {
            Ok(models) => result.models.extend(models),
            Err(error) => result.errors.push(FileError { path, error }),
        }
    }
    Ok(result)
}

#[tauri::command]
pub fn get_mesh(state: State<'_, AppState>, id: u32) -> Result<Response, AppError> {
    Ok(Response::new(lock(&state.workspace).mesh_bytes(id)?))
}

#[tauri::command]
pub fn add_primitive(
    state: State<'_, AppState>,
    kind: Primitive,
    size: f32,
) -> Result<ModelInfo, AppError> {
    lock(&state.workspace).add_primitive(kind, size)
}

#[tauri::command]
pub fn duplicate_model(state: State<'_, AppState>, id: u32) -> Result<ModelInfo, AppError> {
    lock(&state.workspace).duplicate(id)
}

#[tauri::command]
pub fn list_printers(state: State<'_, AppState>) -> Vec<MachineInfo> {
    lock(&state.workspace).printers()
}

/// Copies the last sliced G-code to where the user chose to save it.
#[tauri::command]
pub async fn save_gcode(state: State<'_, AppState>, dest: String) -> Result<(), AppError> {
    let src = lock(&state.workspace)
        .last_gcode()
        .map(Path::to_owned)
        .ok_or_else(|| AppError::new("noSlice", "nothing sliced yet"))?;
    tauri::async_runtime::spawn_blocking(move || std::fs::copy(&src, &dest))
        .await
        .map_err(|e| AppError::new("saveFailed", e))?
        .map_err(|e| AppError::new("saveFailed", e))?;
    Ok(())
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

#[tauri::command]
pub async fn slice(
    app: AppHandle,
    state: State<'_, AppState>,
    args: SliceArgs,
) -> Result<SliceResult, AppError> {
    let install = find_installations(args.slicer_path.as_deref().map(Path::new))
        .into_iter()
        .next()
        .ok_or_else(|| {
            AppError::new(
                "slicerNotFound",
                "no OrcaSlicer or Anycubic Slicer Next found",
            )
        })?;
    let job = lock(&state.workspace).build_job(&args.request, work_dir(&app)?)?;

    let cancel = CancelToken::default();
    *lock(&state.cancel) = Some(cancel.clone());
    let engine = OrcaEngine::new(install);
    let run = tauri::async_runtime::spawn_blocking(move || engine.slice(&job, &cancel)).await;
    *lock(&state.cancel) = None;

    let output = match run {
        Ok(Ok(out)) => out,
        Ok(Err(SliceError::Cancelled)) => return Err(AppError::new("cancelled", "cancelled")),
        Ok(Err(e)) => return Err(AppError::new("sliceFailed", e)),
        Err(e) => return Err(AppError::new("sliceFailed", e)),
    };
    lock(&state.workspace).finish_slice(output, &args.request.cost)
}

#[tauri::command]
pub fn cancel_slice(state: State<'_, AppState>) {
    if let Some(c) = lock(&state.cancel).as_ref() {
        c.cancel();
    }
}

#[tauri::command]
pub async fn get_toolpaths(state: State<'_, AppState>) -> Result<Response, AppError> {
    let path = lock(&state.workspace)
        .last_gcode()
        .map(Path::to_owned)
        .ok_or_else(|| AppError::new("noSlice", "nothing sliced yet"))?;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let text = std::fs::read_to_string(&path).map_err(|e| AppError::new("readFailed", e))?;
        Ok::<_, AppError>(pack_toolpaths(&brixell_core::gcode::toolpaths(&text)))
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))??;
    Ok(Response::new(bytes))
}
