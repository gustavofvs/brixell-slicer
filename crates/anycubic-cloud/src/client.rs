//! HTTP calls to the Anycubic Cloud.

use crate::actions::{self, PrinterAction};
use crate::live::{self, LiveStatus};
use crate::model::{
    self, CloudJob, CloudPrinter, CloudUser, JobControl, PrinterDetail, SlotMapping,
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

    /// Checks the token and says whose account it is.
    pub async fn user(&self) -> Result<CloudUser, CloudError> {
        let data = self
            .call(Method::GET, "/user/profile/userInfo", &[], None)
            .await
            .map_err(|e| match e {
                CloudError::Refused(_) => CloudError::Expired,
                other => other,
            })?;
        model::parse_user(&data)
    }

    pub async fn printers(&self) -> Result<Vec<CloudPrinter>, CloudError> {
        let data = self
            .call(Method::GET, "/work/printer/getPrinters", &[], None)
            .await?;
        Ok(model::parse_printers(&data))
    }

    /// Printer with its ACE boxes and slots.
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
        Ok(PrinterDetail {
            ace: model::parse_ace(&data),
            printer,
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
    ) -> Result<String, CloudError> {
        let body = model::start_order(printer_id, file_id, file_name, mapping, delete_after);
        // The cloud reads an uploaded file for some seconds and refuses the order
        // meanwhile ("No slicer found" or "No file found"): keep asking.
        for attempt in 0..self.read_attempts {
            if attempt > 0 {
                tokio::time::sleep(self.read_poll).await;
            }
            match self
                .call(
                    Method::POST,
                    "/work/operation/sendOrder",
                    &[],
                    Some(body.clone()),
                )
                .await
            {
                Ok(data) => return Ok(data["msgid"].as_str().unwrap_or_default().to_owned()),
                Err(CloudError::Refused(m)) if file_not_read_yet(&m) => {}
                Err(e) => return Err(e),
            }
        }
        Err(CloudError::Invalid(Problem::FileNotRead))
    }

    /// Uploads, checks the slots and starts the print in one go.
    pub async fn send_print(
        &self,
        printer_id: i64,
        file_name: &str,
        bytes: Vec<u8>,
        filaments: usize,
        mapping: &[SlotMapping],
    ) -> Result<String, CloudError> {
        let detail = self.printer_detail(printer_id).await?;
        if !detail.printer.online {
            return Err(CloudError::Invalid(Problem::Offline));
        }
        if detail.printer.busy {
            return Err(CloudError::Invalid(Problem::Busy));
        }
        model::check_mapping(&detail, filaments, mapping)?;
        let bytes = crate::prepare::prepare_gcode(bytes, mapping);
        let file_id = self.upload_gcode(file_name, bytes, true).await?;
        self.start_print(printer_id, file_id, file_name, mapping, true)
            .await
    }

    /// Recent jobs of this printer, newest first, as the cloud sends them.
    async fn projects(&self, printer_id: i64) -> Result<Vec<Value>, CloudError> {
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
        Ok(data
            .as_array()
            .into_iter()
            .flatten()
            .filter(|p| {
                let id = model::int(&p["printer_id"]).unwrap_or_default();
                id == printer_id || id == 0
            })
            .cloned()
            .collect())
    }

    /// Most recent job of this printer, if any.
    pub async fn current_job(&self, printer_id: i64) -> Result<Option<CloudJob>, CloudError> {
        Ok(self
            .projects(printer_id)
            .await?
            .iter()
            .find_map(model::parse_job))
    }

    /// Everything the printer panel shows, in three calls: the printer, its
    /// recent jobs and the details of the newest job.
    pub async fn live(&self, printer_id: i64) -> Result<LiveStatus, CloudError> {
        let info = self
            .call(
                Method::GET,
                "/v2/printer/info",
                &[("id", printer_id.to_string())],
                None,
            )
            .await?;
        let printer = model::parse_printer(&info)
            .ok_or_else(|| CloudError::Parse("printer without id".into()))?;
        let mut temps = live::parse_temps(&info);
        let projects = self.projects(printer_id).await?;
        let newest = projects.iter().find(|p| model::parse_job(p).is_some());
        let job = match newest {
            Some(p) => {
                let id = model::int(&p["id"]).unwrap_or_default();
                // Limits, speed modes and targets; the panel still works without them.
                let extra = self
                    .call(
                        Method::GET,
                        "/v2/project/info",
                        &[("id", id.to_string())],
                        None,
                    )
                    .await
                    .unwrap_or(Value::Null);
                live::merge_job_temps(&mut temps, &extra, &live::job_settings(p));
                live::parse_live_job(p, &extra)
            }
            None => None,
        };
        let recent = projects
            .iter()
            .filter_map(model::parse_job)
            .filter(|j| {
                job.as_ref()
                    .is_none_or(|cur| cur.job.project_id != j.project_id)
            })
            .take(10)
            .collect();
        Ok(LiveStatus {
            device: live::parse_device(&info),
            ace: live::parse_ace_units(&info),
            printer,
            temps,
            job,
            recent,
        })
    }

    /// Sends one order of the printer panel. Moves are refused while printing.
    pub async fn act(&self, printer_id: i64, action: &PrinterAction) -> Result<(), CloudError> {
        let body = actions::action_order(printer_id, action)?;
        if action.moves() {
            let detail = self.printer_detail(printer_id).await?;
            if detail.printer.busy {
                return Err(CloudError::Invalid(Problem::PrintingNow));
            }
        }
        self.call(Method::POST, "/work/operation/sendOrder", &[], Some(body))
            .await
            .map(|_| ())
    }

    /// Thumbnail of a job as a `data:` address, only from the cloud's own storage.
    pub async fn image(&self, url: &str) -> Result<String, CloudError> {
        if !image_address_ok(url) {
            return Err(CloudError::Invalid(Problem::BadImage));
        }
        let resp = self.http.get(url).send().await.map_err(net_error)?;
        if !resp.status().is_success() {
            return Err(CloudError::Refused(format!(
                "HTTP {}",
                resp.status().as_u16()
            )));
        }
        let kind = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .filter(|v| v.starts_with("image/"))
            .unwrap_or("image/png")
            .to_owned();
        let bytes = resp.bytes().await.map_err(net_error)?;
        if bytes.len() > MAX_IMAGE_BYTES {
            return Err(CloudError::Invalid(Problem::BadImage));
        }
        Ok(format!("data:{kind};base64,{}", base64(&bytes)))
    }

    pub async fn control(
        &self,
        printer_id: i64,
        project_id: i64,
        control: JobControl,
    ) -> Result<(), CloudError> {
        self.call(
            Method::POST,
            "/work/operation/sendOrder",
            &[],
            Some(model::control_order(printer_id, project_id, control)),
        )
        .await
        .map(|_| ())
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

fn base64(bytes: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (u32::from(chunk[0]) << 16)
            | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8)
            | u32::from(*chunk.get(2).unwrap_or(&0));
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ABC[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;

/// Thumbnails come from Anycubic's storage on Amazon S3 or its own domains.
fn image_address_ok(u: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(u) else {
        return false;
    };
    let host = url.host_str().unwrap_or_default();
    url.scheme() == "https"
        && (host.ends_with(".amazonaws.com")
            || host == "anycubic.com"
            || host.ends_with(".anycubic.com"))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_is_standard() {
        assert_eq!(base64(b"Man"), "TWFu");
        assert_eq!(base64(b"Ma"), "TWE=");
        assert_eq!(base64(b"M"), "TQ==");
        assert_eq!(base64(b""), "");
    }

    #[test]
    fn images_only_from_anycubic_storage() {
        assert!(image_address_ok(
            "https://workbentch.s3.us-east-2.amazonaws.com/file/a.png"
        ));
        assert!(image_address_ok("https://cdn.anycubic.com/a.png"));
        assert!(!image_address_ok(
            "http://workbentch.s3.us-east-2.amazonaws.com/a.png"
        ));
        assert!(!image_address_ok("https://evil.example/a.png"));
        assert!(!image_address_ok("https://anycubic.com.evil.example/a.png"));
        assert!(!image_address_ok("not a url"));
    }
}
