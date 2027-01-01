//! Tauri IPC commands for the 3D Model Hub (`brixell-catalog`).

use crate::commands::AppState;
use crate::workspace::{AppError, CatalogEstimate, Workspace, file_picture};
use brixell_catalog::{
    CacheStats, CatalogDetail, CatalogError, CatalogFile, CatalogSummary, Collection, DiskCache,
    DownloadProgress, DownloadQueue, LibrarySnapshot, LibraryStore, LocalVariant,
    ParsedRecommendations, PrintJournalEntry, SavedThing, SearchPage, SearchQuery, SecretToken,
    ThingiverseClient, TokenSource, TokenStatus, hex_sha256, parse_recommendations, sha256_file,
};
use brixell_core::cost::CostInputs;
use brixell_core::settings::Overrides;
use brixell_mesh::PrintabilityReport;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Manager, State};

const ENV_TOKEN: &str = "THINGIVERSE_APP_TOKEN";
const PROGRESS_EVENT: &str = "catalog:download-progress";

pub struct CatalogState {
    pub cache: Arc<DiskCache>,
    pub library: Arc<Mutex<LibraryStore>>,
    pub queue: Arc<DownloadQueue>,
    pub estimate_cache: Mutex<HashMap<String, CatalogEstimate>>,
}

impl CatalogState {
    pub fn load(app: &AppHandle) -> Self {
        let cache_root = app
            .path()
            .app_cache_dir()
            .unwrap_or_else(|_| std::env::temp_dir().join("brixell-cache"))
            .join("catalog");
        let data_root = app
            .path()
            .app_data_dir()
            .unwrap_or_else(|_| std::env::temp_dir().join("brixell-data"))
            .join("catalog");

        let spare = std::env::temp_dir().join(format!("brixell-{}", uuid::Uuid::new_v4()));
        let cache = Arc::new(
            DiskCache::with_default_limits(cache_root)
                .or_else(|e| {
                    // The model library is not worth keeping the slicer shut.
                    eprintln!("catalog cache in a temporary folder: {e}");
                    DiskCache::with_default_limits(spare.join("cache"))
                })
                .expect("a temporary folder to write in"),
        );
        let library = Arc::new(Mutex::new(
            LibraryStore::load(data_root.join("library.v1.json"))
                .or_else(|e| {
                    // The file stays as it is, for the next start.
                    eprintln!("could not read the catalog library: {e}");
                    LibraryStore::load(spare.join("library.v1.json"))
                })
                .expect("an empty library"),
        ));

        Self {
            cache,
            library,
            queue: Arc::new(DownloadQueue::default()),
            estimate_cache: Mutex::new(HashMap::new()),
        }
    }

