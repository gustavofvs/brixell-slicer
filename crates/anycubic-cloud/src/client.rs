//! HTTP calls to the Anycubic Cloud.

use crate::model::{
    self, AceFeedAction, AiSettingsInput, CameraSession, CloudJob, CloudPrinter, CloudUser,
    FanChannel, JobControl, MoveAxis, MoveDirection, PrintOptions, PrinterDetail, SlotMapping,
};
use crate::sign::{WebKeys, signature};
use crate::{CloudError, Problem};
use reqwest::{Method, StatusCode};
use serde_json::{Value, json};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// API root of the Anycubic Cloud website.
pub const DEFAULT_BASE_URL: &str = "https://cloud-universe.anycubic.com/p/p/workbench/api";
/// Page where the user signs in; after that the site keeps its token in
/// `localStorage["XX-Token"]`.
pub const LOGIN_URL: &str = "https://cloud-universe.anycubic.com/file";
const ORIGIN: &str = "https://cloud-universe.anycubic.com";

/// G-code above this size is refused before uploading (the cloud limit is
/// lower on free accounts; the cloud then answers with its own message).
const MAX_UPLOAD_BYTES: usize = 1024 * 1024 * 1024;

pub struct CloudClient {
    http: reqwest::Client,
    base: String,
    token: String,
    keys: WebKeys,
    read_attempts: u32,
    read_poll: Duration,
}

impl std::fmt::Debug for CloudClient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CloudClient")
            .field("base", &self.base)
            .finish_non_exhaustive()
    }
}

impl CloudClient {
    pub fn new(token: String) -> Result<Self, CloudError> {
        Self::with_base(token, DEFAULT_BASE_URL, WebKeys::default())
    }

