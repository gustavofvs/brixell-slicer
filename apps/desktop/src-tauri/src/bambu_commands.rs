//! Tauri commands for Bambu Lab printers of the person's own network.
//!
//! The person links a printer once with the access code on its screen. The
//! code goes to the system's keychain and never comes back to the window; the
//! rest (name, address, certificates) goes to a small file. Linked printers
//! have negative numbers, so they never mix with the ones of the Anycubic
//! Cloud, whose screens they share.

use crate::bed_commands::{BedApproval, BedState};
use crate::commands::{AppState, write_print};
use crate::secrets;
use crate::workspace::AppError;
use brixell_bambu::camera::{self, Frame};
use brixell_bambu::discover::{Found, discover};
use brixell_bambu::send::{Print, remote_name};
use brixell_bambu::view::{
    AiSettings, Control, Detail, FanChannel, FeedAction, Job, JobControl, MoveAxis, MoveDirection,
    PrintOptions, Printer, SlotMapping,
};
use brixell_bambu::{Access, BambuError, Link, Pins, Ports, identify, models, orders};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::{Channel, Response};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::{mpsc, oneshot};

pub const UPLOAD_EVENT: &str = "bambu-upload";
/// How long the first screen waits for a printer to speak.
const FIRST: Duration = Duration::from_secs(4);
/// How long linking waits: the person is looking at it.
const LINKING: Duration = Duration::from_secs(16);
/// How often a printer that went away is looked for at another address.
const SEEK_EVERY: Duration = Duration::from_secs(120);

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn told(e: BambuError) -> AppError {
    // The screen has its own words; only what the printer itself said goes along.
    let detail = match &e {
        BambuError::Refused(m) => m.clone(),
        other => other.to_string(),
    };
    AppError::new(e.code(), detail)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    id: i64,
    name: String,
    model: String,
    host: String,
    serial: String,
    #[serde(default)]
    pins: Pins,
}

fn secret_name(serial: &str) -> String {
    format!("bambu-{serial}")
}

pub struct BambuState {
    file: PathBuf,
    ports: Ports,
    saved: Mutex<Vec<Saved>>,
    links: Mutex<HashMap<i64, Arc<Link>>>,
    /// Only one link of a printer at a time: some take few connections.
    opening: tokio::sync::Mutex<()>,
    sought: Mutex<HashMap<i64, Instant>>,
    /// Cameras being watched, by the name the window gave them.
    watching: Mutex<HashMap<String, oneshot::Sender<()>>>,
}

impl BambuState {
    pub fn load(app: &AppHandle) -> Self {
        let dir = app
            .path()
            .app_data_dir()
            .unwrap_or_else(|_| std::env::temp_dir().join("brixell-data"));
        Self::at(dir.join("bambu-printers.json"))
    }

    fn at(file: PathBuf) -> Self {
        let saved: Vec<Saved> = std::fs::read(&file)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Self {
            file,
            ports: Ports::default(),
            // A model of a newer version of the app would have no table here.
            saved: Mutex::new(
                saved
                    .into_iter()
                    .filter(|s| models::find(&s.model).is_some())
                    .collect(),
            ),
            links: Mutex::default(),
            opening: tokio::sync::Mutex::default(),
            sought: Mutex::default(),
            watching: Mutex::default(),
        }
    }

    fn write(&self, all: &[Saved]) -> Result<(), AppError> {
        let failed = |e: std::io::Error| AppError::new("bambuSave", e);
        if let Some(dir) = self.file.parent() {
            std::fs::create_dir_all(dir).map_err(failed)?;
        }
        let bytes = serde_json::to_vec_pretty(all).map_err(|e| AppError::new("bambuSave", e))?;
        let part = self.file.with_extension("part");
        std::fs::write(&part, bytes).map_err(failed)?;
        std::fs::rename(&part, &self.file).map_err(failed)
    }

