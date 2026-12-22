//! Tauri commands for sending prints through the Anycubic Cloud.
//!
//! Sign-in happens on the Anycubic website itself, in a separate window: the
//! app never sees the password. Once the site has its session token, a small
//! script in that window hands the token to the app by navigating to a fake
//! address that the app intercepts (the window has no access to Tauri
//! commands). The token is kept in the system keychain (Keychain on macOS,
//! Credential Manager on Windows), never in a file.

use crate::bed_commands::{BedApproval, BedState};
use crate::commands::AppState;
use crate::workspace::AppError;
use brixell_anycubic_cloud::{
    AceFeedAction, AiSettingsInput, CameraSession, CloudClient, CloudError, CloudJob, CloudPrinter,
    CloudUser, FanChannel, JobControl, JobState, LOGIN_URL, MoveAxis, MoveDirection, PrintOptions,
    PrinterDetail, Problem, SlotMapping,
};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

const LOGIN_WINDOW: &str = "anycubic-login";
/// Address the login window navigates to when it has the token. `.invalid`
/// can never resolve, so nothing leaves the computer even if not intercepted.
const HANDOFF_HOST: &str = "brixell-handoff.invalid";
pub const LOGIN_EVENT: &str = "anycubic-cloud-login";
const KEYRING_USER: &str = "anycubic-cloud";

/// Polls the site's storage once a second, only on the Anycubic Cloud page.
const LOGIN_SCRIPT: &str = r#"
(function () {
  if (window.__brixellHandoff) return;
  window.__brixellHandoff = true;
  setInterval(function () {
    try {
      if (location.hostname !== "cloud-universe.anycubic.com") return;
      var t = window.localStorage.getItem("XX-Token");
      if (t && t.length > 20) {
        location.href = "https://brixell-handoff.invalid/?t=" + encodeURIComponent(t);
      }
    } catch (e) {}
  }, 1000);
})();
"#;

#[derive(Default)]
pub struct CloudState {
    /// `None` = not read from the keychain yet.
    token: Mutex<Option<Option<String>>>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn entry() -> Result<keyring::Entry, AppError> {
    keyring::Entry::new(brixell_core::product::IDENTIFIER, KEYRING_USER)
        .map_err(|e| AppError::new("cloudKeychain", e))
}

impl CloudState {
    fn token(&self) -> Option<String> {
        let mut cached = lock(&self.token);
        if cached.is_none() {
            let stored = entry().ok().and_then(|e| e.get_password().ok());
            *cached = Some(stored.filter(|t| !t.is_empty()));
        }
        cached.clone().flatten()
    }

    fn set_token(&self, token: Option<String>) -> Result<(), AppError> {
        let e = entry()?;
        match &token {
            Some(t) => e
                .set_password(t)
                .map_err(|err| AppError::new("cloudKeychain", err))?,
            None => match e.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => {}
                Err(err) => return Err(AppError::new("cloudKeychain", err)),
            },
        }
        *lock(&self.token) = Some(token);
        Ok(())
    }

    fn client(&self) -> Result<CloudClient, AppError> {
        let token = self.token().ok_or_else(|| map_err(CloudError::NoToken))?;
        CloudClient::new(token).map_err(map_err)
    }

    /// Newest job of a printer that is on and free; an error otherwise.
    pub(crate) async fn idle_printer(&self, printer_id: i64) -> Result<Option<i64>, AppError> {
        let client = self.client()?;
        self.check(ready(&client, printer_id).await)
    }

    /// Forgets the token when the cloud says it no longer works.
    fn check<T>(&self, r: Result<T, CloudError>) -> Result<T, AppError> {
        if matches!(r, Err(CloudError::Expired)) {
            let _ = self.set_token(None);
        }
        r.map_err(map_err)
    }
}

async fn ready(client: &CloudClient, printer_id: i64) -> Result<Option<i64>, CloudError> {
    let detail = client.printer_detail(printer_id).await?;
    let job = client.current_job(printer_id).await?;
    if !detail.printer.online {
        return Err(CloudError::Invalid(Problem::Offline));
    }
    let working = job.as_ref().is_some_and(|j| {
        matches!(
            j.state,
            JobState::Printing | JobState::Paused | JobState::Preparing
        )
    });
    if detail.printer.busy || working {
        return Err(CloudError::Invalid(Problem::Busy));
    }
    Ok(job.map(|j| j.project_id))
}