    fn client(&self) -> Result<ThingiverseClient, AppError> {
        let (token, _) = read_token_secret()?;
        ThingiverseClient::new(token, Arc::clone(&self.cache)).map_err(map_catalog_err)
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn map_catalog_err(err: CatalogError) -> AppError {
    AppError::new(err.code(), err)
}

fn read_token_secret() -> Result<(SecretToken, TokenSource), AppError> {
    if let Ok(env_val) = std::env::var(ENV_TOKEN) {
        let tok = SecretToken::new(env_val);
        if !tok.is_empty() {
            return Ok((tok, TokenSource::Env));
        }
    }
    if let Some(build_val) = option_env!("BRIXELL_THINGIVERSE_APP_TOKEN") {
        let tok = SecretToken::new(build_val);
        if !tok.is_empty() {
            return Ok((tok, TokenSource::Builtin));
        }
    }
    Err(AppError::new(
        "thingiverseNoToken",
        "app token not configured",
    ))
}

#[tauri::command(async)]
pub fn catalog_token_status() -> TokenStatus {
    match read_token_secret() {
        Ok((_, source)) => TokenStatus {
            configured: true,
            source,
        },
        Err(_) => TokenStatus {
            configured: false,
            source: TokenSource::None,
        },
    }
}

#[tauri::command]
pub async fn catalog_test_token(state: State<'_, CatalogState>) -> Result<bool, AppError> {
    let client = state.client()?;
    client.test_token().await.map_err(map_catalog_err)?;
    Ok(true)
}

#[tauri::command]
pub async fn catalog_search(
    state: State<'_, CatalogState>,
    query: SearchQuery,
) -> Result<SearchPage, AppError> {
    let client = state.client()?;
    let mut page = client.search(&query).await.map_err(map_catalog_err)?;
    let favs = lock(&state.library).favorite_ids();
    for item in &mut page.items {
        item.is_favorite = favs.contains(&item.id);
    }
    Ok(page)
}

#[tauri::command]
pub async fn catalog_popular(
    state: State<'_, CatalogState>,
    page: u32,
    per_page: u32,
) -> Result<SearchPage, AppError> {
    let client = state.client()?;
    let mut res = client
        .popular(page, per_page)
        .await
        .map_err(map_catalog_err)?;
    let favs = lock(&state.library).favorite_ids();
    for item in &mut res.items {
        item.is_favorite = favs.contains(&item.id);
    }
    Ok(res)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogDetailResponse {
    pub detail: CatalogDetail,
    pub recommendations: ParsedRecommendations,
}

#[tauri::command]
pub async fn catalog_detail(
    state: State<'_, CatalogState>,
    thing_id: u64,
) -> Result<CatalogDetailResponse, AppError> {
    let client = state.client()?;
    let mut detail = client
        .thing_detail(thing_id)
        .await
        .map_err(map_catalog_err)?;
    let favs = lock(&state.library).favorite_ids();
    detail.summary.is_favorite = favs.contains(&detail.summary.id);
    let recommendations = parse_recommendations(&detail);
    Ok(CatalogDetailResponse {
        detail,
        recommendations,
    })
}

#[tauri::command]
pub async fn catalog_thumbnail(
    state: State<'_, CatalogState>,
    thing_id: u64,
    url: String,
) -> Result<Response, AppError> {
    if !url.trim().is_empty()
        && let Some(bytes) = state.cache.read_thumb_url(thing_id, &url)
    {
        return Ok(Response::new(bytes));
    }
    if url.trim().is_empty()
        && let Some(bytes) = state.cache.read_thumb(thing_id)
    {
        return Ok(Response::new(bytes));
    }
    let client = state.client()?;
    let bytes = client
        .fetch_thumbnail(thing_id, &url)
        .await
        .map_err(map_catalog_err)?;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn catalog_download_file(
    app: AppHandle,
    state: State<'_, CatalogState>,
    thing_id: u64,
    file: CatalogFile,
) -> Result<String, AppError> {
    let client = state.client()?;
    let queue = Arc::clone(&state.queue);
    let app_handle = app.clone();
    let path = queue
        .download(client, thing_id, file, move |progress: DownloadProgress| {
            let _ = app_handle.emit(PROGRESS_EVENT, &progress);
        })
        .await
        .map_err(map_catalog_err)?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn catalog_cancel_download(state: State<'_, CatalogState>, task_id: String) -> bool {
    state.queue.cancel(&task_id)
}

#[tauri::command(async)]
pub fn catalog_cache_stats(state: State<'_, CatalogState>) -> CacheStats {
    state.cache.stats()
}

#[tauri::command(async)]
pub fn catalog_clear_cache(state: State<'_, CatalogState>) -> Result<CacheStats, AppError> {
    let pinned = lock(&state.library).pinned_thing_ids();
    state
        .cache
        .clear_ephemeral(&pinned)
        .map_err(map_catalog_err)
}

#[tauri::command(async)]
pub fn catalog_library_get(state: State<'_, CatalogState>) -> LibrarySnapshot {
    lock(&state.library).snapshot()
}

#[tauri::command(async)]
pub fn catalog_toggle_favorite(
    state: State<'_, CatalogState>,
    summary: CatalogSummary,
) -> Result<bool, AppError> {
    let thumb = state.cache.read_thumb(summary.id).map(|_| {
        state
            .cache
            .thumb_path(summary.id)
            .to_string_lossy()
            .into_owned()
    });
    lock(&state.library)
        .toggle_favorite(summary, thumb)
        .map_err(map_catalog_err)
}

#[tauri::command(async)]
pub fn catalog_toggle_queue(
    state: State<'_, CatalogState>,
    summary: CatalogSummary,
) -> Result<bool, AppError> {
    let thumb = state.cache.read_thumb(summary.id).map(|_| {
        state
            .cache
            .thumb_path(summary.id)
            .to_string_lossy()
            .into_owned()
    });
    lock(&state.library)
        .toggle_queue(summary, thumb)
        .map_err(map_catalog_err)
}

#[tauri::command(async)]
pub fn catalog_pin_file(
    state: State<'_, CatalogState>,
    summary: CatalogSummary,
    file_path: String,
) -> Result<(), AppError> {
    let thumb = state.cache.read_thumb(summary.id).map(|_| {
        state
            .cache
            .thumb_path(summary.id)
            .to_string_lossy()
            .into_owned()
    });
    lock(&state.library)
        .pin_file(summary, thumb, file_path)
        .map_err(map_catalog_err)
}

#[tauri::command(async)]
pub fn catalog_create_collection(
    state: State<'_, CatalogState>,
    name: String,
) -> Result<Collection, AppError> {
    lock(&state.library)
        .create_collection(&name)
        .map_err(map_catalog_err)
}

#[tauri::command(async)]
pub fn catalog_delete_collection(
    state: State<'_, CatalogState>,
    collection_id: String,
) -> Result<(), AppError> {
    lock(&state.library)
        .delete_collection(&collection_id)
        .map_err(map_catalog_err)
}

#[tauri::command(async)]
pub fn catalog_set_collection_item(
    state: State<'_, CatalogState>,
    collection_id: String,
    summary: CatalogSummary,
    included: bool,
) -> Result<(), AppError> {
    let thumb = state.cache.read_thumb(summary.id).map(|_| {
        state
            .cache
            .thumb_path(summary.id)
            .to_string_lossy()
            .into_owned()
    });
    lock(&state.library)
        .set_collection_item(&collection_id, summary, thumb, included)
        .map_err(map_catalog_err)
}

#[tauri::command(async)]
pub fn catalog_add_journal_entry(
    state: State<'_, CatalogState>,
    summary: CatalogSummary,
    entry: PrintJournalEntry,
) -> Result<PrintJournalEntry, AppError> {
    let thumb = state.cache.read_thumb(summary.id).map(|_| {
        state
            .cache
            .thumb_path(summary.id)
            .to_string_lossy()
            .into_owned()
    });
    lock(&state.library)
        .add_journal_entry(summary, thumb, entry)
        .map_err(map_catalog_err)
}

#[tauri::command(async)]
pub fn catalog_delete_journal_entry(
    state: State<'_, CatalogState>,
    entry_id: String,
) -> Result<(), AppError> {
    lock(&state.library)
        .delete_journal_entry(&entry_id)
        .map_err(map_catalog_err)
}

#[tauri::command(async)]
pub fn catalog_save_variant(
    state: State<'_, CatalogState>,
    summary: CatalogSummary,
    variant: LocalVariant,
) -> Result<LocalVariant, AppError> {
    let thumb = state.cache.read_thumb(summary.id).map(|_| {
        state
            .cache
            .thumb_path(summary.id)
            .to_string_lossy()
            .into_owned()
    });
    lock(&state.library)
        .save_variant(summary, thumb, variant)
        .map_err(map_catalog_err)
}

#[tauri::command(async)]
pub fn catalog_delete_variant(
    state: State<'_, CatalogState>,
    variant_id: String,
) -> Result<(), AppError> {
    lock(&state.library)
        .delete_variant(&variant_id)
        .map_err(map_catalog_err)
}

#[tauri::command(async)]
pub fn catalog_search_local(state: State<'_, CatalogState>, term: String) -> Vec<SavedThing> {
    lock(&state.library).search_local(&term)
}

#[tauri::command]
pub async fn inspect_catalog_file(
    path: String,
    nozzle_diameter: f32,
    overhang_angle_deg: f32,
) -> Result<PrintabilityReport, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        Workspace::inspect_file(Path::new(&path), nozzle_diameter, overhang_angle_deg)
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))?
}

#[tauri::command]
pub async fn get_preview_mesh(path: String) -> Result<Response, AppError> {
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        Workspace::preview_mesh_bytes(Path::new(&path))
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))??;
    Ok(Response::new(bytes))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EstimateArgs {
    pub path: String,
    pub machine: String,
    pub process: String,
    pub overrides: Overrides,
    pub filament: String,
    pub cost: CostInputs,
    pub scale: f32,
}

#[tauri::command]
pub async fn estimate_catalog_file(
    app: AppHandle,
    app_state: State<'_, AppState>,
    catalog_state: State<'_, CatalogState>,
    args: EstimateArgs,
) -> Result<CatalogEstimate, AppError> {
    let path_for_hash = args.path.clone();
    let file_hash = tauri::async_runtime::spawn_blocking(move || {
        sha256_file(Path::new(&path_for_hash)).map_err(map_catalog_err)
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))??;
    let profile_sig = serde_json::json!({
        "machine": args.machine,
        "process": args.process,
        "overrides": args.overrides,
        "filament": args.filament,
        "cost": args.cost,
        "scale": args.scale,
    })
    .to_string();
    let cache_key = hex_sha256(format!("{file_hash}:{profile_sig}").as_bytes());

    if let Some(hit) = lock(&catalog_state.estimate_cache).get(&cache_key).cloned() {
        return Ok(hit);
    }

    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or_default();
    let work_dir: PathBuf = app
        .path()
        .app_cache_dir()
        .map_err(|e| AppError::new("cacheDir", e))?
        .join("catalog")
        .join("estimates")
        .join(stamp.to_string());
    std::fs::create_dir_all(&work_dir).map_err(|e| AppError::new("cacheDir", e))?;

    let ws = std::sync::Arc::clone(&app_state.workspace);
    let estimate = tauri::async_runtime::spawn_blocking(move || {
        // The slice can take a while: only the profiles are read with the workspace locked.
        let setup = lock(&ws).estimate_setup(
            &args.machine,
            &args.process,
            &args.overrides,
            &args.filament,
        )?;
        Workspace::estimate_file(
            Path::new(&args.path),
            setup,
            &args.cost,
            args.scale,
            work_dir,
        )
    })
    .await
    .map_err(|e| AppError::new("sliceFailed", e))??;

    lock(&catalog_state.estimate_cache).insert(cache_key, estimate.clone());
    Ok(estimate)
}

/// Pictures kept on disk; the home screen shows at most twelve files.
const PICTURES_KEPT: usize = 40;

/// The picture of a model file, drawn only the first time: it stays in `dir`
/// until the file changes. Empty when the file has nothing to show.
fn kept_picture(dir: &Path, path: &Path) -> Vec<u8> {
    // One at a time: reading a dozen large models at once would freeze a small computer.
    static ONE: Mutex<()> = Mutex::new(());
    let Ok(meta) = std::fs::metadata(path) else {
        return Vec::new();
    };
    let changed = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos());
    let key = format!("1\n{}\n{changed}\n{}", path.display(), meta.len());
    let kept = dir.join(format!("{}.png", hex_sha256(key.as_bytes())));
    let _turn = lock(&ONE);
    if let Ok(bytes) = std::fs::read(&kept) {
        return bytes;
    }
    let bytes = file_picture(path).unwrap_or_default();
    if std::fs::create_dir_all(dir).is_ok() && std::fs::write(&kept, &bytes).is_ok() {
        drop_oldest(dir);
    }
    bytes
}