    /// Changes the list and keeps it.
    fn change<T>(&self, f: impl FnOnce(&mut Vec<Saved>) -> T) -> Result<T, AppError> {
        let mut all = lock(&self.saved);
        let mut next = all.clone();
        let out = f(&mut next);
        self.write(&next)?;
        *all = next;
        Ok(out)
    }

    fn saved(&self, id: i64) -> Result<Saved, AppError> {
        lock(&self.saved)
            .iter()
            .find(|s| s.id == id)
            .cloned()
            .ok_or_else(|| AppError::new("bambuUnknown", id))
    }

    /// The link of a printer, opened the first time it is needed.
    async fn link(&self, id: i64) -> Result<Arc<Link>, AppError> {
        if let Some(l) = lock(&self.links).get(&id) {
            return Ok(Arc::clone(l));
        }
        let _one = self.opening.lock().await;
        if let Some(l) = lock(&self.links).get(&id) {
            return Ok(Arc::clone(l));
        }
        let s = self.saved(id)?;
        let name = secret_name(&s.serial);
        // On a Mac this runs a program; not on the thread everybody shares.
        let code = tauri::async_runtime::spawn_blocking(move || secrets::get(&name))
            .await
            .map_err(|e| AppError::new("cloudKeychain", e))?
            .map_err(|e| AppError::new("cloudKeychain", e))?
            .ok_or_else(|| told(BambuError::Code))?;
        let model = models::find(&s.model).ok_or_else(|| AppError::new("bambuUnknown", id))?;
        let link = Arc::new(Link::open(Access {
            host: s.host,
            serial: s.serial,
            code,
            model,
            ports: self.ports,
            pins: s.pins,
        }));
        lock(&self.links).insert(id, Arc::clone(&link));
        Ok(link)
    }

    /// A link that had the time to say something.
    async fn awake(&self, id: i64) -> Result<Arc<Link>, AppError> {
        let link = self.link(id).await?;
        let _ = link.ready(FIRST).await;
        self.keep_pins(id, &link);
        Ok(link)
    }

    fn keep_pins(&self, id: i64, link: &Link) {
        let pins = link.pins();
        let new = lock(&self.saved)
            .iter()
            .any(|s| s.id == id && s.pins != pins);
        if new {
            // Losing this only means trusting the certificate again.
            let _ = self.change(|all| {
                if let Some(s) = all.iter_mut().find(|s| s.id == id) {
                    s.pins = pins;
                }
            });
        }
    }

    /// Marks the last print of a printer that is on and free.
    pub(crate) async fn idle(&self, id: i64) -> Result<Option<i64>, AppError> {
        self.awake(id).await?.idle().map(Some).map_err(told)
    }

    /// Whether it is time to look for a printer that went away.
    fn may_seek(&self, id: i64) -> bool {
        let mut sought = lock(&self.sought);
        let now = Instant::now();
        if sought
            .get(&id)
            .is_some_and(|t| now.saturating_duration_since(*t) < SEEK_EVERY)
        {
            return false;
        }
        sought.insert(id, now);
        true
    }

    /// The router gave it another address: goes after it.
    async fn seek(&self, id: i64) {
        let Ok(s) = self.saved(id) else { return };
        let found = discover(Duration::from_secs(8)).await.unwrap_or_default();
        let Some(f) = found
            .into_iter()
            .find(|f| f.serial == s.serial && f.host != s.host)
        else {
            return;
        };
        let moved = self.change(|all| {
            if let Some(s) = all.iter_mut().find(|s| s.id == id) {
                s.host = f.host;
            }
        });
        if moved.is_ok() {
            lock(&self.links).remove(&id);
        }
    }