    pub fn with_base(token: String, base: &str, keys: WebKeys) -> Result<Self, CloudError> {
        let token = token.trim().trim_matches('"').to_owned();
        if token.is_empty() {
            return Err(CloudError::NoToken);
        }
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(120))
            .build()
            .map_err(|e| CloudError::Network(e.to_string()))?;
        Ok(Self {
            http,
            base: base.trim_end_matches('/').to_owned(),
            token,
            keys,
            read_attempts: 40,
            read_poll: Duration::from_secs(3),
        })
    }

    /// How long to wait for the cloud to read an upload (tests make it short).
    pub fn with_read_wait(mut self, attempts: u32, poll: Duration) -> Self {
        self.read_attempts = attempts.max(1);
        self.read_poll = poll;
        self
    }

    fn headers(&self, req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or_default();
        let nonce = uuid::Uuid::new_v4().to_string();
        req.header("XX-Device-Type", "web")
            .header("XX-IS-CN", "1")
            .header("XX-Version", &self.keys.version)
            .header("XX-Nonce", &nonce)
            .header("XX-Timestamp", ts.to_string())
            .header("XX-Signature", signature(&self.keys, ts, &nonce))
            .header("XX-LANGUAGE", "US")
            .header("XX-Token", &self.token)
            .header("Origin", ORIGIN)
    }

    /// Sends one call and returns `data` of the `{code, msg, data}` envelope.
    async fn call(
        &self,
        method: Method,
        path: &str,
        query: &[(&str, String)],
        body: Option<Value>,
    ) -> Result<Value, CloudError> {
        let url = reqwest::Url::parse_with_params(&format!("{}{}", self.base, path), query)
            .map_err(|e| CloudError::Invalid(Problem::BadAddress(e.to_string())))?;
        let mut req = self.headers(self.http.request(method, url));
        if let Some(b) = body {
            req = req.json(&b);
        }
        let resp = req.send().await.map_err(net_error)?;
        let status = resp.status();
        if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
            return Err(CloudError::Expired);
        }
        let text = resp.text().await.map_err(net_error)?;
        if !status.is_success() {
            return Err(CloudError::Refused(format!("HTTP {}", status.as_u16())));
        }
        let envelope: Value =
            serde_json::from_str(&text).map_err(|_| CloudError::Parse(short(&text)))?;
        let msg = envelope["msg"].as_str().unwrap_or_default().to_owned();
        let code = model::int(&envelope["code"]);
        if is_auth_failure(code, &msg) {
            return Err(CloudError::Expired);
        }
        match envelope.get("data") {
            Some(d) if !d.is_null() => Ok(d.clone()),
            _ if code == Some(1) => Ok(Value::Null),
            _ => Err(CloudError::Refused(if msg.is_empty() {
                format!("code {}", code.unwrap_or_default())
            } else {
                msg
            })),
        }
    }

    async fn send_order(&self, body: Value) -> Result<Value, CloudError> {
        self.call(Method::POST, "/work/operation/sendOrder", &[], Some(body))
            .await
    }

    /// Checks the token and says whose account it is.
    pub async fn user(&self) -> Result<CloudUser, CloudError> {
        let data = self
            .call(Method::GET, "/user/profile/userInfo", &[], None)
            .await
            .map_err(profile_error)?;
        model::parse_user(&data)
    }

    pub async fn printers(&self) -> Result<Vec<CloudPrinter>, CloudError> {
        let data = self
            .call(Method::GET, "/work/printer/getPrinters", &[], None)
            .await?;
        Ok(model::parse_printers(&data))
    }

    /// Printer with its ACE boxes, slots, temperatures, device info and features.
    pub async fn printer_detail(&self, printer_id: i64) -> Result<PrinterDetail, CloudError> {
        let data = self
            .call(
                Method::GET,
                "/v2/printer/info",
                &[("id", printer_id.to_string())],
                None,
            )
            .await?;
        let printer = model::parse_printer(&data)
            .ok_or_else(|| CloudError::Parse("printer without id".into()))?;
        let device = model::parse_device_info(&data);
        let mut ace = model::parse_ace(&data);
        // `/v2/printer/info` returns only the first ACE on multi-ACE printers (e.g. Kobra 4);
        // `/work/printer/getPrinters` carries all connected units.
        if device.ace_firmware.len() > 1
            && ace.len() == 1
            && let Ok(list) = self
                .call(Method::GET, "/work/printer/getPrinters", &[], None)
                .await
            && let Some(row) = list.as_array().and_then(|arr| {
                arr.iter()
                    .find(|r| model::int(&r["id"]) == Some(printer_id))
            })
        {
            let full = model::parse_ace(row);
            if full.len() > ace.len() {
                ace = full;
            }
        }
        model::apply_ace_names(&mut ace, &device.ace_firmware);
        Ok(PrinterDetail {
            printer,
            ace,
            temperatures: model::parse_temperatures(&data),
            device,
            features: model::parse_features(&data),
        })
    }

    /// Uploads a G-code and returns its cloud file id. `temporary` files are
    /// removed from the cloud storage after printing.
    pub async fn upload_gcode(
        &self,
        file_name: &str,
        bytes: Vec<u8>,
        temporary: bool,
    ) -> Result<i64, CloudError> {
        if bytes.is_empty() {
            return Err(CloudError::Invalid(Problem::EmptyFile));
        }
        if bytes.len() > MAX_UPLOAD_BYTES {
            return Err(CloudError::Invalid(Problem::FileTooBig));
        }
        let lock = self
            .call(
                Method::POST,
                "/v2/cloud_storage/lockStorageSpace",
                &[],
                Some(json!({
                    "name": file_name,
                    "size": bytes.len(),
                    "is_temp_file": i32::from(temporary),
                })),
            )
            .await?;
        let lock_id = model::int(&lock["id"])
            .ok_or_else(|| CloudError::Parse("storage reservation without id".into()))?;
        let put_url = lock["preSignUrl"]
            .as_str()
            .filter(|u| upload_address_ok(u))
            .ok_or_else(|| CloudError::Parse("storage reservation without upload address".into()))?
            .to_owned();

        let uploaded = self.put_and_claim(&put_url, bytes, lock_id).await;
        // Always give the reservation back; on failure also drop what was sent.
        let unlock = self
            .call(
                Method::POST,
                "/v2/cloud_storage/unlockStorageSpace",
                &[],
                Some(json!({ "id": lock_id, "is_delete_cos": i32::from(uploaded.is_err()) })),
            )
            .await;
        let file_id = uploaded?;
        unlock?;
        Ok(file_id)
    }

    async fn put_and_claim(
        &self,
        url: &str,
        bytes: Vec<u8>,
        lock_id: i64,
    ) -> Result<i64, CloudError> {
        // The upload address is pre-signed storage: no Anycubic headers.
        let resp = self
            .http
            .put(url)
            .body(bytes)
            .send()
            .await
            .map_err(net_error)?;
        if !resp.status().is_success() {
            return Err(CloudError::Refused(format!(
                "upload failed (HTTP {})",
                resp.status().as_u16()
            )));
        }
        let claimed = self
            .call(
                Method::POST,
                "/v2/profile/newUploadFile",
                &[],
                Some(json!({ "user_lock_space_id": lock_id })),
            )
            .await?;
        model::int(&claimed["id"])
            .ok_or_else(|| CloudError::Parse("uploaded file without id".into()))
    }

    /// Starts printing an uploaded file. `mapping` is empty for a printer
    /// without ACE. Returns the cloud's message id for the order.
    pub async fn start_print(
        &self,
        printer_id: i64,
        file_id: i64,
        file_name: &str,
        mapping: &[SlotMapping],
        delete_after: bool,
        options: PrintOptions,
    ) -> Result<String, CloudError> {
        let body = model::start_order(
            printer_id,
            file_id,
            file_name,
            mapping,
            delete_after,
            options,
        );
        // The cloud reads an uploaded file for some seconds and refuses the order
        // meanwhile ("No slicer found" or "No file found"): keep asking.
        for attempt in 0..self.read_attempts {
            if attempt > 0 {
                tokio::time::sleep(self.read_poll).await;
            }
            match self.send_order(body.clone()).await {
                Ok(data) => return Ok(data["msgid"].as_str().unwrap_or_default().to_owned()),
                Err(CloudError::Refused(m)) if file_not_read_yet(&m) => {}
                Err(e) => return Err(e),
            }
        }
        Err(CloudError::Invalid(Problem::FileNotRead))
    }

    /// Checks the printer and the slots, then uploads. The print starts with
    /// [`Self::start_print`]. Returns the file's id.
    pub async fn upload_print(
        &self,
        printer_id: i64,
        file_name: &str,
        bytes: Vec<u8>,
        filaments: usize,
        mapping: &[SlotMapping],
    ) -> Result<i64, CloudError> {
        let detail = self.printer_detail(printer_id).await?;
        if !detail.printer.online {
            return Err(CloudError::Invalid(Problem::Offline));
        }
        if detail.printer.busy {
            return Err(CloudError::Invalid(Problem::Busy));
        }
        model::check_mapping(&detail, filaments, mapping)?;
        let bytes = crate::prepare::prepare_gcode(bytes, mapping);
        self.upload_gcode(file_name, bytes, true).await
    }

    /// Uploads, checks the slots and starts the print in one go.
    pub async fn send_print(
        &self,
        printer_id: i64,
        file_name: &str,
        bytes: Vec<u8>,
        filaments: usize,
        mapping: &[SlotMapping],
        options: PrintOptions,
    ) -> Result<String, CloudError> {
        let file_id = self
            .upload_print(printer_id, file_name, bytes, filaments, mapping)
            .await?;
        self.start_print(printer_id, file_id, file_name, mapping, true, options)
            .await
    }

    /// Most recent job of this printer, enriched with `/v2/project/info` when available.
    pub async fn current_job(&self, printer_id: i64) -> Result<Option<CloudJob>, CloudError> {
        let data = self
            .call(
                Method::GET,
                "/work/project/getProjects",
                &[
                    ("page", "1".into()),
                    ("limit", "20".into()),
                    ("printer_id", printer_id.to_string()),
                ],
                None,
            )
            .await?;
        let Some(mut job) = data
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(model::parse_job)
            .find(|j| j.printer_id == printer_id || j.printer_id == 0)
        else {
            return Ok(None);
        };
        // Best-effort detail lookup for target temps, live fan and speed modes.
        if let Ok(detail) = self
            .call(
                Method::GET,
                "/v2/project/info",
                &[("id", job.project_id.to_string())],
                None,
            )
            .await
        {
            model::parse_job_detail(&mut job, &detail);
        }
        Ok(Some(job))
    }

    pub async fn control(
        &self,
        printer_id: i64,
        project_id: i64,
        control: JobControl,
    ) -> Result<(), CloudError> {
        self.send_order(model::control_order(printer_id, project_id, control))
            .await
            .map(|_| ())
    }

    pub async fn set_temperature(
        &self,
        printer_id: i64,
        nozzle: Option<i32>,
        bed: Option<i32>,
    ) -> Result<(), CloudError> {
        let Some(body) = model::temperature_order(printer_id, nozzle, bed) else {
            return Ok(());
        };
        self.send_order(body).await.map(|_| ())
    }

    pub async fn set_fan(
        &self,
        printer_id: i64,
        speed_pct: u8,
        channel: FanChannel,
    ) -> Result<(), CloudError> {
        self.send_order(model::fan_order(printer_id, speed_pct, channel))
            .await
            .map(|_| ())
    }

    pub async fn set_speed_mode(
        &self,
        printer_id: i64,
        project_id: i64,
        mode: i32,
    ) -> Result<(), CloudError> {
        self.send_order(model::speed_mode_order(printer_id, project_id, mode))
            .await
            .map(|_| ())
    }

    pub async fn move_axis(
        &self,
        printer_id: i64,
        axis: MoveAxis,
        direction: MoveDirection,
        distance_mm: u32,
    ) -> Result<(), CloudError> {
        self.send_order(model::move_axis_order(
            printer_id,
            axis,
            direction,
            distance_mm,
        ))
        .await
        .map(|_| ())
    }

    pub async fn disengage_motors(&self, printer_id: i64) -> Result<(), CloudError> {
        self.send_order(model::disengage_motors_order(printer_id))
            .await
            .map(|_| ())
    }

    pub async fn set_drying(
        &self,
        printer_id: i64,
        box_id: i64,
        active: bool,
        target_temp: u32,
        duration_minutes: u32,
    ) -> Result<(), CloudError> {
        self.send_order(model::drying_order(
            printer_id,
            box_id,
            active,
            target_temp,
            duration_minutes,
        ))
        .await
        .map(|_| ())
    }

    pub async fn set_ace_slot(
        &self,
        printer_id: i64,
        box_id: i64,
        slot_index: u32,
        material: &str,
        color: [u8; 3],
    ) -> Result<(), CloudError> {
        self.send_order(model::ace_slot_order(
            printer_id, box_id, slot_index, material, color,
        ))
        .await
        .map(|_| ())
    }

    pub async fn set_ace_auto_feed(
        &self,
        printer_id: i64,
        box_id: i64,
        enabled: bool,
    ) -> Result<(), CloudError> {
        self.send_order(model::ace_auto_feed_order(printer_id, box_id, enabled))
            .await
            .map(|_| ())
    }

    pub async fn refresh_ace(&self, printer_id: i64) -> Result<(), CloudError> {
        self.send_order(model::ace_refresh_order(printer_id))
            .await
            .map(|_| ())
    }

    pub async fn feed_ace_filament(
        &self,
        printer_id: i64,
        box_id: i64,
        slot_index: i32,
        action: AceFeedAction,
    ) -> Result<(), CloudError> {
        self.send_order(model::ace_feed_order(
            printer_id, box_id, slot_index, action,
        ))
        .await
        .map(|_| ())
    }

    pub async fn set_ai_settings(
        &self,
        printer_id: i64,
        settings: AiSettingsInput,
    ) -> Result<(), CloudError> {
        self.send_order(model::ai_settings_order(printer_id, settings))
            .await
            .map(|_| ())
    }

    async fn send_light_type(
        &self,
        printer_id: i64,
        project_id: Option<i64>,
        on: bool,
        light_type: i32,
        brightness: u8,
    ) -> Result<(), CloudError> {
        let first = self
            .send_order(model::light_order(
                printer_id, project_id, on, light_type, brightness,
            ))
            .await;
        match first {
            // Some firmware rejects Shape J with a job id when idle -> fall back to Shape P.
            Err(CloudError::Refused(_)) if project_id.is_some() => self
                .send_order(model::light_order(
                    printer_id, None, on, light_type, brightness,
                ))
                .await
                .map(|_| ()),
            // Others require Shape J with project_id: 0 -> fall back to Shape J(0).
            Err(CloudError::Refused(_)) => self
                .send_order(model::light_order(
                    printer_id,
                    Some(0),
                    on,
                    light_type,
                    brightness,
                ))
                .await
                .map(|_| ()),
            other => other.map(|_| ()),
        }
    }

    pub async fn set_light(
        &self,
        printer_id: i64,
        project_id: Option<i64>,
        on: bool,
        light_type: Option<i32>,
        brightness: Option<u8>,
    ) -> Result<(), CloudError> {
        let bri = brightness.unwrap_or(100).min(100);
        if let Some(ty) = light_type {
            return self
                .send_light_type(printer_id, project_id, on, ty, bri)
                .await;
        }
        // When no specific channel is chosen, toggle VIDEO_LIGHT (1), BOX_LIGHT (2) and aux (3).
        let r1 = self
            .send_light_type(printer_id, project_id, on, 1, bri)
            .await;
        let r2 = self
            .send_light_type(printer_id, project_id, on, 2, bri)
            .await;
        let r3 = self
            .send_light_type(printer_id, project_id, on, 3, bri)
            .await;
        r1.or(r2).or(r3)
    }

    pub async fn rename_printer(&self, printer_id: i64, name: &str) -> Result<String, CloudError> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(CloudError::Refused("empty printer name".into()));
        }
        let body = json!({
            "id": printer_id.to_string(),
            "name": trimmed,
        });
        let data = self
            .call(Method::POST, "/work/printer/Info", &[], Some(body))
            .await?;
        Ok(data["name"].as_str().unwrap_or(trimmed).to_owned())
    }

    pub async fn update_printer_firmware(
        &self,
        printer_id: i64,
        current_version: &str,
    ) -> Result<(), CloudError> {
        let data = self
            .call(
                Method::GET,
                "/work/printer/update_version",
                &[
                    ("id", printer_id.to_string()),
                    ("target_version", current_version.trim().to_owned()),
                ],
                None,
            )
            .await?;
        if let Some(status) = model::int(&data["update_status"])
            && status != 1
        {
            return Err(CloudError::Refused(format!(
                "firmware update refused (status {status})"
            )));
        }
        Ok(())
    }

    pub async fn update_ace_firmware(
        &self,
        printer_id: i64,
        box_id: i64,
    ) -> Result<(), CloudError> {
        let body = json!({
            "id": printer_id,
            "box_id": box_id,
        });
        self.call(
            Method::POST,
            "/v2/printer/update_multi_color_box_version",
            &[],
            Some(body),
        )
        .await
        .map(|_| ())
    }

    pub async fn open_camera(&self, printer_id: i64) -> Result<CameraSession, CloudError> {
        let data = self
            .send_order(model::camera_open_order(printer_id))
            .await?;
        model::parse_camera_session(&data)
    }
}

