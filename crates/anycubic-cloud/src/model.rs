//! What the app needs from the cloud answers, read loosely: the cloud adds
//! and renames fields between versions, so every field is optional and
//! numbers may come as text.

use crate::CloudError;
use serde::Serialize;
use serde_json::{Value, json};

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
pub struct AceBox {
    pub id: i64,
    pub slots: Vec<AceSlot>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterDetail {
    pub printer: CloudPrinter,
    pub ace: Vec<AceBox>,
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

/// Which ACE slot feeds each filament of the G-code.
#[derive(Debug, Clone, PartialEq, serde::Deserialize, Serialize)]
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
pub struct CloudJob {
    pub project_id: i64,
    pub printer_id: i64,
    pub name: String,
    pub state: JobState,
    /// 0 to 100.
    pub progress: u8,
    pub remaining_minutes: Option<u32>,
    pub elapsed_minutes: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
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

pub(crate) const ORDER_START: i64 = 1;
const ORDER_PAUSE: i64 = 2;
const ORDER_RESUME: i64 = 3;
const ORDER_STOP: i64 = 4;

// ---- loose readers -------------------------------------------------------

pub(crate) fn int(v: &Value) -> Option<i64> {
    match v {
        Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)),
        Value::String(s) => s.trim().parse().ok(),
        Value::Bool(b) => Some(i64::from(*b)),
        _ => None,
    }
}

fn text(v: &Value) -> Option<String> {
    match v {
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn color(v: &Value) -> [u8; 3] {
    let part = |i: usize| v.get(i).and_then(int).map_or(0, |n| n.clamp(0, 255) as u8);
    [part(0), part(1), part(2)]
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
            AceBox { id, slots }
        })
        .collect()
}

pub(crate) fn parse_job(data: &Value) -> Option<CloudJob> {
    let project_id = int(&data["id"])?;
    let print_status = int(&data["print_status"]).unwrap_or(-1);
    let paused = int(&data["pause"]).is_some_and(|p| p != 0);
    let state = match print_status {
        1 if paused => JobState::Paused,
        1 => JobState::Printing,
        2 => JobState::Finished,
        3 => JobState::Cancelled,
        4..=9 => JobState::Preparing,
        _ => JobState::Unknown,
    };
    let minutes = |k: &str| int(&data[k]).filter(|n| *n >= 0).map(|n| n as u32);
    let name = text(&data["gcode_name"])
        .unwrap_or_default()
        .trim_end_matches(".gcode")
        .to_owned();
    Some(CloudJob {
        project_id,
        printer_id: int(&data["printer_id"]).unwrap_or_default(),
        name,
        state,
        progress: int(&data["progress"]).map_or(0, |p| p.clamp(0, 100) as u8),
        remaining_minutes: minutes("remain_time"),
        elapsed_minutes: minutes("print_time"),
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
            "task_settings": { "ai_detect": 0, "camera_timelapse": 0 },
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
            Err(CloudError::Invalid(
                "this printer has no ACE; send without choosing slots".into(),
            ))
        };
    }
    if mapping.len() != filaments.max(1) {
        return Err(CloudError::Invalid(format!(
            "choose one ACE slot for each filament ({} needed, {} chosen)",
            filaments.max(1),
            mapping.len()
        )));
    }
    let mut seen_filament = std::collections::HashSet::new();
    for m in mapping {
        if !seen_filament.insert(m.filament) {
            return Err(CloudError::Invalid(format!(
                "filament {} has two slots",
                m.filament + 1
            )));
        }
        let slot = detail.slot(m.slot).ok_or_else(|| {
            CloudError::Invalid(format!("ACE slot {} does not exist", m.slot + 1))
        })?;
        if !slot.loaded {
            return Err(CloudError::Invalid(format!(
                "ACE slot {} is empty",
                m.slot + 1
            )));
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
            "multi_color_box": [{
                "id": 7, "loaded_slot": 0,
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
        PrinterDetail {
            printer: parse_printer(&d).unwrap(),
            ace: parse_ace(&d),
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
        let s = &d.ace[0].slots;
        assert_eq!(s[0].color, [255, 0, 0]);
        assert!(s[0].rfid && s[0].loaded);
        assert_eq!(s[1].color, [0, 128, 255], "numbers sent as text");
        assert!(!s[2].loaded);
        assert_eq!(s[3].color, [255, 0, 9], "clamped to 0..=255");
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
    fn job_states() {
        let job = |status: i64, pause: i64| {
            parse_job(&json!({
                "id": 9, "printer_id": 42, "print_status": status, "pause": pause,
                "progress": 140, "remain_time": 33, "print_time": -1,
                "gcode_name": "vaso.gcode"
            }))
            .unwrap()
        };
        assert_eq!(job(1, 0).state, JobState::Printing);
        assert_eq!(job(1, 1).state, JobState::Paused);
        assert_eq!(job(2, 0).state, JobState::Finished);
        assert_eq!(job(3, 0).state, JobState::Cancelled);
        assert_eq!(job(6, 0).state, JobState::Preparing);
        assert_eq!(job(0, 0).state, JobState::Unknown);
        let j = job(1, 0);
        assert_eq!(j.progress, 100);
        assert_eq!(j.name, "vaso");
        assert_eq!(j.remaining_minutes, Some(33));
        assert_eq!(j.elapsed_minutes, None);
    }

    #[test]
    fn start_order_body() {
        let body = start_order(42, 77, "vaso.gcode", &[map(1, 3), map(0, 0)], true);
        assert_eq!(body["order_id"], 1);
        assert_eq!(body["printer_id"], 42);
        assert_eq!(body["data"]["file_id"], 77);
        assert_eq!(body["data"]["is_delete_file"], 1);
        let boxes = body["ams_info"]["ams_box_mapping"].as_array().unwrap();
        assert_eq!(boxes[0]["paint_index"], 0, "sorted by filament");
        assert_eq!(boxes[1]["ams_index"], 3);
        assert_eq!(boxes[1]["filament_used"], 12.35);
        assert_eq!(body["ams_info"]["use_ams"], true);

        let plain = start_order(42, 77, "vaso.gcode", &[], false);
        assert!(plain["ams_info"].is_null());
        assert_eq!(plain["data"]["is_delete_file"], 0);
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