    fn summary(&self, s: &Saved) -> Printer {
        lock(&self.links).get(&s.id).map_or_else(
            || Printer {
                id: s.id,
                name: s.name.clone(),
                model: models::find(&s.model).map_or(String::new(), |m| m.name.to_owned()),
                online: false,
                busy: false,
            },
            |l| l.summary(s.id, &s.name),
        )
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelChoice {
    code: &'static str,
    name: &'static str,
}

#[tauri::command]
pub fn bambu_models() -> Vec<ModelChoice> {
    models::MODELS
        .iter()
        .map(|m| ModelChoice {
            code: m.code,
            name: m.name,
        })
        .collect()
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Nearby {
    #[serde(flatten)]
    found: Found,
    /// Already linked.
    linked: bool,
}

/// Printers that say hello in this network. Takes a few seconds.
#[tauri::command]
pub async fn bambu_discover(state: State<'_, BambuState>) -> Result<Vec<Nearby>, AppError> {
    let found = discover(Duration::from_secs(7))
        .await
        .map_err(|e| AppError::new("bambuDiscover", e))?;
    let all = lock(&state.saved);
    Ok(found
        .into_iter()
        .map(|found| Nearby {
            linked: all.iter().any(|s| s.serial == found.serial),
            found,
        })
        .collect())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddArgs {
    host: String,
    code: String,
    /// Both come from the search; typed by hand they may be missing.
    serial: Option<String>,
    model: Option<String>,
    name: Option<String>,
}

/// An address and nothing else: no port, no path.
fn clean_host(text: &str) -> Option<String> {
    let host = text.trim();
    let good = !host.is_empty()
        && host.len() < 254
        && (host.parse::<std::net::IpAddr>().is_ok()
            || host
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-')));
    good.then(|| host.to_owned())
}

/// Links a printer: finds out who it is, tries the code and keeps both. A
/// printer that was already there keeps its place, with the new way in.
#[tauri::command]
pub async fn bambu_add(state: State<'_, BambuState>, args: AddArgs) -> Result<Printer, AppError> {
    let host = clean_host(&args.host).ok_or_else(|| AppError::new("bambuHost", &args.host))?;
    let code = args.code.trim().to_owned();
    if code.is_empty() || code.len() > 32 || !code.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(told(BambuError::Code));
    }
    let given = args
        .serial
        .map(|s| s.trim().to_uppercase())
        .filter(|s| !s.is_empty());
    let (shown, _) = identify(&host, state.ports.mqtt).await.map_err(told)?;
    // The certificate knows better than whoever typed.
    let serial = shown
        .or(given)
        .filter(|s| brixell_bambu::is_serial(s))
        .ok_or_else(|| AppError::new("bambuNeedsSerial", &host))?;
    let model = args
        .model
        .as_deref()
        .and_then(models::find)
        .or_else(|| models::of_serial(&serial))
        .ok_or_else(|| AppError::new("bambuNeedsModel", &serial))?;
    let link = Link::open(Access {
        host: host.clone(),
        serial: serial.clone(),
        code: code.clone(),
        model,
        ports: state.ports,
        pins: Pins::default(),
    });
    link.ready(LINKING).await.map_err(told)?;
    let secret = secret_name(&serial);
    tauri::async_runtime::spawn_blocking(move || secrets::set(&secret, &code))
        .await
        .map_err(|e| AppError::new("cloudKeychain", e))?
        .map_err(|e| AppError::new("cloudKeychain", e))?;
    let name = args
        .name
        .map(|n| clean_name(&n))
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| model.name.trim_start_matches("Bambu Lab ").to_owned());
    let pins = link.pins();
    let saved = state.change(|all| {
        if let Some(old) = all.iter_mut().find(|s| s.serial == serial) {
            old.host = host;
            old.model = model.code.into();
            old.pins = pins;
            return old.clone();
        }
        let new = Saved {
            id: all.iter().map(|s| s.id).min().unwrap_or(0).min(0) - 1,
            name,
            model: model.code.into(),
            host,
            serial,
            pins,
        };
        all.push(new.clone());
        new
    })?;
    lock(&state.links).insert(saved.id, Arc::new(link));
    Ok(state.summary(&saved))
}

fn clean_name(name: &str) -> String {
    name.chars()
        .filter(|c| !c.is_control())
        .take(60)
        .collect::<String>()
        .trim()
        .to_owned()
}

/// Unlinks a printer and forgets its code.
#[tauri::command]
pub async fn bambu_remove(state: State<'_, BambuState>, printer_id: i64) -> Result<(), AppError> {
    let s = state.saved(printer_id)?;
    lock(&state.links).remove(&printer_id);
    state.change(|all| all.retain(|s| s.id != printer_id))?;
    tauri::async_runtime::spawn_blocking(move || secrets::delete(&secret_name(&s.serial)))
        .await
        .map_err(|e| AppError::new("cloudKeychain", e))?
        .map_err(|e| AppError::new("cloudKeychain", e))
}

/// Linked printers, as they are right now.
#[tauri::command]
pub async fn bambu_printers(state: State<'_, BambuState>) -> Result<Vec<Printer>, AppError> {
    let all = lock(&state.saved).clone();
    let mut waits = Vec::new();
    for s in &all {
        // One without its code still shows, as offline.
        if let Ok(l) = state.link(s.id).await {
            waits.push(tokio::spawn(async move {
                let _ = l.ready(FIRST).await;
            }));
        }
    }
    for w in waits {
        let _ = w.await;
    }
    Ok(all.iter().map(|s| state.summary(s)).collect())
}

#[tauri::command]
pub async fn bambu_printer_detail(
    app: AppHandle,
    state: State<'_, BambuState>,
    printer_id: i64,
) -> Result<Detail, AppError> {
    let link = state.awake(printer_id).await?;
    let name = state.saved(printer_id)?.name;
    if !link.online() && state.may_seek(printer_id) {
        tauri::async_runtime::spawn(async move {
            app.state::<BambuState>().seek(printer_id).await;
        });
    }
    Ok(link.detail(printer_id, &name))
}

#[tauri::command]
pub async fn bambu_job(
    state: State<'_, BambuState>,
    printer_id: i64,
) -> Result<Option<Job>, AppError> {
    Ok(state.awake(printer_id).await?.job(printer_id))
}

#[tauri::command]
pub async fn bambu_control(
    state: State<'_, BambuState>,
    printer_id: i64,
    control: JobControl,
) -> Result<(), AppError> {
    let link = state.awake(printer_id).await?;
    link.order(orders::control(control)).await.map_err(told)
}

/// Leaves parts out for the rest of the print, which goes on with the others.
#[tauri::command]
pub async fn bambu_skip_parts(
    app: AppHandle,
    state: State<'_, BambuState>,
    printer_id: i64,
    parts: Vec<u32>,
) -> Result<(), AppError> {
    let link = state.awake(printer_id).await?;
    let skipped = link.job(printer_id).map(|j| j.skipped).unwrap_or_default();
    let kept = crate::commands::kept_parts(&app, printer_id).await?;
    let ids: Vec<u32> = crate::commands::to_skip(kept, &skipped, &parts)?
        .iter()
        .map(|p| p.id)
        .collect();
    link.order(orders::skip(&ids)).await.map_err(told)
}

/// Heats what was given; `extruder` picks the nozzle on a printer with two.
#[tauri::command]
pub async fn bambu_set_temperature(
    state: State<'_, BambuState>,
    printer_id: i64,
    nozzle: Option<i32>,
    bed: Option<i32>,
    chamber: Option<i32>,
    extruder: Option<u8>,
) -> Result<(), AppError> {
    let link = state.awake(printer_id).await?;
    let model = link.access().model;
    let mut all = Vec::new();
    if let Some(n) = nozzle {
        match extruder {
            // Everything off means both of them.
            None if n == 0 && model.dual => {
                all.push(orders::nozzle(model, 0, 0));
                all.push(orders::nozzle(model, 1, 0));
            }
            _ => all.push(orders::nozzle(
                model,
                extruder.unwrap_or_else(|| link.active_nozzle()),
                n,
            )),
        }
    }
    all.extend(bed.map(|b| Ok(orders::bed(model, b))));
    all.extend(chamber.map(|c| orders::chamber(model, c)));
    for o in all {
        link.order(o.map_err(told)?).await.map_err(told)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn bambu_set_fan(
    state: State<'_, BambuState>,
    printer_id: i64,
    speed_pct: u8,
    channel: FanChannel,
) -> Result<(), AppError> {
    let link = state.awake(printer_id).await?;
    let order = orders::fan(link.access().model, channel, speed_pct).map_err(told)?;
    link.order(order).await.map_err(told)
}

#[tauri::command]
pub async fn bambu_set_speed_mode(
    state: State<'_, BambuState>,
    printer_id: i64,
    mode: i32,
) -> Result<(), AppError> {
    let link = state.awake(printer_id).await?;
    link.order(orders::speed(mode).map_err(told)?)
        .await
        .map_err(told)
}

#[tauri::command]
pub async fn bambu_move_axis(
    state: State<'_, BambuState>,
    printer_id: i64,
    axis: MoveAxis,
    direction: MoveDirection,
    distance_mm: u32,
) -> Result<(), AppError> {
    let link = state.awake(printer_id).await?;
    link.idle().map_err(told)?;
    link.order(orders::step(axis, direction, distance_mm).map_err(told)?)
        .await
        .map_err(told)
}

#[tauri::command]
pub async fn bambu_disengage_motors(
    state: State<'_, BambuState>,
    printer_id: i64,
) -> Result<(), AppError> {
    let link = state.awake(printer_id).await?;
    link.idle().map_err(told)?;
    link.order(orders::motors_off()).await.map_err(told)
}

#[tauri::command]
pub async fn bambu_set_light(
    state: State<'_, BambuState>,
    printer_id: i64,
    on: bool,
) -> Result<(), AppError> {
    let link = state.awake(printer_id).await?;
    link.light(on).await.map_err(told)
}

/// A slot by its box and its place in it.
fn tray(link: &Link, box_id: i64, slot_index: i32) -> Result<orders::Tray, AppError> {
    link.trays()
        .into_iter()
        .map(|(t, _, _)| t)
        .find(|t| t.ams == box_id && t.slot == i64::from(slot_index))
        .ok_or_else(|| told(BambuError::Slot))
}

/// Loads a slot into its nozzle, or takes out what is loaded.
#[tauri::command]
pub async fn bambu_feed_filament(
    state: State<'_, BambuState>,
    printer_id: i64,
    box_id: i64,
    slot_index: i32,
    action: FeedAction,
) -> Result<(), AppError> {
    let link = state.awake(printer_id).await?;
    if !link.paused() {
        link.idle().map_err(told)?;
    }
    let order = match action {
        FeedAction::Feed => orders::load(tray(&link, box_id, slot_index)?),
        FeedAction::Retract => orders::unload(tray(&link, box_id, 0).ok()),
        FeedAction::Finish => return Ok(()),
    };
    link.order(order).await.map_err(told)
}

#[tauri::command]
pub async fn bambu_set_slot(
    state: State<'_, BambuState>,
    printer_id: i64,
    box_id: i64,
    slot_index: i32,
    material: String,
    color: [u8; 3],
) -> Result<(), AppError> {
    let link = state.awake(printer_id).await?;
    let order =
        orders::describe(tray(&link, box_id, slot_index)?, &material, color).map_err(told)?;
    link.order(order).await.map_err(told)
}

#[tauri::command]
pub async fn bambu_set_drying(
    state: State<'_, BambuState>,
    printer_id: i64,
    box_id: i64,
    active: bool,
    target_temp: u32,
    duration_minutes: u32,
) -> Result<(), AppError> {
    let link = state.awake(printer_id).await?;
    let name = state.saved(printer_id)?.name;
    let detail = link.detail(printer_id, &name);
    let ams = detail
        .ace
        .iter()
        .find(|b| b.id == box_id)
        .ok_or_else(|| told(BambuError::Slot))?;
    let max = ams.dry_max.ok_or_else(|| told(BambuError::Unsupported))?;
    let material = ams
        .slots
        .iter()
        .find(|s| !s.material.is_empty())
        .map_or("PLA", |s| s.material.as_str());
    let how = active.then(|| (target_temp.clamp(45, max), duration_minutes.max(60)));
    link.order(orders::dry(box_id, how, material))
        .await
        .map_err(told)
}

#[tauri::command]
pub async fn bambu_refresh(state: State<'_, BambuState>, printer_id: i64) -> Result<(), AppError> {
    let link = state.awake(printer_id).await?;
    link.refresh().await.map_err(told)
}

#[tauri::command]
pub async fn bambu_set_ai_settings(
    state: State<'_, BambuState>,
    printer_id: i64,
    settings: AiSettings,
) -> Result<(), AppError> {
    let link = state.awake(printer_id).await?;
    if !link.access().model.ai {
        return Err(told(BambuError::Unsupported));
    }
    link.order(orders::watch(settings)).await.map_err(told)
}

/// The name is only this app's.
#[tauri::command]
pub fn bambu_rename(
    state: State<'_, BambuState>,
    printer_id: i64,
    name: String,
) -> Result<String, AppError> {
    let name = clean_name(&name);
    if name.is_empty() {
        return Err(AppError::new("cloudInvalid", "nameEmpty"));
    }
    state.change(|all| {
        if let Some(s) = all.iter_mut().find(|s| s.id == printer_id) {
            s.name.clone_from(&name);
        }
    })?;
    Ok(name)
}

#[tauri::command]
pub async fn bambu_clear_error(
    state: State<'_, BambuState>,
    printer_id: i64,
) -> Result<(), AppError> {
    let link = state.awake(printer_id).await?;
    link.clear_error().await.map_err(told)
}

/// Sends the picture of the camera until [`bambu_camera_stop`] or an error.
/// `watch` is the name the window gives to this view.
#[tauri::command]
pub async fn bambu_camera(
    state: State<'_, BambuState>,
    printer_id: i64,
    watch: String,
    frames: Channel<Response>,
) -> Result<(), AppError> {
    let (stop, stopped) = oneshot::channel();
    lock(&state.watching).insert(watch.clone(), stop);
    let link = state.awake(printer_id).await;
    let end = async {
        let link = link?;
        let (tx, mut rx) = mpsc::channel::<Frame>(8);
        let show = async {
            while let Some(f) = rx.recv().await {
                if frames.send(Response::new(f.into_bytes())).is_err() {
                    break;
                }
            }
            rx.close();
        };
        let (r, ()) = tokio::join!(camera::watch(&link, tx), show);
        state.keep_pins(printer_id, &link);
        r.map_err(told)
    };
    let r = tokio::select! {
        r = end => r,
        _ = stopped => Ok(()),
    };
    lock(&state.watching).remove(&watch);
    r
}

#[tauri::command]
pub fn bambu_camera_stop(state: State<'_, BambuState>, watch: String) {
    if let Some(stop) = lock(&state.watching).remove(&watch) {
        let _ = stop.send(());
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendArgs {
    printer_id: i64,
    gcode: Option<String>,
    file_name: String,
    mapping: Vec<SlotMapping>,
    #[serde(default)]
    pauses: Vec<f64>,
    machine: Option<String>,
    #[serde(default)]
    options: PrintOptions,
    bed: BedApproval,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UploadProgress {
    printer_id: i64,
    /// 0 to 1.
    share: f64,
}

/// Packs the sliced plate, uploads it to the printer and starts it.
#[tauri::command]
pub async fn bambu_send_print(
    app: AppHandle,
    state: State<'_, BambuState>,
    app_state: State<'_, AppState>,
    bed: State<'_, BedState>,
    args: SendArgs,
) -> Result<(), AppError> {
    let link = state.awake(args.printer_id).await?;
    let last = link.idle().map_err(told)?;
    if link.control() == Control::ReadOnly {
        return Err(told(BambuError::Locked));
    }
    bed.allow(args.printer_id, args.bed, Some(last))?;
    let (src, file, pause) = {
        let ws = lock(&app_state.workspace);
        let src = ws.gcode(args.gcode.as_deref())?;
        let file = ws.print_files.get(&src).cloned();
        let pause = ws.pause_gcode(args.machine.as_deref().unwrap_or_default());
        (src, file, pause)
    };
    let file = file.ok_or_else(|| AppError::new("notBambu", &args.file_name))?;
    if models::find(file.model_id()).map(|m| m.code) != Some(link.access().model.code) {
        return Err(AppError::new("bambuOtherModel", link.access().model.name));
    }
    let nozzles = file.nozzles();
    let file_filaments = file.filaments();
    let title = args
        .file_name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or_default()
        .trim_end_matches(".gcode")
        .to_owned();
    let print = |package| Print {
        file: package,
        title: &title,
        filaments: file_filaments,
        mapping: &args.mapping,
        nozzles: &nozzles,
        options: args.options,
    };
    let name = remote_name(&title);
    let package = src.with_file_name(format!("send-{}", uuid::Uuid::new_v4()));
    // A wrong slot is known before packing and uploading.
    link.resolve(&print(&package)).map_err(told)?;
    let (dest, pauses) = (package.clone(), args.pauses.clone());
    let sum = tauri::async_runtime::spawn_blocking(move || {
        write_print(&src, &dest, Some(&file), &pauses, &pause)?;
        brixell_bambu::send::md5(&dest)
    })
    .await
    .map_err(|e| AppError::new("saveFailed", e))?
    .map_err(|e| AppError::new("saveFailed", e));
    let sent = async {
        let sum = sum?;
        let id = args.printer_id;
        link.upload(&package, &name, |share| {
            let _ = app.emit_to(
                "main",
                UPLOAD_EVENT,
                UploadProgress {
                    printer_id: id,
                    share,
                },
            );
        })
        .await
        .map_err(told)?;
        state.keep_pins(id, &link);
        // The upload takes a while: the answer has to hold right now.
        bed.allow(id, args.bed, Some(link.idle().map_err(told)?))?;
        bed.spend(id);
        link.start(&print(&package), &name, &sum)
            .await
            .map_err(told)
    }
    .await;
    let _ = tokio::fs::remove_file(&package).await;
    sent
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_an_address_and_nothing_else() {
        assert_eq!(clean_host(" 192.168.0.9 ").as_deref(), Some("192.168.0.9"));
        assert!(clean_host("p1s.local").is_some() && clean_host("fe80::1").is_some());
        for bad in [
            "",
            "http://192.168.0.9",
            "192.168.0.9/x",
            "a b",
            "1.2.3.4:80",
        ] {
            assert_eq!(clean_host(bad), None, "{bad}");
        }
    }

    #[test]
    fn keeps_the_printers_between_two_openings() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("deep/printers.json");
        let state = BambuState::at(file.clone());
        let one = |id, model: &str| Saved {
            id,
            name: "Oficina".into(),
            model: model.into(),
            host: "192.168.0.9".into(),
            serial: "01P00A123456789".into(),
            pins: Pins::default(),
        };
        state
            .change(|all| all.extend([one(-1, "C12"), one(-2, "from the future")]))
            .unwrap();
        let again = BambuState::at(file.clone());
        assert_eq!(lock(&again.saved).len(), 1, "only the models known here");
        assert!(!again.summary(&again.saved(-1).unwrap()).online);
        // The access code never goes to the file.
        assert!(!std::fs::read_to_string(file).unwrap().contains("code"));
    }
}