/// The cloud's own words while it is still reading an uploaded file.
fn file_not_read_yet(msg: &str) -> bool {
    let m = msg.to_ascii_lowercase();
    m.contains("no slicer found") || m.contains("no file found")
}

fn is_auth_failure(code: Option<i64>, msg: &str) -> bool {
    let m = msg.to_ascii_lowercase();
    matches!(code, Some(401) | Some(403))
        || m.contains("token")
        || m.contains("login")
        || m.contains("unauthor")
}

/// Only HTTPS storage addresses (plain HTTP on loopback, for tests).
fn upload_address_ok(u: &str) -> bool {
    u.starts_with("https://")
        || u.starts_with("http://127.0.0.1:")
        || u.starts_with("http://localhost:")
}

fn net_error(e: reqwest::Error) -> CloudError {
    // `without_url` keeps query strings (pre-signed addresses) out of messages.
    CloudError::Network(e.without_url().to_string())
}

fn short(s: &str) -> String {
    s.chars().take(120).collect()
}

/// The profile call only fails for a valid address when the token is no good, except
/// when the server itself is down (`HTTP 5xx`): that must not sign the user out.
fn profile_error(e: CloudError) -> CloudError {
    match e {
        CloudError::Refused(m) if !m.starts_with("HTTP ") => CloudError::Expired,
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_server_down_does_not_look_like_an_expired_sign_in() {
        let down = profile_error(CloudError::Refused("HTTP 502".into()));
        assert!(matches!(down, CloudError::Refused(_)));
        let refused = profile_error(CloudError::Refused("user not found".into()));
        assert!(matches!(refused, CloudError::Expired));
    }
}
