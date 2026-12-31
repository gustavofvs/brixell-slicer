//! Tauri commands of the Plugins tab, and the few things the sandbox's host
//! asks for on behalf of a plugin. The window checks what a plugin may do
//! first; everything that leaves the computer is checked again here.

use crate::commands::{AppState, write_print};
use crate::plugin_hooks::{SharedAsks, lock};
use crate::secrets;
use crate::workspace::{AppError, Model, ModelInfo};
use brixell_core::print_file::PrintFile;
use brixell_plugins::endpoint::Endpoint;
use brixell_plugins::github::{self, Link};
use brixell_plugins::manifest::{JobFormat, Manifest, SettingKind};
use brixell_plugins::package::{self, Package};
use brixell_plugins::starter::{self, Starter};
use brixell_plugins::store::{Broken, Installed, Source, Store};
use brixell_plugins::{PluginError, ftps, http, job, mqtt};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State};

/// Serves the page plugins run in (see `sandbox`).
pub const SCHEME: &str = "brixell-plugin";
const MESSAGE_EVENT: &str = "brixell://plugin-mqtt";
const UPLOAD_EVENT: &str = "brixell://plugin-upload";

impl From<PluginError> for AppError {
    fn from(e: PluginError) -> Self {
        Self::new(e.code, e.detail)
    }
}

pub struct PluginState {
    pub store: Arc<Mutex<Store>>,
    pub asks: SharedAsks,
    /// The package the person is looking at before installing it.
    pending: Mutex<Option<(Package, Source)>>,
    /// Secrets already read, so the keychain is not asked every few seconds.
    secrets: Arc<Mutex<HashMap<String, Option<String>>>>,
    /// Open MQTT lines, by plugin and connection.
    lines: tokio::sync::Mutex<HashMap<(String, String), Arc<mqtt::Client>>>,
    /// Prints a plugin was told to send, by the name it was given.
    jobs: Mutex<HashMap<String, (String, PathBuf)>>,
}

impl PluginState {
    pub fn load(app: &AppHandle) -> Self {
        let dir = app
            .path()
            .app_data_dir()
            .unwrap_or_else(|_| std::env::temp_dir().join("brixell"));
        let bundled = app
            .path()
            .resolve("plugins", tauri::path::BaseDirectory::Resource)
            .unwrap_or_default();
        Self {
            store: Arc::new(Mutex::new(Store::open(
                dir.join("plugins"),
                &bundled,
                brixell_core::product::VERSION,
            ))),
            asks: SharedAsks::default(),
            pending: Mutex::new(None),
            secrets: Arc::default(),
            lines: tokio::sync::Mutex::default(),
            jobs: Mutex::default(),
        }
    }
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| AppError::new("pluginDisk", e))?
}

/// The name a plugin's secret is saved under.
fn secret_name(id: &str, key: &str) -> String {
    format!("plugin:{id}:{key}")
}

/// Reads a secret, from memory after the first time.
fn secret(
    cache: &Mutex<HashMap<String, Option<String>>>,
    id: &str,
    key: &str,
) -> Result<Option<String>, AppError> {
    let name = format!("{id}:{key}");
    if let Some(known) = lock(cache).get(&name) {
        return Ok(known.clone());
    }
    let found =
        secrets::get(&secret_name(id, key)).map_err(|e| AppError::new("pluginKeychain", e))?;
    lock(cache).insert(name, found.clone());
    Ok(found)
}

fn secret_keys(m: &Manifest) -> Vec<String> {
    m.settings
        .iter()
        .filter(|s| s.kind == SettingKind::Secret)
        .map(|s| s.key.clone())
        .collect()
}

#[derive(Serialize)]
pub struct Plugins {
    plugins: Vec<Installed>,
    broken: Vec<Broken>,
}

#[tauri::command(async)]
pub fn plugins_list(state: State<'_, PluginState>, reload: bool) -> Plugins {
    let mut store = lock(&state.store);
    if reload {
        store.reload();
    }
    let (plugins, broken) = store.list();
    Plugins { plugins, broken }
}