fn drop_oldest(dir: &Path) {
    let mut files: Vec<(SystemTime, PathBuf)> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|f| Some((f.metadata().ok()?.modified().ok()?, f.path())))
        .collect();
    files.sort();
    let extra = files.len().saturating_sub(PICTURES_KEPT);
    for (_, file) in &files[..extra] {
        let _ = std::fs::remove_file(file);
    }
}

#[tauri::command]
pub async fn get_recent_thumbnail(app: AppHandle, path: String) -> Response {
    let dir = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("brixell-cache"))
        .join("recent-pictures");
    let bytes = tauri::async_runtime::spawn_blocking(move || kept_picture(&dir, Path::new(&path)))
        .await
        .unwrap_or_default();
    Response::new(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_kind_of_file_gets_a_picture_that_follows_its_changes() {
        let dir = tempfile::tempdir().unwrap();
        let kept = dir.path().join("pictures");
        let part = dir.path().join("Peça.STL");
        let write = |size: f32| {
            let mesh = brixell_mesh::Primitive::Cube.mesh(size);
            let out = std::fs::File::create(&part).unwrap();
            brixell_mesh::write_stl(&mesh, out).unwrap();
        };
        write(10.0);
        let first = kept_picture(&kept, &part);
        assert!(first.starts_with(b"\x89PNG"));
        assert_eq!(kept_picture(&kept, &part), first);
        assert_eq!(std::fs::read_dir(&kept).unwrap().count(), 1);

        // Saved again with something else in it: the old picture doesn't stay.
        std::fs::write(&part, b"solid x\nendsolid x\n").unwrap();
        assert!(kept_picture(&kept, &part).is_empty());
        assert!(kept_picture(&kept, &dir.path().join("gone.stl")).is_empty());
    }

    #[test]
    fn token_status_matches_the_configured_token() {
        // The token comes from the environment or the build, never from the source code.
        let status = catalog_token_status();
        match read_token_secret() {
            Ok((tok, _)) => assert!(status.configured && !tok.is_empty()),
            Err(_) => assert!(!status.configured),
        }
    }
}
