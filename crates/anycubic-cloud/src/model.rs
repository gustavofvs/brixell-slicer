//! What the app needs from the cloud answers, read loosely: the cloud adds
//! and renames fields between versions, so every field is optional and
//! numbers may come as text.

use crate::{CloudError, Problem};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::borrow::Cow;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudUser {
    pub id: i64,
    pub email: Option<String>,
    pub nickname: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudPrinter {
    pub id: i64,
    pub name: String,
    /// Model name, for example "Anycubic Kobra 4".
    pub model: String,
    pub online: bool,
    pub busy: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AceSlot {
    /// Slot across every ACE box: box 0 has 0..=3, box 1 has 4..=7.
    pub index: u32,
    pub material: String,
    pub color: [u8; 3],
    /// Filament is in the slot.
    pub loaded: bool,
    /// Material and colour came from the spool's RFID tag.
    pub rfid: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DryingStatus {
    pub active: bool,
    pub target_temp: u32,
    pub duration_minutes: u32,
    pub remaining_minutes: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AceBox {
    pub id: i64,
    pub name: Option<String>,
    pub temp: Option<i32>,
    pub humidity: Option<i32>,
    /// 0-based slot currently feeding within this box, if any.
    pub loaded_slot: Option<i32>,
    pub auto_feed: Option<bool>,
    pub drying: Option<DryingStatus>,
    pub slots: Vec<AceSlot>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Temperatures {
    pub nozzle: Option<i32>,
    pub target_nozzle: Option<i32>,
    pub bed: Option<i32>,
    pub target_bed: Option<i32>,
    pub nozzle_limit: Option<[i32; 2]>,
    pub bed_limit: Option<[i32; 2]>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterFeatures {
    pub auto_leveling: Option<bool>,
    pub timelapse: Option<bool>,
    pub vibration_compensation: Option<bool>,
    pub flow_calibration: Option<bool>,
    pub camera: Option<bool>,
    pub axis_move: Option<bool>,
    pub light: Option<bool>,
    pub light_types: Vec<i32>,
    pub ai_detection: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AceFirmwareInfo {
    pub box_id: i64,
    pub name: String,
    pub version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub firmware: Option<String>,
    pub latest_firmware: Option<String>,
    pub firmware_update_available: bool,
    pub print_count: Option<u64>,
    pub total_print_time: Option<String>,
    pub material_used: Option<String>,
    pub nozzle_diameter: Option<f64>,
    pub build_volume: Option<[f64; 3]>,
    pub mac: Option<String>,
    pub serial: Option<String>,
    pub ace_firmware: Vec<AceFirmwareInfo>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterDetail {
    pub printer: CloudPrinter,
    pub ace: Vec<AceBox>,
    pub temperatures: Temperatures,
    pub device: DeviceInfo,
    pub features: PrinterFeatures,
}

impl PrinterDetail {
    pub fn has_ace(&self) -> bool {
        !self.ace.is_empty()
    }

    pub fn slot(&self, index: u32) -> Option<&AceSlot> {
        self.ace
            .iter()
            .flat_map(|b| &b.slots)
            .find(|s| s.index == index)
    }
}

/// Optional pre-print checks sent with a cloud print order.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PrintOptions {
    pub auto_leveling: bool,
    pub timelapse: bool,
    pub vibration_compensation: bool,
    pub flow_calibration: bool,
}

/// Which ACE slot feeds each filament of the G-code.
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotMapping {
    /// Filament number in the G-code, from 0 (T0, T1, ...).
    pub filament: u32,
    /// ACE slot, from 0.
    pub slot: u32,
    pub material: String,
    pub color: [u8; 3],
    /// Grams of this filament the print uses.
    pub grams: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum JobState {
    Printing,
    Paused,
    Finished,
    Cancelled,
    /// Downloading, checking the file, heating or levelling.
    Preparing,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeedModeOption {
    pub mode: i32,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudJob {
    pub project_id: i64,
    pub printer_id: i64,
    pub name: String,
    pub state: JobState,
    /// Raw `print_status`: the cloud uses values without a public meaning for
    /// some steps before the print, and the app tells them apart by temperature.
    pub status_code: Option<i64>,
    /// 0 to 100.
    pub progress: u8,
    pub remaining_minutes: Option<u32>,
    pub elapsed_minutes: Option<u32>,
    pub current_layer: Option<u32>,
    pub total_layers: Option<u32>,
    pub layer_height: Option<f64>,
    pub total_time: Option<String>,
    pub filament_used_mm: Option<u64>,
    pub fan_speed: Option<u8>,
    pub target_nozzle_temp: Option<i32>,
    pub target_bed_temp: Option<i32>,
    pub speed_mode: Option<i32>,
    pub speed_modes: Vec<SpeedModeOption>,
    pub reason: Option<String>,
    pub image_url: Option<String>,
}

/// Short-lived Agora RTC session returned by order `1001`.
/// Secrets are redacted from `Debug` output.
#[derive(Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraSession {
    pub app_id: String,
    pub channel: String,
    pub rtc_token: String,
    pub client_uid: u64,
    pub publisher_uid: Option<u64>,
    pub encryption_mode: Option<String>,
    pub encryption_key: Option<String>,
    pub encryption_kdf_salt: Option<String>,
}

impl std::fmt::Debug for CameraSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CameraSession")
            .field("channel", &self.channel)
            .field("client_uid", &self.client_uid)
            .field("publisher_uid", &self.publisher_uid)
            .field("encryption_mode", &self.encryption_mode)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum JobControl {
    Pause,
    Resume,
    Stop,
}

impl JobControl {
    pub(crate) fn order_id(self) -> i64 {
        match self {
            Self::Pause => ORDER_PAUSE,
            Self::Resume => ORDER_RESUME,
            Self::Stop => ORDER_STOP,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MoveAxis {
    X,
    Y,
    Z,
    Xy,
}

impl MoveAxis {
    fn code(self) -> i32 {
        match self {
            Self::X => 1,
            Self::Y => 2,
            Self::Z => 3,
            Self::Xy => 4,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MoveDirection {
    Negative,
    Positive,
    Home,
}

impl MoveDirection {
    fn code(self) -> i32 {
        match self {
            Self::Negative => 0,
            Self::Positive => 1,
            Self::Home => 2,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FanChannel {
    Part,
    Aux,
    Box,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AceFeedAction {
    Feed,
    Retract,
    Finish,
}

impl AceFeedAction {
    fn code(self) -> i32 {
        match self {
            Self::Feed => 1,
            Self::Retract => 2,
            Self::Finish => 3,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSettingsInput {
    pub enabled: bool,
    pub sensitivity: u8,
    pub notice_mode: u8,
}

pub(crate) const ORDER_START: i64 = 1;
const ORDER_PAUSE: i64 = 2;
const ORDER_RESUME: i64 = 3;
const ORDER_STOP: i64 = 4;
const ORDER_PRINT_SETTINGS: i64 = 6;
const ORDER_MOVE_AXIS: &str = "201";
const ORDER_CAMERA_OPEN: &str = "1001";
const ORDER_ACE_REFRESH: i64 = 1206;
const ORDER_ACE_DRY: i64 = 1207;
const ORDER_ACE_FEED: i64 = 1208;
const ORDER_ACE_SET_SLOT: i64 = 1211;
const ORDER_ACE_AUTO_FEED: i64 = 1212;
const ORDER_DISENGAGE_MOTORS: &str = "1213";
const ORDER_SET_TEMPERATURE: &str = "1216";
const ORDER_SET_FAN: &str = "1221";
const ORDER_SET_LIGHT_INT: i64 = 1233;
const ORDER_SET_LIGHT_STR: &str = "1233";
const ORDER_AI_SETTINGS: &str = "1243";

// ---- loose readers -------------------------------------------------------

pub(crate) fn int(v: &Value) -> Option<i64> {
    match v {
        Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)),
        Value::String(s) => s.trim().parse().ok(),
        Value::Bool(b) => Some(i64::from(*b)),
        _ => None,
    }
}

fn float(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

fn text(v: &Value) -> Option<String> {
    match v {
        Value::String(s) if !s.trim().is_empty() => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn color(v: &Value) -> [u8; 3] {
    let part = |i: usize| v.get(i).and_then(int).map_or(0, |n| n.clamp(0, 255) as u8);
    [part(0), part(1), part(2)]
}

fn temp_pair(v: &Value) -> Option<[i32; 2]> {
    let arr = v.as_array()?;
    if arr.len() != 2 {
        return None;
    }
    let lo = int(&arr[0])? as i32;
    let hi = int(&arr[1])? as i32;
    Some([lo, hi])
}

fn embedded_object(v: &Value) -> Option<Cow<'_, Value>> {
    match v {
        Value::Object(_) => Some(Cow::Borrowed(v)),
        Value::String(s) if !s.trim().is_empty() => serde_json::from_str::<Value>(s)
            .ok()
            .filter(Value::is_object)
            .map(Cow::Owned),
        _ => None,
    }
}

fn safe_image_url(v: &Value) -> Option<String> {
    let s = text(v)?;
    let trimmed = s.trim();
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        Some(trimmed.to_owned())
    } else {
        None
    }
}

pub(crate) fn parse_user(data: &Value) -> Result<CloudUser, CloudError> {
    let id = int(&data["id"]).ok_or(CloudError::Expired)?;
    Ok(CloudUser {
        id,
        email: text(&data["user_email"]),
        nickname: text(&data["nickname"]),
    })
}

pub(crate) fn parse_printer(data: &Value) -> Option<CloudPrinter> {
    let id = int(&data["id"])?;
    let model = text(&data["model"])
        .or_else(|| text(&data["machine_name"]))
        .unwrap_or_default();
    Some(CloudPrinter {
        id,
        name: text(&data["name"]).unwrap_or_else(|| model.clone()),
        model,
        online: int(&data["device_status"]) == Some(1),
        busy: int(&data["is_printing"]) == Some(2),
    })
}

pub(crate) fn parse_printers(data: &Value) -> Vec<CloudPrinter> {
    data.as_array()
        .map(|a| a.iter().filter_map(parse_printer).collect())
        .unwrap_or_default()
}

pub(crate) fn parse_temperatures(data: &Value) -> Temperatures {
    let param = &data["parameter"];
    let free = &data["free_temp_limit"];
    let print = &data["temp_limit"];
    let nozzle_limit =
        temp_pair(&free["nozzle_temp_limit"]).or_else(|| temp_pair(&print["nozzle_temp_limit"]));
    let bed_limit =
        temp_pair(&free["hotbed_temp_limit"]).or_else(|| temp_pair(&print["hotbed_temp_limit"]));
    let target_nozzle = int(&param["target_nozzle_temp"])
        .or_else(|| int(&data["multi_color_box"]["target_nozzle_temp"]))
        .map(|n| n as i32);
    let target_bed = int(&param["target_hotbed_temp"]).map(|n| n as i32);
    Temperatures {
        nozzle: int(&param["curr_nozzle_temp"]).map(|n| n as i32),
        target_nozzle,
        bed: int(&param["curr_hotbed_temp"]).map(|n| n as i32),
        target_bed,
        nozzle_limit,
        bed_limit,
    }
}

pub(crate) fn parse_features(data: &Value) -> PrinterFeatures {
    let mut f = PrinterFeatures::default();
    if let Some(ids) = data["type_function_ids"].as_array() {
        for raw in ids {
            match int(raw) {
                Some(13) => f.axis_move = Some(true),
                Some(22) => f.camera = Some(true),
                Some(36) => f.ai_detection = Some(true),
                Some(37) => f.auto_leveling = Some(true),
                Some(38) => f.vibration_compensation = Some(true),
                Some(39) => f.timelapse = Some(true),
                Some(40) => {
                    f.light = Some(true);
                    if !f.light_types.contains(&1) {
                        f.light_types.push(1);
                    }
                }
                Some(41) => {
                    f.light = Some(true);
                    if !f.light_types.contains(&2) {
                        f.light_types.push(2);
                    }
                }
                _ => {}
            }
        }
    }
    if let Some(items) = data["features"].as_array() {
        for item in items {
            let Some(name) = item["name"].as_str() else {
                continue;
            };
            let Some(val) = item["value"].as_bool() else {
                continue;
            };
            match name {
                "auto_leveling_support" => f.auto_leveling = Some(val),
                "camera_timelapse_support" => f.timelapse = Some(val),
                "vibration_compensation_support" => f.vibration_compensation = Some(val),
                "flow_calibration_support" => f.flow_calibration = Some(val),
                "shengwang_rtc_support" => f.camera = Some(val),
                "fod_support" => f.ai_detection = Some(val),
                _ => {}
            }
        }
    }
    f.light_types.sort_unstable();
    f
}

pub(crate) fn parse_device_info(data: &Value) -> DeviceInfo {
    let base = &data["base"];
    let version = &data["version"];
    let md = &data["machine_data"];

    let firmware = text(&version["firmware_version"]).or_else(|| text(&base["firmware_version"]));
    let latest_firmware = text(&version["target_version"]);
    let firmware_update_available = int(&version["need_update"]) == Some(1);

    let build_volume = match (
        float(&md["size_x"]),
        float(&md["size_y"]),
        float(&md["size_z"]),
    ) {
        (Some(x), Some(y), Some(z)) if x > 0.0 && y > 0.0 && z > 0.0 => Some([x, y, z]),
        _ => None,
    };

    let ace_firmware = data["multi_color_box_version"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .enumerate()
                .map(|(idx, v)| AceFirmwareInfo {
                    box_id: int(&v["box_id"]).unwrap_or(idx as i64),
                    name: text(&v["box_name"]).unwrap_or_else(|| format!("ACE {}", idx + 1)),
                    version: text(&v["firmware_version"]).unwrap_or_default(),
                    latest_version: text(&v["target_version"]),
                    update_available: int(&v["need_update"]) == Some(1),
                })
                .collect()
        })
        .unwrap_or_default();

    DeviceInfo {
        firmware,
        latest_firmware,
        firmware_update_available,
        print_count: int(&base["print_count"])
            .filter(|n| *n >= 0)
            .map(|n| n as u64),
        total_print_time: text(&base["print_totaltime"]),
        material_used: text(&base["material_used"]),
        nozzle_diameter: float(&data["nozzle_diameter"]).filter(|n| *n > 0.0),
        build_volume,
        mac: text(&base["machine_mac"]),
        serial: text(&base["description"]),
        ace_firmware,
    }
}

fn parse_drying(v: &Value) -> Option<DryingStatus> {
    if !v.is_object() {
        return None;
    }
    let active = int(&v["status"]) == Some(1);
    let target_temp = int(&v["target_temp"]).unwrap_or(0).max(0) as u32;
    let duration_minutes = int(&v["duration"]).unwrap_or(0).max(0) as u32;
    let remaining_minutes = int(&v["remain_time"]).unwrap_or(0).max(0) as u32;
    Some(DryingStatus {
        active,
        target_temp,
        duration_minutes,
        remaining_minutes,
    })
}

/// `multi_color_box` comes as a list of boxes, or one box on older firmware.
pub(crate) fn parse_ace(data: &Value) -> Vec<AceBox> {
    let boxes: Vec<&Value> = match &data["multi_color_box"] {
        Value::Array(a) => a.iter().collect(),
        v @ Value::Object(_) => vec![v],
        _ => Vec::new(),
    };
    boxes
        .into_iter()
        .enumerate()
        .map(|(pos, b)| {
            let id = int(&b["id"]).unwrap_or(pos as i64);
            let base = pos as u32 * 4;
            let slots = b["slots"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .enumerate()
                        .map(|(i, s)| {
                            let local = int(&s["index"]).map_or(i as u32, |n| n.max(0) as u32);
                            AceSlot {
                                index: base + local,
                                material: text(&s["type"]).unwrap_or_default(),
                                color: color(&s["color"]),
                                loaded: int(&s["status"]) == Some(5),
                                rfid: int(&s["edit_status"]) == Some(0),
                            }
                        })
                        .collect()
                })
                .unwrap_or_default();
            let loaded_slot = int(&b["loaded_slot"]).filter(|n| *n >= 0).map(|n| n as i32);
            let auto_feed = match b.get("auto_feed") {
                Some(Value::Null) | None => None,
                Some(v) => int(v).map(|n| n != 0),
            };
            AceBox {
                id,
                name: text(&b["name"]),
                temp: int(&b["temp"]).filter(|n| *n > 0).map(|n| n as i32),
                humidity: int(&b["humidity"]).filter(|n| *n > 0).map(|n| n as i32),
                loaded_slot,
                auto_feed,
                drying: parse_drying(&b["drying_status"]),
                slots,
            }
        })
        .collect()
}

pub(crate) fn apply_ace_names(boxes: &mut [AceBox], firmware: &[AceFirmwareInfo]) {
    for (pos, b) in boxes.iter_mut().enumerate() {
        if b.name.is_some() {
            continue;
        }
        let found = firmware
            .iter()
            .find(|fw| fw.box_id == b.id)
            .or_else(|| firmware.get(pos));
        if let Some(fw) = found {
            b.name = Some(fw.name.clone());
        }
    }
}

pub(crate) fn parse_job(data: &Value) -> Option<CloudJob> {
    let project_id = int(&data["id"])?;
    let status_code = int(&data["print_status"]);
    let paused = int(&data["pause"]).is_some_and(|p| p != 0);
    let state = match status_code {
        Some(1) if paused => JobState::Paused,
        Some(1) => JobState::Printing,
        Some(2) => JobState::Finished,
        Some(3) => JobState::Cancelled,
        Some(4..=9) => JobState::Preparing,
        _ => JobState::Unknown,
    };
    let minutes = |k: &str| int(&data[k]).filter(|n| *n >= 0).map(|n| n as u32);
    let name = text(&data["gcode_name"])
        .unwrap_or_default()
        .trim_end_matches(".gcode")
        .to_owned();

    let settings = embedded_object(&data["settings"]);
    let slice_param = embedded_object(&data["slice_param"]);

    let current_layer = settings
        .as_deref()
        .and_then(|s| int(&s["curr_layer"]))
        .filter(|n| *n >= 0)
        .map(|n| n as u32);
    let total_layers = settings
        .as_deref()
        .and_then(|s| int(&s["total_layers"]))
        .filter(|n| *n > 0)
        .map(|n| n as u32);
    let filament_used_mm = settings
        .as_deref()
        .and_then(|s| int(&s["supplies_usage"]))
        .filter(|n| *n >= 0)
        .map(|n| n as u64);
    let layer_height = slice_param
        .as_deref()
        .and_then(|s| float(&s["layer_height"]))
        .filter(|n| *n > 0.0);

    let reason = match &data["reason"] {
        Value::String(s) if !s.trim().is_empty() && s.trim() != "0" => Some(s.trim().to_owned()),
        _ => None,
    };

    Some(CloudJob {
        project_id,
        printer_id: int(&data["printer_id"]).unwrap_or_default(),
        name,
        state,
        status_code,
        progress: int(&data["progress"]).map_or(0, |p| p.clamp(0, 100) as u8),
        remaining_minutes: minutes("remain_time"),
        elapsed_minutes: minutes("print_time"),
        current_layer,
        total_layers,
        layer_height,
        total_time: text(&data["total_time"]),
        filament_used_mm,
        fan_speed: None,
        target_nozzle_temp: None,
        target_bed_temp: None,
        speed_mode: None,
        speed_modes: Vec::new(),
        reason,
        image_url: safe_image_url(&data["img"]),
    })
}

/// Merges `/v2/project/info` fields into a `CloudJob`.
pub(crate) fn parse_job_detail(job: &mut CloudJob, data: &Value) {
    if let Some(z) = float(&data["z_thick"]).filter(|n| *n > 0.0) {
        job.layer_height = Some(z);
    }
    if let Some(mode) = int(&data["print_speed_mode"]) {
        job.speed_mode = Some(mode as i32);
    }
    if let Some(fan) = int(&data["fan_speed_pct"]).filter(|n| (0..=100).contains(n)) {
        job.fan_speed = Some(fan as u8);
    }
    let temp = &data["temp"];
    if let Some(nozzle) = int(&temp["target_nozzle_temp"]).filter(|n| *n >= 0) {
        job.target_nozzle_temp = Some(nozzle as i32);
    }
    if let Some(bed) = int(&temp["target_hotbed_temp"]).filter(|n| *n >= 0) {
        job.target_bed_temp = Some(bed as i32);
    }
    if let Some(modes) = data["print_speed_model_des"].as_array() {
        let parsed: Vec<SpeedModeOption> = modes
            .iter()
            .filter_map(|m| {
                Some(SpeedModeOption {
                    mode: int(&m["print_speed_mode"])? as i32,
                    title: text(&m["title"])?,
                })
            })
            .collect();
        if !parsed.is_empty() {
            job.speed_modes = parsed;
        }
    }
}

pub(crate) fn parse_camera_session(data: &Value) -> Result<CameraSession, CloudError> {
    let sw = &data["shengwang"];
    if !sw.is_object() {
        return Err(CloudError::Invalid(Problem::CameraUnavailable));
    }
    let app_id = text(&sw["appid"]).ok_or(CloudError::Invalid(Problem::CameraUnavailable))?;
    let channel = text(&sw["channel"]).ok_or(CloudError::Invalid(Problem::CameraUnavailable))?;
    let rtc_token =
        text(&sw["rtc_token"]).ok_or(CloudError::Invalid(Problem::CameraUnavailable))?;
    let client_uid = int(&sw["client_uid"])
        .filter(|n| *n >= 0)
        .map(|n| n as u64)
        .unwrap_or(0);
    let publisher_uid = int(&data["shengwang_device"]["uid"])
        .or_else(|| int(&sw["uid"]))
        .filter(|n| *n >= 0)
        .map(|n| n as u64);
    Ok(CameraSession {
        app_id,
        channel,
        rtc_token,
        client_uid,
        publisher_uid,
        encryption_mode: text(&sw["encryption_mode"]),
        encryption_key: text(&sw["encryption_key"]),
        encryption_kdf_salt: text(&sw["encryption_kdf_salt"]),
    })
}

// ---- request bodies ------------------------------------------------------

/// Body of the "start print" order for a file already in the cloud.
pub(crate) fn start_order(
    printer_id: i64,
    file_id: i64,
    file_name: &str,
    mapping: &[SlotMapping],
    delete_after: bool,
    options: PrintOptions,
) -> Value {
    let ams_info = if mapping.is_empty() {
        Value::Null
    } else {
        let mut sorted: Vec<&SlotMapping> = mapping.iter().collect();
        sorted.sort_by_key(|m| m.filament);
        json!({
            "use_ams": true,
            "ams_box_mapping": sorted.iter().map(|m| json!({
                "paint_index": m.filament,
                "ams_index": m.slot,
                "paint_color": m.color,
                "ams_color": m.color,
                "material_type": m.material,
                "filament_used": (m.grams * 100.0).round() / 100.0,
            })).collect::<Vec<_>>(),
        })
    };
    let mut task_settings = json!({
        "ai_detect": 0,
        "camera_timelapse": i32::from(options.timelapse),
    });
    if let Some(obj) = task_settings.as_object_mut() {
        if options.auto_leveling {
            obj.insert("auto_leveling".into(), json!(1));
        }
        if options.vibration_compensation {
            obj.insert("vibration_compensation".into(), json!(1));
        }
        if options.flow_calibration {
            obj.insert("flow_calibration".into(), json!(1));
        }
    }
    json!({
        "order_id": ORDER_START,
        "printer_id": printer_id,
        "project_id": 0,
        "data": {
            "file_id": file_id,
            "file_key": "",
            "file_name": file_name,
            "filetype": 0,
            "is_delete_file": i32::from(delete_after),
            "project_type": 1,
            "template_id": 0,
            "matrix": "",
            "hollow_param": null,
            "punching_param": null,
            "slice_param": null,
            "slice_size": null,
            "task_settings": task_settings,
        },
        "ams_info": ams_info,
        "settings": null,
    })
}

pub(crate) fn control_order(printer_id: i64, project_id: i64, control: JobControl) -> Value {
    json!({
        "order_id": control.order_id(),
        "printer_id": printer_id,
        "project_id": project_id,
        "data": null,
        "ams_info": null,
        "settings": null,
    })
}

/// Shape P: `order_id` as string, no `project_id`.
pub(crate) fn temperature_order(
    printer_id: i64,
    nozzle: Option<i32>,
    bed: Option<i32>,
) -> Option<Value> {
    let (kind, n, b) = match (nozzle, bed) {
        (Some(n), Some(b)) => (2, n.clamp(0, 320), b.clamp(0, 120)),
        (Some(n), None) => (0, n.clamp(0, 320), 0),
        (None, Some(b)) => (1, 0, b.clamp(0, 120)),
        (None, None) => return None,
    };
    Some(json!({
        "order_id": ORDER_SET_TEMPERATURE,
        "printer_id": printer_id,
        "data": {
            "type": kind,
            "target_nozzle_temp": n,
            "target_hotbed_temp": b,
        },
    }))
}

/// Shape P: `order_id` as string, no `project_id`, exactly one fan key.
pub(crate) fn fan_order(printer_id: i64, speed_pct: u8, channel: FanChannel) -> Value {
    let val = speed_pct.min(100);
    let data = match channel {
        FanChannel::Part => json!({ "fan_speed_pct": val }),
        FanChannel::Aux => json!({ "aux_fan_speed_pct": val }),
        FanChannel::Box => json!({ "box_fan_level": val }),
    };
    json!({
        "order_id": ORDER_SET_FAN,
        "printer_id": printer_id,
        "data": data,
    })
}

/// Shape J: speed mode for an active print job.
pub(crate) fn speed_mode_order(printer_id: i64, project_id: i64, mode: i32) -> Value {
    json!({
        "order_id": ORDER_PRINT_SETTINGS,
        "printer_id": printer_id,
        "project_id": project_id,
        "data": {
            "settings": { "print_speed_mode": mode },
        },
    })
}

/// Shape P: `order_id` as string, no `project_id`.
pub(crate) fn move_axis_order(
    printer_id: i64,
    axis: MoveAxis,
    direction: MoveDirection,
    distance_mm: u32,
) -> Value {
    let distance = match direction {
        MoveDirection::Home => 0,
        _ => distance_mm.clamp(1, 100),
    };
    json!({
        "order_id": ORDER_MOVE_AXIS,
        "printer_id": printer_id,
        "data": {
            "axis": axis.code(),
            "move_type": direction.code(),
            "distance": distance,
        },
    })
}

/// Shape P: `order_id` as string, no `project_id`, `data: null`.
pub(crate) fn disengage_motors_order(printer_id: i64) -> Value {
    json!({
        "order_id": ORDER_DISENGAGE_MOTORS,
        "printer_id": printer_id,
        "data": null,
    })
}

/// Shape J: start or stop filament drying on an ACE unit.
pub(crate) fn drying_order(
    printer_id: i64,
    box_id: i64,
    active: bool,
    target_temp: u32,
    duration_minutes: u32,
) -> Value {
    let duration = if active {
        duration_minutes.clamp(1, 1440)
    } else {
        0
    };
    json!({
        "order_id": ORDER_ACE_DRY,
        "printer_id": printer_id,
        "project_id": 0,
        "data": {
            "multi_color_box": [{
                "id": box_id,
                "drying_status": {
                    "status": i32::from(active),
                    "target_temp": target_temp.clamp(35, 65),
                    "duration": duration,
                    "remain_time": null,
                },
            }],
        },
    })
}

/// Shape J: set material and RGB color of an ACE slot.
pub(crate) fn ace_slot_order(
    printer_id: i64,
    box_id: i64,
    slot_index: u32,
    material: &str,
    rgb: [u8; 3],
) -> Value {
    json!({
        "order_id": ORDER_ACE_SET_SLOT,
        "printer_id": printer_id,
        "project_id": 0,
        "data": {
            "multi_color_box": [{
                "id": box_id,
                "slots": [{
                    "index": slot_index,
                    "color": rgb,
                    "type": material,
                }],
            }],
        },
    })
}

/// Shape J: toggle run-out auto-feed on an ACE unit.
pub(crate) fn ace_auto_feed_order(printer_id: i64, box_id: i64, enabled: bool) -> Value {
    json!({
        "order_id": ORDER_ACE_AUTO_FEED,
        "printer_id": printer_id,
        "project_id": 0,
        "data": {
            "multi_color_box": [{
                "id": box_id,
                "auto_feed": i32::from(enabled),
            }],
        },
    })
}

/// Shape B: ask ACE units to refresh spool/RFID sensors.
pub(crate) fn ace_refresh_order(printer_id: i64) -> Value {
    json!({
        "order_id": ORDER_ACE_REFRESH,
        "printer_id": printer_id,
        "project_id": 0,
    })
}

/// Shape J: feed, retract, or finish feeding filament on an ACE unit.
pub(crate) fn ace_feed_order(
    printer_id: i64,
    box_id: i64,
    slot_index: i32,
    action: AceFeedAction,
) -> Value {
    let slot = match action {
        AceFeedAction::Retract => -1,
        AceFeedAction::Feed | AceFeedAction::Finish => slot_index.max(0),
    };
    json!({
        "order_id": ORDER_ACE_FEED,
        "printer_id": printer_id,
        "project_id": 0,
        "data": {
            "multi_color_box": [{
                "id": box_id,
                "feed_status": {
                    "slot_index": slot,
                    "type": action.code(),
                },
            }],
        },
    })
}

/// Shape P: update AI failure/spaghetti detection settings (cloud only).
pub(crate) fn ai_settings_order(printer_id: i64, cfg: AiSettingsInput) -> Value {
    let sens = cfg.sensitivity.min(2);
    let notice = match cfg.notice_mode {
        0 => [0, 0],
        2 => [1, 1],
        _ => [0, 1],
    };
    json!({
        "order_id": ORDER_AI_SETTINGS,
        "printer_id": printer_id,
        "data": {
            "ai_settings": {
                "status": if cfg.enabled { 3 } else { 0 },
                "type": 2,
                "count": 60,
                "sensitivity_level": [sens, sens],
                "notice_type": notice,
            },
        },
    })
}

/// Shape J when a job id is present, else Shape P.
pub(crate) fn light_order(
    printer_id: i64,
    project_id: Option<i64>,
    on: bool,
    light_type: i32,
    brightness: u8,
) -> Value {
    let data = json!({
        "type": light_type.clamp(1, 3),
        "status": i32::from(on),
        "brightness": if on { brightness.min(100) } else { 0 },
    });
    match project_id {
        Some(pid) => json!({
            "order_id": ORDER_SET_LIGHT_INT,
            "printer_id": printer_id,
            "project_id": pid,
            "data": data,
        }),
        None => json!({
            "order_id": ORDER_SET_LIGHT_STR,
            "printer_id": printer_id,
            "data": data,
        }),
    }
}

/// Shape V: `order_id` as string, `shengwang_rtc_support: true`, no `project_id`/`data`.
pub(crate) fn camera_open_order(printer_id: i64) -> Value {
    json!({
        "order_id": ORDER_CAMERA_OPEN,
        "printer_id": printer_id,
        "shengwang_rtc_support": true,
    })
}

/// Every filament of the G-code needs a loaded slot, each slot used once.
pub(crate) fn check_mapping(
    detail: &PrinterDetail,
    filaments: usize,
    mapping: &[SlotMapping],
) -> Result<(), CloudError> {
    if !detail.has_ace() {
        return if mapping.is_empty() {
            Ok(())
        } else {
            Err(CloudError::Invalid(Problem::NoAce))
        };
    }
    if mapping.len() != filaments.max(1) {
        return Err(CloudError::Invalid(Problem::SlotCount {
            needed: filaments.max(1),
            chosen: mapping.len(),
        }));
    }
    let mut seen_filament = std::collections::HashSet::new();
    for m in mapping {
        if !seen_filament.insert(m.filament) {
            return Err(CloudError::Invalid(Problem::FilamentTwice(m.filament + 1)));
        }
        let slot = detail
            .slot(m.slot)
            .ok_or(CloudError::Invalid(Problem::NoSuchSlot(m.slot + 1)))?;
        if !slot.loaded {
            return Err(CloudError::Invalid(Problem::EmptySlot(m.slot + 1)));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn detail_json() -> Value {
        json!({
            "id": 42, "name": "Kobra da oficina", "model": "Anycubic Kobra 4",
            "device_status": 1, "is_printing": 1,
            "parameter": { "curr_nozzle_temp": 215, "curr_hotbed_temp": 60 },
            "free_temp_limit": { "hotbed_temp_limit": [0, 110], "nozzle_temp_limit": [0, 320] },
            "nozzle_diameter": 0.4,
            "machine_data": { "size_x": 260, "size_y": 260, "size_z": 260 },
            "base": {
                "print_count": 12,
                "print_totaltime": "42hour15min",
                "material_used": "3.4kg",
                "machine_mac": "AA:BB:CC",
                "description": "SN12345"
            },
            "version": {
                "need_update": 1,
                "firmware_version": "1.2.3",
                "target_version": "1.2.4"
            },
            "multi_color_box_version": [
                { "box_id": 7, "box_name": "ACE 2 Pro", "firmware_version": "2.0.1", "target_version": "2.0.1", "need_update": 0 }
            ],
            "type_function_ids": [13, 22, 36, 39, 40, 41, 2006],
            "features": [
                { "name": "auto_leveling_support", "value": true },
                { "name": "vibration_compensation_support", "value": false },
                { "name": "flow_calibration_support", "value": true },
                { "name": "camera_timelapse_support", "value": true },
                { "name": "fod_support", "value": true }
            ],
            "multi_color_box": [{
                "id": 7, "loaded_slot": 0, "temp": 34, "humidity": 28, "auto_feed": 1,
                "drying_status": { "status": 1, "target_temp": 55, "duration": 240, "remain_time": 110 },
                "slots": [
                    {"index": 0, "type": "PLA", "color": [255, 0, 0], "status": 5, "edit_status": 0},
                    {"index": 1, "type": "PETG", "color": ["0", "128", "255"], "status": 5, "edit_status": 1},
                    {"index": 2, "type": "", "color": [0, 0, 0], "status": 0, "edit_status": 2},
                    {"index": 3, "type": "PLA", "color": [300, -4, 9], "status": 5, "edit_status": 1}
                ]
            }]
        })
    }

    fn detail() -> PrinterDetail {
        let d = detail_json();
        let mut ace = parse_ace(&d);
        let device = parse_device_info(&d);
        apply_ace_names(&mut ace, &device.ace_firmware);
        PrinterDetail {
            printer: parse_printer(&d).unwrap(),
            ace,
            temperatures: parse_temperatures(&d),
            device,
            features: parse_features(&d),
        }
    }

    fn map(filament: u32, slot: u32) -> SlotMapping {
        SlotMapping {
            filament,
            slot,
            material: "PLA".into(),
            color: [1, 2, 3],
            grams: 12.345,
        }
    }

    #[test]
    fn reads_printer_and_ace_slots() {
        let d = detail();
        assert_eq!(d.printer.id, 42);
        assert_eq!(d.printer.name, "Kobra da oficina");
        assert!(d.printer.online && !d.printer.busy);
        assert_eq!(d.ace.len(), 1);
        let b = &d.ace[0];
        assert_eq!(b.name.as_deref(), Some("ACE 2 Pro"));
        assert_eq!(b.temp, Some(34));
        assert_eq!(b.humidity, Some(28));
        assert_eq!(b.loaded_slot, Some(0));
        assert_eq!(b.auto_feed, Some(true));
        let dry = b.drying.as_ref().unwrap();
        assert!(dry.active);
        assert_eq!(dry.target_temp, 55);
        assert_eq!(dry.duration_minutes, 240);
        assert_eq!(dry.remaining_minutes, 110);
        let s = &b.slots;
        assert_eq!(s[0].color, [255, 0, 0]);
        assert!(s[0].rfid && s[0].loaded);
        assert_eq!(s[1].color, [0, 128, 255], "numbers sent as text");
        assert!(!s[2].loaded);
        assert_eq!(s[3].color, [255, 0, 9], "clamped to 0..=255");

        assert_eq!(d.temperatures.nozzle, Some(215));
        assert_eq!(d.temperatures.bed, Some(60));
        assert_eq!(d.temperatures.nozzle_limit, Some([0, 320]));
        assert_eq!(d.temperatures.bed_limit, Some([0, 110]));
        assert_eq!(d.device.firmware.as_deref(), Some("1.2.3"));
        assert_eq!(d.device.latest_firmware.as_deref(), Some("1.2.4"));
        assert!(d.device.firmware_update_available);
        assert_eq!(d.device.print_count, Some(12));
        assert_eq!(d.device.build_volume, Some([260.0, 260.0, 260.0]));
        assert_eq!(d.device.nozzle_diameter, Some(0.4));
        assert_eq!(d.features.auto_leveling, Some(true));
        assert_eq!(d.features.vibration_compensation, Some(false));
        assert_eq!(d.features.flow_calibration, Some(true));
        assert_eq!(d.features.camera, Some(true));
        assert_eq!(d.features.axis_move, Some(true));
        assert_eq!(d.features.light, Some(true));
        assert_eq!(d.features.light_types, vec![1, 2]);
        assert_eq!(d.features.ai_detection, Some(true));
    }

    #[test]
    fn single_box_object_and_second_box_numbering() {
        let one = parse_ace(&json!({"multi_color_box": {"id": 1, "slots": [{"index": 0}]}}));
        assert_eq!(one.len(), 1);
        let two = parse_ace(&json!({"multi_color_box": [
            {"id": 1, "slots": [{"index": 0}]},
            {"id": 2, "slots": [{"index": 0}, {"index": 3}]}
        ]}));
        let indexes: Vec<u32> = two[1].slots.iter().map(|s| s.index).collect();
        assert_eq!(indexes, vec![4, 7]);
        assert!(parse_ace(&json!({})).is_empty());
    }

    #[test]
    fn printer_list_skips_entries_without_id() {
        let list = parse_printers(&json!([
            {"id": "5", "machine_name": "Kobra 4", "device_status": 2, "is_printing": 2},
            {"name": "broken"}
        ]));
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, 5);
        assert_eq!(list[0].name, "Kobra 4", "falls back to the model");
        assert!(!list[0].online && list[0].busy);
    }

    #[test]
    fn job_states_and_embedded_json() {
        let job = |status: i64, pause: i64| {
            parse_job(&json!({
                "id": 9, "printer_id": 42, "print_status": status, "pause": pause,
                "progress": 140, "remain_time": 33, "print_time": -1,
                "total_time": "1hour20min",
                "gcode_name": "vaso.gcode",
                "img": "https://cdn.example/vaso.png",
                "settings": "{\"curr_layer\":12,\"total_layers\":100,\"supplies_usage\":4500}",
                "slice_param": { "layer_height": 0.2 }
            }))
            .unwrap()
        };
        assert_eq!(job(1, 0).state, JobState::Printing);
        assert_eq!(job(1, 1).state, JobState::Paused);
        assert_eq!(job(2, 0).state, JobState::Finished);
        assert_eq!(job(3, 0).state, JobState::Cancelled);
        assert_eq!(job(6, 0).state, JobState::Preparing);
        assert_eq!(job(0, 0).state, JobState::Unknown);
        assert_eq!(job(27, 0).state, JobState::Unknown);
        assert_eq!(job(27, 0).status_code, Some(27));
        let mut j = job(1, 0);
        assert_eq!(j.progress, 100);
        assert_eq!(j.name, "vaso");
        assert_eq!(j.remaining_minutes, Some(33));
        assert_eq!(j.elapsed_minutes, None);
        assert_eq!(j.current_layer, Some(12));
        assert_eq!(j.total_layers, Some(100));
        assert_eq!(j.filament_used_mm, Some(4500));
        assert_eq!(j.layer_height, Some(0.2));
        assert_eq!(j.image_url.as_deref(), Some("https://cdn.example/vaso.png"));

        parse_job_detail(
            &mut j,
            &json!({
                "z_thick": 0.16,
                "print_speed_mode": 2,
                "fan_speed_pct": 80,
                "temp": { "target_nozzle_temp": 210, "target_hotbed_temp": 60 },
                "print_speed_model_des": [
                    { "title": "Silent", "print_speed_mode": 1 },
                    { "title": "Standard", "print_speed_mode": 2 }
                ]
            }),
        );
        assert_eq!(j.layer_height, Some(0.16));
        assert_eq!(j.speed_mode, Some(2));
        assert_eq!(j.fan_speed, Some(80));
        assert_eq!(j.target_nozzle_temp, Some(210));
        assert_eq!(j.target_bed_temp, Some(60));
        assert_eq!(j.speed_modes.len(), 2);
    }

    #[test]
    fn start_order_body_and_options() {
        let body = start_order(
            42,
            77,
            "vaso.gcode",
            &[map(1, 3), map(0, 0)],
            true,
            PrintOptions::default(),
        );
        assert_eq!(body["order_id"], 1);
        assert_eq!(body["printer_id"], 42);
        assert_eq!(body["data"]["file_id"], 77);
        assert_eq!(body["data"]["is_delete_file"], 1);
        assert_eq!(
            body["data"]["task_settings"],
            json!({ "ai_detect": 0, "camera_timelapse": 0 }),
            "all-false keeps the verified payload verbatim"
        );
        let boxes = body["ams_info"]["ams_box_mapping"].as_array().unwrap();
        assert_eq!(boxes[0]["paint_index"], 0, "sorted by filament");
        assert_eq!(boxes[1]["ams_index"], 3);
        assert_eq!(boxes[1]["filament_used"], 12.35);
        assert_eq!(body["ams_info"]["use_ams"], true);

        let all_on = start_order(
            42,
            77,
            "vaso.gcode",
            &[],
            false,
            PrintOptions {
                auto_leveling: true,
                timelapse: true,
                vibration_compensation: true,
                flow_calibration: true,
            },
        );
        assert!(all_on["ams_info"].is_null());
        assert_eq!(all_on["data"]["is_delete_file"], 0);
        assert_eq!(
            all_on["data"]["task_settings"],
            json!({
                "ai_detect": 0,
                "camera_timelapse": 1,
                "auto_leveling": 1,
                "vibration_compensation": 1,
                "flow_calibration": 1
            })
        );
    }

    #[test]
    fn control_order_body() {
        let body = control_order(42, 9, JobControl::Stop);
        assert_eq!(body["order_id"], 4);
        assert_eq!(body["project_id"], 9);
        assert_eq!(control_order(1, 1, JobControl::Pause)["order_id"], 2);
        assert_eq!(control_order(1, 1, JobControl::Resume)["order_id"], 3);
    }

    #[test]
    fn workbench_order_shapes() {
        let temp = temperature_order(42, Some(220), None).unwrap();
        assert_eq!(temp["order_id"], "1216", "shape P uses string order_id");
        assert!(temp.get("project_id").is_none(), "shape P omits project_id");
        assert_eq!(temp["data"]["type"], 0);
        assert_eq!(temp["data"]["target_nozzle_temp"], 220);
        assert!(temperature_order(42, None, None).is_none());

        let fan = fan_order(42, 150, FanChannel::Aux);
        assert_eq!(fan["order_id"], "1221");
        assert!(fan.get("project_id").is_none());
        assert_eq!(fan["data"], json!({ "aux_fan_speed_pct": 100 }));

        let speed = speed_mode_order(42, 9, 3);
        assert_eq!(speed["order_id"], 6);
        assert_eq!(speed["project_id"], 9);
        assert_eq!(speed["data"]["settings"]["print_speed_mode"], 3);

        let jog = move_axis_order(42, MoveAxis::X, MoveDirection::Positive, 10);
        assert_eq!(jog["order_id"], "201");
        assert!(jog.get("project_id").is_none());
        assert_eq!(
            jog["data"],
            json!({ "axis": 1, "move_type": 1, "distance": 10 })
        );

        let home = move_axis_order(42, MoveAxis::Xy, MoveDirection::Home, 50);
        assert_eq!(
            home["data"],
            json!({ "axis": 4, "move_type": 2, "distance": 0 })
        );

        let off = disengage_motors_order(42);
        assert_eq!(off["order_id"], "1213");
        assert!(off.get("project_id").is_none());
        assert!(off["data"].is_null());

        let dry = drying_order(42, 1, true, 55, 240);
        assert_eq!(dry["order_id"], 1207);
        assert_eq!(dry["project_id"], 0);
        assert_eq!(
            dry["data"]["multi_color_box"][0]["drying_status"]["status"],
            1
        );
        assert_eq!(
            dry["data"]["multi_color_box"][0]["drying_status"]["target_temp"],
            55
        );

        let slot = ace_slot_order(42, 0, 2, "PETG", [10, 20, 30]);
        assert_eq!(slot["order_id"], 1211);
        assert_eq!(
            slot["data"]["multi_color_box"][0]["slots"][0]["type"],
            "PETG"
        );

        let auto_feed = ace_auto_feed_order(42, 0, true);
        assert_eq!(auto_feed["order_id"], 1212);
        assert_eq!(auto_feed["data"]["multi_color_box"][0]["auto_feed"], 1);

        let refresh = ace_refresh_order(42);
        assert_eq!(refresh["order_id"], 1206);
        assert_eq!(refresh["project_id"], 0);
        assert!(refresh.get("data").is_none());

        let feed = ace_feed_order(42, 0, 2, AceFeedAction::Feed);
        assert_eq!(feed["order_id"], 1208);
        assert_eq!(
            feed["data"]["multi_color_box"][0]["feed_status"],
            json!({ "slot_index": 2, "type": 1 })
        );

        let retract = ace_feed_order(42, 0, 2, AceFeedAction::Retract);
        assert_eq!(
            retract["data"]["multi_color_box"][0]["feed_status"],
            json!({ "slot_index": -1, "type": 2 })
        );

        let ai = ai_settings_order(
            42,
            AiSettingsInput {
                enabled: true,
                sensitivity: 2,
                notice_mode: 1,
            },
        );
        assert_eq!(ai["order_id"], "1243");
        assert!(ai.get("project_id").is_none());
        assert_eq!(
            ai["data"]["ai_settings"],
            json!({
                "status": 3,
                "type": 2,
                "count": 60,
                "sensitivity_level": [2, 2],
                "notice_type": [0, 1]
            })
        );

        let light_idle = light_order(42, None, true, 1, 75);
        assert_eq!(light_idle["order_id"], "1233");
        assert!(light_idle.get("project_id").is_none());
        assert_eq!(light_idle["data"]["type"], 1);
        assert_eq!(light_idle["data"]["brightness"], 75);

        let light_job = light_order(42, Some(9), false, 2, 100);
        assert_eq!(light_job["order_id"], 1233);
        assert_eq!(light_job["project_id"], 9);
        assert_eq!(light_job["data"]["type"], 2);
        assert_eq!(light_job["data"]["brightness"], 0);

        let cam = camera_open_order(42);
        assert_eq!(cam["order_id"], "1001");
        assert_eq!(cam["shengwang_rtc_support"], true);
        assert!(cam.get("project_id").is_none());
        assert!(cam.get("data").is_none());
    }

    #[test]
    fn camera_session_redacts_secrets_in_debug() {
        let session = parse_camera_session(&json!({
            "shengwang": {
                "appid": "app-id",
                "channel": "ch-1",
                "rtc_token": "super-secret-token",
                "client_uid": 100,
                "encryption_mode": "AES_256_GCM2",
                "encryption_key": "secret-key",
                "encryption_kdf_salt": "secret-salt"
            },
            "shengwang_device": { "uid": 200 }
        }))
        .unwrap();
        let dbg = format!("{session:?}");
        assert!(!dbg.contains("super-secret-token"));
        assert!(!dbg.contains("secret-key"));
        assert!(!dbg.contains("secret-salt"));
        assert_eq!(session.publisher_uid, Some(200));

        let missing = parse_camera_session(&json!({}));
        assert!(matches!(
            missing,
            Err(CloudError::Invalid(Problem::CameraUnavailable))
        ));
    }

    #[test]
    fn mapping_rules() {
        let d = detail();
        assert!(check_mapping(&d, 1, &[map(0, 0)]).is_ok());
        assert!(check_mapping(&d, 2, &[map(0, 0), map(1, 1)]).is_ok());
        assert!(check_mapping(&d, 2, &[map(0, 0)]).is_err(), "missing one");
        assert!(
            check_mapping(&d, 2, &[map(0, 0), map(0, 1)]).is_err(),
            "same filament twice"
        );
        assert!(check_mapping(&d, 1, &[map(0, 2)]).is_err(), "empty slot");
        assert!(check_mapping(&d, 1, &[map(0, 9)]).is_err(), "no such slot");
        assert!(
            check_mapping(&d, 0, &[map(0, 0)]).is_ok(),
            "0 filaments counts as 1"
        );

        let no_ace = PrinterDetail {
            printer: d.printer.clone(),
            ace: vec![],
            temperatures: Temperatures::default(),
            device: DeviceInfo::default(),
            features: PrinterFeatures::default(),
        };
        assert!(check_mapping(&no_ace, 1, &[]).is_ok());
        assert!(check_mapping(&no_ace, 1, &[map(0, 0)]).is_err());
    }

    #[test]
    fn user_without_id_means_expired() {
        assert!(matches!(parse_user(&json!({})), Err(CloudError::Expired)));
        let u = parse_user(&json!({"id": 3, "user_email": "a@b.c"})).unwrap();
        assert_eq!(u.email.as_deref(), Some("a@b.c"));
    }
}