/// The reviewed plugins of the community. Installed ones found to do harm
/// are turned off here.
#[tauri::command]
pub async fn plugins_catalog(state: State<'_, PluginState>) -> Result<github::Catalog, AppError> {
    let catalog = github::catalog().await?;
    for (id, why) in &catalog.blocked {
        let running = lock(&state.store)
            .get(id)
            .is_ok_and(|p| p.enabled && !p.official);
        if running {
            // Its open lines to devices go with it.
            hang_up(&state, id).await;
            lock(&state.store).stop(id, why)?;
        }
    }
    Ok(catalog)
}

/// Where the person points to for a new plugin.
#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Place {
    File { path: PathBuf },
    Folder { path: PathBuf },
    Link { link: String },
}

/// A plugin about to be installed, for the person to read first.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    manifest: Manifest,
    source: Source,
    grants: BTreeSet<String>,
    /// What an installed version did not ask for.
    added: BTreeSet<String>,
    /// Version already installed.
    installed: Option<String>,
}

/// Writes a small working plugin in a new folder inside `parent`.
#[tauri::command]
pub async fn plugin_starter(parent: String, starter: Starter) -> Result<String, AppError> {
    blocking(move || {
        let folder = starter::create(std::path::Path::new(&parent), &starter)?;
        Ok(folder.to_string_lossy().into_owned())
    })
    .await
}

/// Copies an installed plugin into a new folder inside `parent`, under the
/// person's own name, as a start for theirs.
#[tauri::command]
pub async fn plugin_copy(
    state: State<'_, PluginState>,
    id: String,
    parent: String,
    name: String,
    manifest: String,
) -> Result<String, AppError> {
    let package = lock(&state.store).package(&id)?.clone();
    blocking(move || {
        let folder = starter::copy(&package, std::path::Path::new(&parent), &name, &manifest)?;
        Ok(folder.to_string_lossy().into_owned())
    })
    .await
}

#[tauri::command]
pub async fn plugin_inspect(state: State<'_, PluginState>, from: Place) -> Result<Offer, AppError> {
    // A link needs the network first; the rest is only disk.
    let (bytes, sub, source) = match from {
        Place::Folder { path } => (None, None, Source::Folder { path }),
        Place::File { path } => {
            let bytes = blocking(move || {
                let size = std::fs::metadata(&path)
                    .map_err(|e| AppError::new("pluginDisk", e))?
                    .len();
                if size > 3 * package::MAX_BYTES {
                    return Err(AppError::new("pluginPackage", "the file is too big"));
                }
                std::fs::read(path).map_err(|e| AppError::new("pluginDisk", e))
            })
            .await?;
            (Some(bytes), None, Source::File)
        }
        Place::Link { link } => {
            let link = Link::parse(&link)?;
            let commit = github::commit(&link).await?;
            let bytes = github::download(&link.repository, &commit).await?;
            let source = Source::Github {
                repository: link.repository,
                path: link.path.clone(),
                commit,
            };
            (Some(bytes), link.path, source)
        }
    };
    let store = Arc::clone(&state.store);
    let (offer, found) = blocking(move || {
        let store = lock(&store);
        let found = match (&source, bytes) {
            (Source::Folder { path }, _) => Package::load(path)?,
            (_, Some(bytes)) => package::unpack(bytes, sub.as_deref(), &store.staging()?)?,
            _ => return Err(AppError::new("pluginPackage", "nothing to read")),
        };
        store.check_new(&found.manifest)?;
        let grants = found.manifest.grants();
        let before = store.get(&found.manifest.id).ok();
        let offer = Offer {
            added: before.as_ref().map_or_else(BTreeSet::new, |b| {
                grants.difference(&b.grants).cloned().collect()
            }),
            installed: before.map(|b| b.manifest.version),
            manifest: found.manifest.clone(),
            source: source.clone(),
            grants,
        };
        Ok((offer, (found, source)))
    })
    .await?;
    *lock(&state.pending) = Some(found);
    Ok(offer)
}