fn map_err(e: CloudError) -> AppError {
    let code = match e {
        CloudError::NoToken => "cloudNoToken",
        CloudError::Expired => "cloudExpired",
        CloudError::Network(_) => "cloudNetwork",
        CloudError::Refused(_) => "cloudRefused",
        CloudError::Parse(_) => "cloudParse",
        CloudError::Invalid(_) => "cloudInvalid",
    };
    // The screen shows its own Portuguese text: the detail is the cloud's own
    // reason (Refused) or a key for the problem (Invalid), never an English sentence.
    let detail = match e {
        CloudError::Refused(m) => m,
        CloudError::Invalid(p) => p.key(),
        other => other.to_string(),
    };
    AppError::new(code, detail)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudStatus {
    pub signed_in: bool,
    pub user: Option<CloudUser>,
}

#[tauri::command]
pub async fn cloud_status(state: State<'_, CloudState>) -> Result<CloudStatus, AppError> {
    if state.token().is_none() {
        return Ok(CloudStatus {
            signed_in: false,
            user: None,
        });
    }
    let client = state.client()?;
    match state.check(client.user().await) {
        Ok(user) => Ok(CloudStatus {
            signed_in: true,
            user: Some(user),
        }),
        Err(e) if e.code == "cloudExpired" => Ok(CloudStatus {
            signed_in: false,
            user: None,
        }),
        Err(e) => Err(e),
    }
}

/// Token from the hand-off address, if this is one.
fn handoff_token(url: &tauri::Url) -> Option<String> {
    if url.host_str() != Some(HANDOFF_HOST) {
        return None;
    }
    url.query_pairs()
        .find(|(k, _)| k == "t")
        .map(|(_, v)| v.trim().trim_matches('"').to_owned())
        .filter(|t| t.len() > 20)
}

/// Opens the Anycubic sign-in page. When the user is in, the window closes
/// and the main window gets the `anycubic-cloud-login` event.
#[tauri::command]
pub async fn cloud_login(app: AppHandle) -> Result<(), AppError> {
    if let Some(w) = app.get_webview_window(LOGIN_WINDOW) {
        let _ = w.set_focus();
        return Ok(());
    }
    let url = LOGIN_URL
        .parse()
        .map_err(|e| AppError::new("cloudLogin", e))?;
    let handle = app.clone();
    WebviewWindowBuilder::new(&app, LOGIN_WINDOW, WebviewUrl::External(url))
        .title("Anycubic Cloud")
        .inner_size(1000.0, 760.0)
        .center()
        .initialization_script(LOGIN_SCRIPT)
        .on_navigation(move |url| {
            if url.host_str() != Some(HANDOFF_HOST) {
                return true;
            }
            if let Some(token) = handoff_token(url) {
                let state = handle.state::<CloudState>();
                let ok = state.set_token(Some(token)).is_ok();
                let _ = handle.emit_to("main", LOGIN_EVENT, ok);
                if let Some(w) = handle.get_webview_window(LOGIN_WINDOW) {
                    let _ = w.close();
                }
            }
            false
        })
        .build()
        .map_err(|e| AppError::new("cloudLogin", e))?;
    Ok(())
}

#[tauri::command(async)]
pub fn cloud_logout(state: State<'_, CloudState>) -> Result<(), AppError> {
    state.set_token(None)
}

#[tauri::command]
pub async fn cloud_printers(state: State<'_, CloudState>) -> Result<Vec<CloudPrinter>, AppError> {
    let client = state.client()?;
    state.check(client.printers().await)
}

#[tauri::command]
pub async fn cloud_printer_detail(
    state: State<'_, CloudState>,
    printer_id: i64,
) -> Result<PrinterDetail, AppError> {
    let client = state.client()?;
    state.check(client.printer_detail(printer_id).await)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendPrintArgs {
    pub printer_id: i64,
    /// Sliced G-code to send; the last slice when absent.
    pub gcode: Option<String>,
    /// Name shown on the printer, without folders.
    pub file_name: String,
    /// Filaments the G-code uses.
    pub filaments: usize,
    pub mapping: Vec<SlotMapping>,
    /// Heights (mm) where the print pauses, set on the preview.
    #[serde(default)]
    pub pauses: Vec<f64>,
    /// Printer profile, for its pause command.
    pub machine: Option<String>,
    /// Optional Anycubic pre-print checks.
    #[serde(default)]
    pub options: PrintOptions,
    /// Who says the plate is empty. Without it nothing is printed.
    pub bed: BedApproval,
}

/// File name safe for the printer screen: no folders, ends in `.gcode`.
fn printer_file_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or_default().trim();
    let clean: String = base
        .chars()
        .map(|c| if c.is_control() { '_' } else { c })
        .take(80)
        .collect();
    let stem = clean.trim_end_matches(".gcode").trim();
    let stem = if stem.is_empty() { "brixell" } else { stem };
    format!("{stem}.gcode")
}

#[tauri::command]
pub async fn cloud_send_print(
    state: State<'_, CloudState>,
    app_state: State<'_, AppState>,
    bed: State<'_, BedState>,
    args: SendPrintArgs,
) -> Result<String, AppError> {
    let by_camera = args.bed != BedApproval::Person;
    if by_camera {
        // Before the upload, to not waste it.
        bed.allow(
            args.printer_id,
            args.bed,
            state.idle_printer(args.printer_id).await?,
        )?;
    }
    let (path, pause) =
        crate::commands::sliced_gcode(&app_state, args.gcode.as_deref(), args.machine.as_deref())?;
    let pauses = args.pauses.clone();
    // Same pauses as the exported file, so the printer stops where the preview says.
    let bytes = tauri::async_runtime::spawn_blocking(move || -> std::io::Result<Vec<u8>> {
        if pauses.is_empty() {
            return std::fs::read(path);
        }
        let text = std::fs::read_to_string(path)?;
        Ok(brixell_core::gcode::insert_pauses(&text, &pauses, &pause).into_bytes())
    })
    .await
    .map_err(|e| AppError::new("readFailed", e))?
    .map_err(|e| AppError::new("readFailed", e))?;
    let client = state.client()?;
    let name = printer_file_name(&args.file_name);
    let file_id = state.check(
        client
            .upload_print(args.printer_id, &name, bytes, args.filaments, &args.mapping)
            .await,
    )?;
    if by_camera {
        // The upload takes a while: the answer has to hold right now.
        bed.allow(
            args.printer_id,
            args.bed,
            state.idle_printer(args.printer_id).await?,
        )?;
    }
    bed.spend(args.printer_id);
    state.check(
        client
            .start_print(
                args.printer_id,
                file_id,
                &name,
                &args.mapping,
                true,
                args.options,
            )
            .await,
    )
}

#[tauri::command]
pub async fn cloud_job(
    state: State<'_, CloudState>,
    printer_id: i64,
) -> Result<Option<CloudJob>, AppError> {
    let client = state.client()?;
    state.check(client.current_job(printer_id).await)
}

#[tauri::command]
pub async fn cloud_control(
    state: State<'_, CloudState>,
    printer_id: i64,
    project_id: i64,
    control: JobControl,
) -> Result<(), AppError> {
    let client = state.client()?;
    state.check(client.control(printer_id, project_id, control).await)
}

#[tauri::command]
pub async fn cloud_set_temperature(
    state: State<'_, CloudState>,
    printer_id: i64,
    nozzle: Option<i32>,
    bed: Option<i32>,
) -> Result<(), AppError> {
    let client = state.client()?;
    state.check(client.set_temperature(printer_id, nozzle, bed).await)
}

#[tauri::command]
pub async fn cloud_set_fan(
    state: State<'_, CloudState>,
    printer_id: i64,
    speed_pct: u8,
    channel: FanChannel,
) -> Result<(), AppError> {
    let client = state.client()?;
    state.check(client.set_fan(printer_id, speed_pct, channel).await)
}

#[tauri::command]
pub async fn cloud_set_speed_mode(
    state: State<'_, CloudState>,
    printer_id: i64,
    project_id: i64,
    mode: i32,
) -> Result<(), AppError> {
    let client = state.client()?;
    state.check(client.set_speed_mode(printer_id, project_id, mode).await)
}

#[tauri::command]
pub async fn cloud_move_axis(
    state: State<'_, CloudState>,
    printer_id: i64,
    axis: MoveAxis,
    direction: MoveDirection,
    distance_mm: u32,
) -> Result<(), AppError> {
    let client = state.client()?;
    state.check(
        client
            .move_axis(printer_id, axis, direction, distance_mm)
            .await,
    )
}

#[tauri::command]
pub async fn cloud_disengage_motors(
    state: State<'_, CloudState>,
    printer_id: i64,
) -> Result<(), AppError> {
    let client = state.client()?;
    state.check(client.disengage_motors(printer_id).await)
}

#[tauri::command]
pub async fn cloud_set_drying(
    state: State<'_, CloudState>,
    printer_id: i64,
    box_id: i64,
    active: bool,
    target_temp: u32,
    duration_minutes: u32,
) -> Result<(), AppError> {
    let client = state.client()?;
    state.check(
        client
            .set_drying(printer_id, box_id, active, target_temp, duration_minutes)
            .await,
    )
}

#[tauri::command]
pub async fn cloud_set_ace_slot(
    state: State<'_, CloudState>,
    printer_id: i64,
    box_id: i64,
    slot_index: u32,
    material: String,
    color: [u8; 3],
) -> Result<(), AppError> {
    let client = state.client()?;
    state.check(
        client
            .set_ace_slot(printer_id, box_id, slot_index, &material, color)
            .await,
    )
}

#[tauri::command]
pub async fn cloud_set_ace_auto_feed(
    state: State<'_, CloudState>,
    printer_id: i64,
    box_id: i64,
    enabled: bool,
) -> Result<(), AppError> {
    let client = state.client()?;
    state.check(client.set_ace_auto_feed(printer_id, box_id, enabled).await)
}

#[tauri::command]
pub async fn cloud_set_light(
    state: State<'_, CloudState>,
    printer_id: i64,
    project_id: Option<i64>,
    on: bool,
    light_type: Option<i32>,
    brightness: Option<u8>,
) -> Result<(), AppError> {
    let client = state.client()?;
    state.check(
        client
            .set_light(printer_id, project_id, on, light_type, brightness)
            .await,
    )
}

#[tauri::command]
pub async fn cloud_refresh_ace(
    state: State<'_, CloudState>,
    printer_id: i64,
) -> Result<(), AppError> {
    let client = state.client()?;
    state.check(client.refresh_ace(printer_id).await)
}

#[tauri::command]
pub async fn cloud_ace_feed_filament(
    state: State<'_, CloudState>,
    printer_id: i64,
    box_id: i64,
    slot_index: i32,
    action: AceFeedAction,
) -> Result<(), AppError> {
    let client = state.client()?;
    state.check(
        client
            .feed_ace_filament(printer_id, box_id, slot_index, action)
            .await,
    )
}

#[tauri::command]
pub async fn cloud_set_ai_settings(
    state: State<'_, CloudState>,
    printer_id: i64,
    settings: AiSettingsInput,
) -> Result<(), AppError> {
    let client = state.client()?;
    state.check(client.set_ai_settings(printer_id, settings).await)
}

#[tauri::command]
pub async fn cloud_rename_printer(
    state: State<'_, CloudState>,
    printer_id: i64,
    name: String,
) -> Result<String, AppError> {
    let client = state.client()?;
    state.check(client.rename_printer(printer_id, &name).await)
}

#[tauri::command]
pub async fn cloud_update_printer_firmware(
    state: State<'_, CloudState>,
    printer_id: i64,
    current_version: String,
) -> Result<(), AppError> {
    let client = state.client()?;
    state.check(
        client
            .update_printer_firmware(printer_id, &current_version)
            .await,
    )
}

#[tauri::command]
pub async fn cloud_update_ace_firmware(
    state: State<'_, CloudState>,
    printer_id: i64,
    box_id: i64,
) -> Result<(), AppError> {
    let client = state.client()?;
    state.check(client.update_ace_firmware(printer_id, box_id).await)
}

#[tauri::command]
pub async fn cloud_open_camera(
    state: State<'_, CloudState>,
    printer_id: i64,
) -> Result<CameraSession, AppError> {
    let client = state.client()?;
    state.check(client.open_camera(printer_id).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handoff_reads_only_the_fake_host() {
        let good: tauri::Url = "https://brixell-handoff.invalid/?t=abc.def.ghijklmnopqrstuvwxyz"
            .parse()
            .unwrap();
        assert_eq!(
            handoff_token(&good).as_deref(),
            Some("abc.def.ghijklmnopqrstuvwxyz")
        );
        let other: tauri::Url = "https://evil.example/?t=abc.def.ghijklmnopqrstuvwxyz"
            .parse()
            .unwrap();
        assert_eq!(handoff_token(&other), None);
        let short: tauri::Url = "https://brixell-handoff.invalid/?t=x".parse().unwrap();
        assert_eq!(handoff_token(&short), None);
    }

    #[test]
    fn quoted_token_is_unwrapped() {
        let u: tauri::Url = "https://brixell-handoff.invalid/?t=%22abcdefghijklmnopqrstuvwxyz%22"
            .parse()
            .unwrap();
        assert_eq!(
            handoff_token(&u).as_deref(),
            Some("abcdefghijklmnopqrstuvwxyz")
        );
    }

    #[test]
    fn script_targets_the_same_fake_host() {
        assert!(LOGIN_SCRIPT.contains(HANDOFF_HOST));
        assert!(LOGIN_SCRIPT.contains("cloud-universe.anycubic.com"));
    }

    #[test]
    fn file_names_for_the_printer() {
        assert_eq!(printer_file_name("/tmp/x/vaso.gcode"), "vaso.gcode");
        assert_eq!(printer_file_name("C:\\a\\Peça 1"), "Peça 1.gcode");
        assert_eq!(printer_file_name(""), "brixell.gcode");
        assert_eq!(printer_file_name("a\u{0}b"), "a_b.gcode");
        assert!(printer_file_name(&"x".repeat(300)).len() <= 86);
    }

    #[test]
    fn error_codes() {
        assert_eq!(map_err(CloudError::Expired).code, "cloudExpired");
        assert_eq!(map_err(CloudError::NoToken).code, "cloudNoToken");
        assert_eq!(
            map_err(CloudError::Invalid(brixell_anycubic_cloud::Problem::Busy)).code,
            "cloudInvalid"
        );
    }
}