/// Installs what `plugin_inspect` showed. `accepted` is what the person read.
#[tauri::command]
pub async fn plugin_install(
    state: State<'_, PluginState>,
    id: String,
    accepted: BTreeSet<String>,
) -> Result<Installed, AppError> {
    let (package, source) = lock(&state.pending)
        .take()
        .filter(|(p, _)| p.manifest.id == id && p.manifest.grants() == accepted)
        .ok_or_else(|| AppError::new("pluginMissing", &id))?;
    hang_up(&state, &id).await;
    let store = Arc::clone(&state.store);
    blocking(move || Ok(lock(&store).install(&package, source, accepted)?)).await
}

#[tauri::command]
pub async fn plugin_remove(state: State<'_, PluginState>, id: String) -> Result<(), AppError> {
    hang_up(&state, &id).await;
    let (store, cache) = (Arc::clone(&state.store), Arc::clone(&state.secrets));
    blocking(move || {
        let mut store = lock(&store);
        let keys = store
            .package(&id)
            .map(|p| secret_keys(&p.manifest))
            .unwrap_or_default();
        store.remove(&id)?;
        for key in keys {
            lock(&cache).remove(&format!("{id}:{key}"));
            let _ = secrets::delete(&secret_name(&id, &key));
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn plugin_set_enabled(
    state: State<'_, PluginState>,
    id: String,
    enabled: bool,
) -> Result<Installed, AppError> {
    if !enabled {
        hang_up(&state, &id).await;
    }
    Ok(lock(&state.store).set_enabled(&id, enabled)?)
}

/// The person read what the installed version asks for and accepted it.
#[tauri::command(async)]
pub fn plugin_accept(
    state: State<'_, PluginState>,
    id: String,
    accepted: BTreeSet<String>,
) -> Result<Installed, AppError> {
    Ok(lock(&state.store).accept(&id, accepted)?)
}

/// The window turned a plugin off because it kept failing.
#[tauri::command]
pub async fn plugin_stop(
    state: State<'_, PluginState>,
    id: String,
    why: String,
) -> Result<Installed, AppError> {
    hang_up(&state, &id).await;
    Ok(lock(&state.store).stop(&id, &why)?)
}

#[tauri::command(async)]
pub fn plugin_set_mode(
    state: State<'_, PluginState>,
    id: String,
    mode: String,
    on: bool,
) -> Result<Installed, AppError> {
    Ok(lock(&state.store).set_mode(&id, &mode, on)?)
}

#[tauri::command]
pub async fn plugin_set_settings(
    state: State<'_, PluginState>,
    id: String,
    values: Map<String, Value>,
) -> Result<Installed, AppError> {
    let saved = lock(&state.store).set_settings(&id, values)?;
    hang_up(&state, &id).await;
    Ok(saved)
}

/// Which secrets are saved, never what they are.
#[tauri::command]
pub async fn plugin_secrets(
    state: State<'_, PluginState>,
    id: String,
) -> Result<Vec<String>, AppError> {
    let keys = secret_keys(&lock(&state.store).package(&id)?.manifest);
    let cache = Arc::clone(&state.secrets);
    blocking(move || {
        let mut out = Vec::new();
        for key in keys {
            if secret(&cache, &id, &key)?.is_some() {
                out.push(key);
            }
        }
        Ok(out)
    })
    .await
}

/// Saves a secret in the keychain; an empty one forgets it.
#[tauri::command]
pub async fn plugin_set_secret(
    state: State<'_, PluginState>,
    id: String,
    key: String,
    value: String,
) -> Result<(), AppError> {
    {
        let store = lock(&state.store);
        let setting = store
            .package(&id)?
            .manifest
            .setting(&key)
            .filter(|s| s.kind == SettingKind::Secret)
            .ok_or_else(|| AppError::new("pluginSetting", &key))?;
        setting
            .check(&Value::String(value.clone()))
            .map_err(|e| AppError::new("pluginSetting", e))?;
    }
    hang_up(&state, &id).await;
    let cache = Arc::clone(&state.secrets);
    blocking(move || {
        let name = secret_name(&id, &key);
        if value.is_empty() {
            secrets::delete(&name)
        } else {
            secrets::set(&name, &value)
        }
        .map_err(|e| AppError::new("pluginKeychain", e))?;
        lock(&cache).insert(format!("{id}:{key}"), Some(value).filter(|v| !v.is_empty()));
        Ok(())
    })
    .await
}

/// The printer was reset or replaced: trust its new certificate next time.
#[tauri::command(async)]
pub fn plugin_forget_certificates(
    state: State<'_, PluginState>,
    id: String,
) -> Result<(), AppError> {
    Ok(lock(&state.store).forget_certificates(&id)?)
}

#[tauri::command(async)]
pub fn plugin_code(state: State<'_, PluginState>, id: String) -> Result<String, AppError> {
    Ok(lock(&state.store).active(&id)?.1.code()?)
}

/// A file of the package: the icon, the README, data for the plugin.
#[tauri::command(async)]
pub fn plugin_file(
    state: State<'_, PluginState>,
    id: String,
    path: String,
) -> Result<Response, AppError> {
    let package = lock(&state.store).package(&id)?.clone();
    Ok(Response::new(package.file(&path)?))
}

#[tauri::command(async)]
pub fn plugin_storage(
    state: State<'_, PluginState>,
    id: String,
) -> Result<Map<String, Value>, AppError> {
    Ok(lock(&state.store).storage(&id)?)
}

#[tauri::command(async)]
pub fn plugin_set_storage(
    state: State<'_, PluginState>,
    id: String,
    key: String,
    value: Value,
) -> Result<(), AppError> {
    Ok(lock(&state.store).set_storage(&id, &key, value)?)
}

/// The question of a slice, once (see `plugin_hooks`).
#[tauri::command(async)]
pub fn plugin_take(state: State<'_, PluginState>, call: u64) -> Result<Response, AppError> {
    let question = lock(&state.asks).take(call);
    question
        .map(Response::new)
        .ok_or_else(|| AppError::new("cancelled", "nobody is waiting"))
}

fn header(request: &Request<'_>, name: &str) -> Option<String> {
    let raw = request.headers().get(name)?.to_str().ok()?;
    percent(raw)
}

/// Undoes `encodeURIComponent`, so headers can carry any text.
fn percent(raw: &str) -> Option<String> {
    let mut out = Vec::with_capacity(raw.len());
    let mut bytes = raw.bytes();
    while let Some(b) = bytes.next() {
        if b == b'%' {
            let (h, l) = (bytes.next()?, bytes.next()?);
            let digit = |c: u8| char::from(c).to_digit(16);
            out.push(u8::try_from(digit(h)? * 16 + digit(l)?).ok()?);
        } else {
            out.push(b);
        }
    }
    String::from_utf8(out).ok()
}

fn raw_body<'a>(request: &'a Request<'_>) -> Result<&'a [u8], AppError> {
    match request.body() {
        InvokeBody::Raw(b) => Ok(b),
        InvokeBody::Json(_) => Err(AppError::new("pluginRequest", "expected bytes")),
    }
}

#[tauri::command(async)]
pub fn plugin_answer(state: State<'_, PluginState>, request: Request<'_>) -> Result<(), AppError> {
    let call = header(&request, "x-call")
        .and_then(|c| c.parse().ok())
        .ok_or_else(|| AppError::new("pluginRequest", "no call"))?;
    let answer = match header(&request, "x-error") {
        Some(e) => Err(e.chars().take(500).collect()),
        None => Ok(raw_body(&request)?.to_vec()),
    };
    lock(&state.asks).answer(call, answer);
    Ok(())
}

/// Adds a shape a plugin made: the layout of `get_mesh`, without the normals.
#[tauri::command(async)]
pub fn plugin_add_mesh(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<ModelInfo, AppError> {
    let name = header(&request, "x-name").unwrap_or_default();
    let mesh = read_mesh(raw_body(&request)?).map_err(|e| AppError::new("pluginMesh", e))?;
    let (mesh, report) = brixell_mesh::heal(mesh);
    let name: String = name.chars().filter(|c| !c.is_control()).take(80).collect();
    let name = if name.trim().is_empty() {
        "Plugin".to_owned()
    } else {
        name
    };
    let model = Model::new(name, PathBuf::new(), mesh, report);
    Ok(lock(&state.workspace).insert(model))
}

const MAX_TRIANGLES: usize = 10_000_000;

/// Points that are equal become one, so loose triangles close into a solid.
fn read_mesh(bytes: &[u8]) -> Result<brixell_mesh::Mesh, String> {
    let word = |i: usize| -> Option<[u8; 4]> { bytes.get(i * 4..i * 4 + 4)?.try_into().ok() };
    let count = |i: usize| word(i).map(|w| u32::from_le_bytes(w) as usize);
    let (vertices, triangles) = (
        count(0).ok_or("it is empty")?,
        count(1).ok_or("it is empty")?,
    );
    if triangles == 0 || triangles > MAX_TRIANGLES || vertices > 3 * MAX_TRIANGLES {
        return Err("it needs from 1 to 10 million triangles".into());
    }
    if bytes.len() != (2 + 3 * (vertices + triangles)) * 4 {
        return Err("the size does not match".into());
    }
    let mut mesh = brixell_mesh::Mesh::default();
    let mut seen: HashMap<[u32; 3], u32> = HashMap::with_capacity(vertices / 2);
    let mut at = Vec::with_capacity(vertices);
    for v in 0..vertices {
        let mut p = [0f32; 3];
        for (axis, c) in p.iter_mut().enumerate() {
            *c = f32::from_le_bytes(word(2 + v * 3 + axis).ok_or("cut short")?);
            if !c.is_finite() || c.abs() > 10_000.0 {
                return Err("a point is out of reach".into());
            }
        }
        // `+ 0.0` makes minus zero the same point as zero.
        let key = p.map(|c| (c + 0.0).to_bits());
        let next = u32::try_from(mesh.vertices.len()).map_err(|e| e.to_string())?;
        at.push(*seen.entry(key).or_insert_with(|| {
            mesh.vertices
                .push(brixell_mesh::Vec3::new(p[0], p[1], p[2]));
            next
        }));
    }
    for t in 0..triangles {
        let mut tri = [0u32; 3];
        for (k, c) in tri.iter_mut().enumerate() {
            let i = count(2 + (vertices + t) * 3 + k).ok_or("cut short")?;
            *c = *at
                .get(i)
                .ok_or("a triangle uses a point that is not there")?;
        }
        if tri[0] != tri[1] && tri[1] != tri[2] && tri[0] != tri[2] {
            mesh.triangles.push(tri);
        }
    }
    if mesh.triangles.is_empty() {
        return Err("every triangle is flat".into());
    }
    Ok(mesh)
}

/// The G-code of a slice, for a plugin that may read it.
#[tauri::command]
pub async fn plugin_gcode(
    app: State<'_, AppState>,
    state: State<'_, PluginState>,
    id: String,
    gcode: String,
) -> Result<Response, AppError> {
    lock(&state.store).allowed(&id, "gcode")?;
    let path = lock(&app.workspace).gcode(Some(&gcode))?;
    plugin_read_file(path).await
}

/// A file the person picked in a dialog or dropped on the window.
#[tauri::command]
pub async fn plugin_read_file(path: PathBuf) -> Result<Response, AppError> {
    blocking(move || {
        let failed = |e: std::io::Error| AppError::new("readFailed", e);
        if std::fs::metadata(&path).map_err(failed)?.len() > 512 * 1024 * 1024 {
            return Err(AppError::new("readFailed", "bigger than 512 MB"));
        }
        Ok(Response::new(std::fs::read(path).map_err(failed)?))
    })
    .await
}

/// Writes where the person chose in a dialog.
#[tauri::command(async)]
pub fn plugin_write_file(request: Request<'_>) -> Result<(), AppError> {
    let path = header(&request, "x-path")
        .ok_or_else(|| AppError::new("saveFailed", "no place to save"))?;
    std::fs::write(path, raw_body(&request)?).map_err(|e| AppError::new("saveFailed", e))
}

/// A connection ready to use, and the certificate known for it.
async fn endpoint(
    state: &PluginState,
    id: &str,
    connection: &str,
) -> Result<(Endpoint, Option<String>), AppError> {
    let (manifest, values) = {
        let store = lock(&state.store);
        let (installed, _) = store.active(id)?;
        (installed.manifest, installed.settings)
    };
    let (cache, owner) = (Arc::clone(&state.secrets), id.to_owned());
    let connection = connection.to_owned();
    let to = blocking(move || {
        let mut problem = None;
        let mut known = HashMap::new();
        for key in secret_keys(&manifest) {
            match secret(&cache, &owner, &key) {
                Ok(v) => {
                    known.insert(key, v);
                }
                Err(e) => problem = Some(e),
            }
        }
        let read = |key: &str| known.get(key).cloned().flatten();
        Endpoint::resolve(&manifest, &connection, &values, &read)
            // A closed keychain looks like a missing secret: say the real one.
            .map_err(|e| problem.unwrap_or_else(|| e.into()))
    })
    .await?;
    let pin = lock(&state.store).certificate(id, &to.address());
    Ok((to, pin))
}

fn remember(state: &PluginState, id: &str, to: &Endpoint, seen: Option<String>) {
    let mut store = lock(&state.store);
    if let Some(seen) = seen
        && store.certificate(id, &to.address()).as_ref() != Some(&seen)
    {
        let _ = store.remember_certificate(id, &to.address(), seen);
    }
}

fn job_file(state: &PluginState, id: &str, job: Option<&str>) -> Result<Option<PathBuf>, AppError> {
    let Some(job) = job else { return Ok(None) };
    lock(&state.jobs)
        .get(job)
        .filter(|(owner, _)| owner == id)
        .map(|(_, path)| Some(path.clone()))
        .ok_or_else(|| AppError::new("pluginDenied", "that print was not sent to it"))
}

#[tauri::command]
pub async fn plugin_http(
    state: State<'_, PluginState>,
    id: String,
    connection: String,
    request: http::Request,
    job: Option<String>,
) -> Result<http::Answer, AppError> {
    let file = job_file(&state, &id, job.as_deref())?;
    let (to, pin) = endpoint(&state, &id, &connection).await?;
    let (answer, seen) = http::send(&to, request, file, pin).await?;
    remember(&state, &id, &to, seen);
    Ok(answer)
}

#[derive(Clone, Serialize)]
struct MqttEvent<'a> {
    plugin: &'a str,
    connection: &'a str,
    /// Missing when the line went down.
    topic: Option<&'a str>,
    payload: Option<&'a str>,
}

#[tauri::command]
pub async fn plugin_mqtt_open(
    app: AppHandle,
    state: State<'_, PluginState>,
    id: String,
    connection: String,
) -> Result<(), AppError> {
    let place = (id.clone(), connection.clone());
    // Held while connecting: asking twice opens one line.
    let mut lines = state.lines.lock().await;
    lines.remove(&place);
    let (to, pin) = endpoint(&state, &id, &connection).await?;
    let (tx, mut rx) = tokio::sync::mpsc::channel::<mqtt::Message>(64);
    let (client, seen) = mqtt::connect(&to, pin, tx).await?;
    remember(&state, &id, &to, seen);
    lines.insert(place, Arc::new(client));
    drop(lines);
    tauri::async_runtime::spawn(async move {
        let send = |topic: Option<&str>, payload: Option<&str>| {
            let _ = app.emit(
                MESSAGE_EVENT,
                MqttEvent {
                    plugin: &id,
                    connection: &connection,
                    topic,
                    payload,
                },
            );
        };
        while let Some(m) = rx.recv().await {
            send(Some(&m.topic), Some(&String::from_utf8_lossy(&m.payload)));
        }
        send(None, None);
    });
    Ok(())
}

#[tauri::command]
pub async fn plugin_mqtt_publish(
    state: State<'_, PluginState>,
    id: String,
    connection: String,
    topic: String,
    payload: String,
) -> Result<(), AppError> {
    lock(&state.store).active(&id)?;
    let line = state
        .lines
        .lock()
        .await
        .get(&(id, connection))
        .cloned()
        .ok_or_else(|| AppError::new("pluginOffline", "not connected"))?;
    line.publish(mqtt::Message {
        topic,
        payload: payload.into_bytes(),
    })
    .await?;
    Ok(())
}

/// Closes every line of a plugin.
#[tauri::command]
pub async fn plugin_hang_up(state: State<'_, PluginState>, id: String) -> Result<(), AppError> {
    hang_up(&state, &id).await;
    Ok(())
}

async fn hang_up(state: &PluginState, id: &str) {
    state.lines.lock().await.retain(|(p, _), _| p != id);
}

#[derive(Clone, Serialize)]
struct UploadEvent<'a> {
    plugin: &'a str,
    progress: f64,
}

#[tauri::command]
pub async fn plugin_upload(
    app: AppHandle,
    state: State<'_, PluginState>,
    id: String,
    connection: String,
    path: String,
    job: String,
) -> Result<(), AppError> {
    let file = job_file(&state, &id, Some(&job))?
        .ok_or_else(|| AppError::new("pluginDenied", "nothing to send"))?;
    let (to, pin) = endpoint(&state, &id, &connection).await?;
    let said = std::sync::atomic::AtomicU32::new(0);
    let progress = |p: f64| {
        let percent = (p * 100.0) as u32;
        if said.swap(percent, std::sync::atomic::Ordering::Relaxed) != percent {
            let event = UploadEvent {
                plugin: &id,
                progress: p,
            };
            let _ = app.emit(UPLOAD_EVENT, event);
        }
    };
    let seen = ftps::upload(&to, &file, &path, pin, progress).await?;
    remember(&state, &id, &to, seen);
    Ok(())
}

/// A sliced plate as the plugin's printer takes it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    /// Stands for the file; only this plugin can send it.
    id: String,
    file_name: String,
    size_bytes: u64,
    md5: String,
}

#[tauri::command]
pub async fn plugin_prepare_job(
    app: State<'_, AppState>,
    state: State<'_, PluginState>,
    id: String,
    gcode: String,
    name: String,
    pauses: Vec<f64>,
    machine: String,
) -> Result<Job, AppError> {
    let format = lock(&state.store)
        .active(&id)?
        .0
        .manifest
        .contributes
        .printer
        .map(|p| p.job_format)
        .ok_or_else(|| AppError::new("pluginDenied", "it is not a printer"))?;
    let (source, file, pause) = {
        let ws = lock(&app.workspace);
        let source = ws.gcode(Some(&gcode))?;
        let file = ws.print_files.get(&source).cloned();
        (source, file, ws.pause_gcode(&machine))
    };
    let file = match format {
        JobFormat::Gcode => None,
        // Only the printers that take this package have what goes in it.
        JobFormat::Gcode3mf => Some(file.ok_or_else(|| AppError::new("notBambu", &machine))?),
    };
    let (job, path) =
        blocking(move || prepare(&source, &name, &pauses, &pause, file.as_ref())).await?;
    let mut jobs = lock(&state.jobs);
    // One print at a time per plugin; an older file is no longer needed.
    jobs.retain(|_, (owner, _)| *owner != id);
    jobs.insert(job.id.clone(), (id, path));
    Ok(job)
}

fn prepare(
    source: &Path,
    name: &str,
    pauses: &[f64],
    pause: &str,
    file: Option<&PrintFile>,
) -> Result<(Job, PathBuf), AppError> {
    let failed = |e: std::io::Error| AppError::new("pluginUpload", e);
    let extension = if file.is_some() { "gcode.3mf" } else { "gcode" };
    let path = source.with_file_name(format!("plugin.{extension}"));
    write_print(source, &path, file, pauses, pause).map_err(failed)?;
    let job = Job {
        id: uuid::Uuid::new_v4().to_string(),
        file_name: job::file_name(name, extension),
        size_bytes: std::fs::metadata(&path).map_err(failed)?.len(),
        md5: job::md5(&path)?,
    };
    Ok((job, path))
}

/// The page plugins run in. It holds only our own few lines, which start a
/// worker with the plugin's code; its rules let nothing out.
pub fn sandbox(
    _: tauri::UriSchemeContext<'_, tauri::Wry>,
    request: tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    let (status, body) = match request.uri().path() {
        "/" | "" => (200, include_str!("../../src/features/plugins/sandbox.html")),
        _ => (404, ""),
    };
    tauri::http::Response::builder()
        .status(status)
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Content-Security-Policy", SANDBOX_CSP)
        .header("Cache-Control", "no-store")
        .body(body.as_bytes().to_vec())
        .unwrap_or_default()
}

/// Nothing loads and nothing connects: only the page's own script, and
/// workers made from memory.
const SANDBOX_CSP: &str = "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; \
     worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts";

#[cfg(test)]
mod tests {
    use super::*;

    fn pack(points: &[[f32; 3]], triangles: &[[u32; 3]]) -> Vec<u8> {
        let mut out = Vec::new();
        for n in [points.len(), triangles.len()] {
            out.extend(u32::try_from(n).unwrap().to_le_bytes());
        }
        out.extend(points.iter().flatten().flat_map(|c| c.to_le_bytes()));
        out.extend(triangles.iter().flatten().flat_map(|c| c.to_le_bytes()));
        out
    }

    #[test]
    fn loose_triangles_become_one_solid() {
        let [a, b, c, d] = [[0.0; 3], [9.0, 0.0, 0.0], [0.0, 9.0, 0.0], [-0.0, 0.0, 9.0]];
        let faces = [[a, c, b], [a, b, d], [b, c, d], [c, a, d]];
        let points: Vec<[f32; 3]> = faces.into_iter().flatten().collect();
        let tris: Vec<[u32; 3]> = (0..4).map(|i| [i * 3, i * 3 + 1, i * 3 + 2]).collect();
        let mesh = read_mesh(&pack(&points, &tris)).unwrap();
        assert_eq!((mesh.vertices.len(), mesh.triangles.len()), (4, 4));
    }

    #[test]
    fn a_bad_shape_says_what_is_wrong() {
        let good = pack(&[[0.0; 3], [1.0; 3], [2.0, 0.0, 0.0]], &[[0, 1, 2]]);
        assert!(read_mesh(&good).is_ok());
        assert!(read_mesh(&good[..good.len() - 1]).is_err());
        assert!(read_mesh(&[]).is_err());
        assert!(read_mesh(&pack(&[[0.0; 3]], &[[0, 1, 2]])).is_err());
        assert!(read_mesh(&pack(&[[f32::NAN; 3]], &[[0, 0, 0]])).is_err());
        let lie = [u32::MAX.to_le_bytes(), 1u32.to_le_bytes()].concat();
        assert!(read_mesh(&lie).is_err());
    }

    #[test]
    fn headers_carry_any_text() {
        assert_eq!(percent("Pe%C3%A7a%201").as_deref(), Some("Peça 1"));
        assert_eq!(percent("%zz"), None);
        assert_eq!(percent("%C3"), None);
    }

    #[test]
    fn a_print_gets_its_pauses_in_a_copy() {
        let dir = tempfile::tempdir().unwrap();
        let g = dir.path().join("plate_1.gcode");
        std::fs::write(
            &g,
            "G28\n;LAYER_CHANGE\n;Z:0.2\nG1 X1\n;LAYER_CHANGE\n;Z:0.4\nG1 X2\n",
        )
        .unwrap();
        let (job, path) = prepare(&g, "Peça", &[0.4], "M600", None).unwrap();
        assert_eq!(job.file_name, "Pe_a.gcode");
        assert!(std::fs::read_to_string(path).unwrap().contains("M600"));
        assert!(!std::fs::read_to_string(&g).unwrap().contains("M600"));
    }
}
