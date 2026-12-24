//! Live state of one printer, for the printer panel: what the printer is
//! doing now, its temperatures, the ACE spools and drying, and the details
//! of the job on the bed. Read loosely, like the rest of the cloud answers.
//!
//! The field names follow what the Anycubic Cloud website receives (the same
//! names community projects documented). Values that a firmware does not send
//! stay `None`, and the screen hides them instead of showing a wrong zero.

use crate::model::{self, AceSlot, CloudJob, CloudPrinter, color, float, int, text};
use serde::Serialize;
use serde_json::Value;

/// Where the cloud keeps job thumbnails that come as a bare file key.
pub const IMAGE_BASE: &str = "https://workbentch.s3.us-east-2.amazonaws.com/";

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveStatus {
    pub printer: CloudPrinter,
    pub device: DeviceInfo,
    pub temps: Temps,
    pub ace: Vec<AceUnit>,
    /// Most recent job of this printer, running or not.
    pub job: Option<LiveJob>,
    /// Earlier jobs, newest first.
    pub recent: Vec<CloudJob>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub firmware: Option<String>,
    /// Newer firmware the cloud offers, when there is one.
    pub firmware_update: Option<String>,
    /// Device code printed on the printer (the "CN" in Anycubic's apps).
    pub serial: Option<String>,
    pub print_count: Option<u32>,
    /// Total printing time as the cloud writes it.
    pub print_time_total: Option<String>,
    pub material_used: Option<String>,
    /// Build volume in mm (x, y, z).
    pub build_volume: Option<[f64; 3]>,
    pub ace_firmware: Option<String>,
    /// Light `type` the printer reports, used when switching it.
    pub light_type: Option<i64>,
    pub light_on: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Temps {
    pub nozzle: Option<f64>,
    pub bed: Option<f64>,
    pub nozzle_target: Option<f64>,
    pub bed_target: Option<f64>,
    /// Lowest and highest temperature the printer accepts.
    pub nozzle_range: Option<[i64; 2]>,
    pub bed_range: Option<[i64; 2]>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AceUnit {
    pub id: i64,
    /// Position of the box, from 0 (its slots start at `position * 4`).
    pub position: u32,
    pub slots: Vec<AceSlot>,
    /// Slot (across every box) feeding the printer now.
    pub active_slot: Option<u32>,
    pub temp: Option<f64>,
    /// Percent; `None` when the box has no sensor (it reads 0 then).
    pub humidity: Option<f64>,
    pub drying: Option<Drying>,
    pub auto_feed: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Drying {
    pub active: bool,
    pub target_temp: u32,
    pub duration_minutes: u32,
    pub remaining_minutes: Option<u32>,
}

/// Finer than [`crate::JobState`]: every step the cloud tells apart.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    Downloading,
    Checking,
    Preheating,
    Slicing,
    Printing,
    Paused,
    Finished,
    Cancelled,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeedMode {
    pub mode: i64,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobMaterial {
    /// Filament of the G-code, from 0.
    pub filament: u32,
    /// ACE slot it comes from, when the job says.
    pub slot: Option<u32>,
    pub material: String,
    pub color: [u8; 3],
    pub grams: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveJob {
    #[serde(flatten)]
    pub job: CloudJob,
    pub stage: Stage,
    pub current_layer: Option<u32>,
    pub total_layers: Option<u32>,
    /// Unix seconds.
    pub started_at: Option<i64>,
    pub ended_at: Option<i64>,
    /// Thumbnail of the sliced model.
    pub image: Option<String>,
    pub fan_percent: Option<u32>,
    pub speed_mode: Option<i64>,
    pub speed_modes: Vec<SpeedMode>,
    pub layer_height: Option<f64>,
    pub model_height: Option<f64>,
    pub materials: Vec<JobMaterial>,
    /// Download progress of the file to the printer (0 to 100).
    pub download_progress: Option<u8>,
    /// The printer's own words when something went wrong.
    pub message: Option<String>,
}

/// A field that may come as a JSON object or as JSON written in a string.
fn object(v: &Value) -> Value {
    match v {
        Value::String(s) if !s.trim().is_empty() => serde_json::from_str(s).unwrap_or(Value::Null),
        Value::Object(_) => v.clone(),
        _ => Value::Null,
    }
}

fn minutes(v: &Value) -> Option<u32> {
    int(v)
        .filter(|n| *n >= 0)
        .map(|n| n.min(u32::MAX as i64) as u32)
}

fn range(v: &Value) -> Option<[i64; 2]> {
    let a = v.as_array()?;
    match (a.first().and_then(int), a.get(1).and_then(int)) {
        (Some(lo), Some(hi)) if lo <= hi => Some([lo, hi]),
        _ => None,
    }
}

/// Temperature that is really there: the cloud sends 0 for "unknown" on some
/// firmware, which we keep, but drops values far outside what a printer can do.
fn temp(v: &Value) -> Option<f64> {
    float(v).filter(|t| (-40.0..=500.0).contains(t))
}

pub(crate) fn parse_device(data: &Value) -> DeviceInfo {
    let base = &data["base"];
    let version = &data["version"];
    let machine = object(&data["machine_data"]);
    let volume = match (
        float(&machine["size_x"]),
        float(&machine["size_y"]),
        float(&machine["size_z"]),
    ) {
        (Some(x), Some(y), Some(z)) if x > 0.0 && y > 0.0 && z > 0.0 => Some([x, y, z]),
        _ => None,
    };
    let firmware = text(&version["firmware_version"]).or_else(|| text(version));
    let firmware_update = (int(&version["need_update"]) == Some(1))
        .then(|| text(&version["target_version"]))
        .flatten();
    let ace_fw = &data["multi_color_box_version"];
    let ace_firmware = match ace_fw {
        Value::Array(a) => a.first().and_then(|v| text(&v["firmware_version"])),
        other => text(&other["firmware_version"]),
    };
    let light = data["lights"]
        .as_array()
        .and_then(|a| a.first())
        .cloned()
        .unwrap_or(Value::Null);
    DeviceInfo {
        firmware,
        firmware_update,
        serial: text(&data["key"]),
        print_count: minutes(&base["print_count"]).or_else(|| minutes(&data["print_count"])),
        print_time_total: text(&base["print_totaltime"]).or_else(|| text(&data["print_totaltime"])),
        material_used: text(&base["material_used"]).or_else(|| text(&data["material_used"])),
        build_volume: volume,
        ace_firmware,
        light_type: int(&light["type"]),
        light_on: int(&light["status"]).map(|s| s != 0),
    }
}

pub(crate) fn parse_temps(data: &Value) -> Temps {
    let p = object(&data["parameter"]);
    Temps {
        nozzle: temp(&p["curr_nozzle_temp"]),
        bed: temp(&p["curr_hotbed_temp"]),
        nozzle_target: temp(&p["target_nozzle_temp"]),
        bed_target: temp(&p["target_hotbed_temp"]),
        nozzle_range: None,
        bed_range: None,
    }
}

pub(crate) fn parse_ace_units(data: &Value) -> Vec<AceUnit> {
    let raw: Vec<&Value> = match &data["multi_color_box"] {
        Value::Array(a) => a.iter().collect(),
        v @ Value::Object(_) => vec![v],
        _ => Vec::new(),
    };
    model::parse_ace(data)
        .into_iter()
        .zip(raw)
        .enumerate()
        .map(|(pos, (b, r))| {
            let pos = pos as u32;
            let dry = &r["drying_status"];
            let drying = int(&dry["status"]).map(|s| Drying {
                active: s == 1,
                target_temp: minutes(&dry["target_temp"]).unwrap_or(0),
                duration_minutes: minutes(&dry["duration"]).unwrap_or(0),
                remaining_minutes: minutes(&dry["remain_time"]),
            });
            let active_slot = int(&r["loaded_slot"])
                .filter(|s| (0..4).contains(s))
                .map(|s| pos * 4 + s as u32);
            AceUnit {
                id: b.id,
                position: pos,
                slots: b.slots,
                active_slot,
                temp: temp(&r["temp"]),
                humidity: float(&r["humidity"]).filter(|h| *h > 0.0 && *h <= 100.0),
                drying,
                auto_feed: int(&r["auto_feed"]).map(|a| a != 0),
            }
        })
        .collect()
}

fn stage_of(print_status: i64, paused: bool) -> Stage {
    match print_status {
        1 if paused => Stage::Paused,
        1 => Stage::Printing,
        2 => Stage::Finished,
        3 => Stage::Cancelled,
        4 => Stage::Downloading,
        5 => Stage::Checking,
        6 => Stage::Preheating,
        7 => Stage::Slicing,
        _ => Stage::Unknown,
    }
}

fn image_of(data: &Value, slice: &Value) -> Option<String> {
    if let Some(url) = text(&data["img"]).filter(|u| u.starts_with("https://")) {
        return Some(url);
    }
    text(&slice["image_id"])
        .or_else(|| text(&data["image_id"]))
        .map(|key| {
            if key.starts_with("https://") {
                key
            } else {
                format!("{IMAGE_BASE}{}", key.trim_start_matches('/'))
            }
        })
}

fn materials_of(slice: &Value, settings: &Value) -> Vec<JobMaterial> {
    // The slots chosen when sending, when the job keeps them.
    let mapping = settings["ams_info"]["ams_box_mapping"]
        .as_array()
        .or_else(|| slice["ams_box_mapping"].as_array());
    let slot_of = |filament: u32| {
        mapping.and_then(|m| {
            m.iter()
                .find(|e| int(&e["paint_index"]) == Some(i64::from(filament)))
                .and_then(|e| int(&e["ams_index"]))
                .filter(|s| *s >= 0)
                .map(|s| s as u32)
        })
    };
    slice["paint_infos"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
        .map(|(i, p)| {
            let filament = int(&p["paint_index"]).map_or(i as u32, |n| n.max(0) as u32);
            JobMaterial {
                filament,
                slot: slot_of(filament),
                material: text(&p["material_type"]).unwrap_or_default(),
                color: color(&p["paint_color"]),
                grams: float(&p["filament_used"]).filter(|g| *g >= 0.0),
            }
        })
        .collect()
}

/// One job from the project list, with what `/v2/project/info` adds
/// (`extra`, `Value::Null` when that call failed).
pub(crate) fn parse_live_job(data: &Value, extra: &Value) -> Option<LiveJob> {
    let job = model::parse_job(data)?;
    let settings = object(&data["settings"]);
    let slice = object(&data["slice_param"]);
    let pick = |k: &str| {
        let e = &extra[k];
        if e.is_null() {
            settings[k].clone()
        } else {
            e.clone()
        }
    };
    let speed_modes = extra["print_speed_model_des"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| {
            Some(SpeedMode {
                mode: int(&m["print_speed_mode"])?,
                title: text(&m["title"]).unwrap_or_default(),
            })
        })
        .collect();
    let print_status = int(&data["print_status"]).unwrap_or(-1);
    let paused = int(&data["pause"]).is_some_and(|p| p != 0);
    let stage = stage_of(print_status, paused);
    let total_layers = minutes(&settings["total_layers"]).filter(|n| *n > 0);
    let current_layer =
        minutes(&settings["curr_layer"]).map(|c| total_layers.map_or(c, |t| c.min(t)));
    let time = |k: &str| int(&data[k]).filter(|t| *t > 0);
    Some(LiveJob {
        stage,
        current_layer,
        total_layers,
        started_at: time("start_time"),
        ended_at: time("end_time"),
        image: image_of(data, &slice),
        fan_percent: minutes(&pick("fan_speed_pct")).map(|f| f.min(100)),
        speed_mode: int(&pick("print_speed_mode")),
        speed_modes,
        layer_height: float(&pick("z_thick")).filter(|z| *z > 0.0),
        model_height: float(&settings["model_hight"]).filter(|z| *z > 0.0),
        materials: materials_of(&slice, &settings),
        download_progress: (stage == Stage::Downloading)
            .then(|| {
                int(&settings["download_progress"]).or_else(|| int(&data["download_progress"]))
            })
            .flatten()
            .map(|p| p.clamp(0, 100) as u8),
        message: text(&data["reason"]).filter(|r| r != "0"),
        job,
    })
}

/// Target temperatures and limits from the job (`/v2/project/info`).
pub(crate) fn merge_job_temps(temps: &mut Temps, extra: &Value, settings: &Value) {
    let t = &extra["temp"];
    temps.nozzle_target = temp(&t["target_nozzle_temp"])
        .or_else(|| temp(&settings["target_nozzle_temp"]))
        .or(temps.nozzle_target);
    temps.bed_target = temp(&t["target_hotbed_temp"])
        .or_else(|| temp(&settings["target_hotbed_temp"]))
        .or(temps.bed_target);
    temps.nozzle_range = range(&t["limit"]["nozzle_temp_limit"]);
    temps.bed_range = range(&t["limit"]["hotbed_temp_limit"]);
    // Some firmware reports the live temperatures with the job instead.
    temps.nozzle = temps.nozzle.or_else(|| temp(&settings["curr_nozzle_temp"]));
    temps.bed = temps.bed.or_else(|| temp(&settings["curr_hotbed_temp"]));
}

pub(crate) fn job_settings(data: &Value) -> Value {
    object(&data["settings"])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn info() -> Value {
        json!({
            "id": 42, "name": "Kobra", "model": "Anycubic Kobra 4", "key": "DBC8-65A2",
            "device_status": 1, "is_printing": 2,
            "version": {"firmware_version": "1.2.1.3", "need_update": 1, "target_version": "1.2.2"},
            "base": {"print_count": 87, "print_totaltime": "3 days 4 hours", "material_used": "12.5 kg"},
            "machine_data": "{\"size_x\":260,\"size_y\":260,\"size_z\":260}",
            "parameter": {"curr_nozzle_temp": 219, "curr_hotbed_temp": "61"},
            "lights": [{"type": 2, "status": 1, "brightness": 100}],
            "multi_color_box": [{
                "id": 7, "loaded_slot": 1, "temp": 33, "humidity": 49, "auto_feed": 1,
                "drying_status": {"status": 1, "target_temp": 45, "duration": 240, "remain_time": 100},
                "slots": [
                    {"index": 0, "type": "PLA", "color": [80, 220, 30], "status": 5, "edit_status": 0},
                    {"index": 1, "type": "PETG", "color": [0, 0, 0], "status": 5, "edit_status": 1}
                ]
            }]
        })
    }

    #[test]
    fn device_temps_and_ace() {
        let d = info();
        let dev = parse_device(&d);
        assert_eq!(dev.firmware.as_deref(), Some("1.2.1.3"));
        assert_eq!(dev.firmware_update.as_deref(), Some("1.2.2"));
        assert_eq!(dev.serial.as_deref(), Some("DBC8-65A2"));
        assert_eq!(dev.print_count, Some(87));
        assert_eq!(
            dev.build_volume,
            Some([260.0, 260.0, 260.0]),
            "machine data as a string"
        );
        assert_eq!(dev.light_type, Some(2));
        assert_eq!(dev.light_on, Some(true));

        let t = parse_temps(&d);
        assert_eq!(t.nozzle, Some(219.0));
        assert_eq!(t.bed, Some(61.0));

        let ace = parse_ace_units(&d);
        assert_eq!(ace.len(), 1);
        assert_eq!(ace[0].active_slot, Some(1));
        assert_eq!(ace[0].humidity, Some(49.0));
        assert_eq!(
            ace[0].drying,
            Some(Drying {
                active: true,
                target_temp: 45,
                duration_minutes: 240,
                remaining_minutes: Some(100)
            })
        );
        assert_eq!(ace[0].auto_feed, Some(true));
    }

    #[test]
    fn missing_values_stay_unknown() {
        let d = json!({"id": 1, "multi_color_box": {"id": 3, "humidity": 0, "loaded_slot": -1, "slots": []}});
        let dev = parse_device(&d);
        assert_eq!(dev, DeviceInfo::default());
        assert_eq!(parse_temps(&d), Temps::default());
        let ace = parse_ace_units(&d);
        assert_eq!(ace[0].humidity, None, "0 means no sensor");
        assert_eq!(ace[0].active_slot, None);
        assert_eq!(ace[0].drying, None);
    }

    #[test]
    fn second_box_slots_count_from_four() {
        let d = json!({"multi_color_box": [
            {"id": 1, "loaded_slot": 0, "slots": [{"index": 0}]},
            {"id": 2, "loaded_slot": 2, "slots": [{"index": 2}]}
        ]});
        let ace = parse_ace_units(&d);
        assert_eq!(ace[1].position, 1);
        assert_eq!(ace[1].active_slot, Some(6));
    }

    fn project(status: i64) -> Value {
        json!({
            "id": 9, "printer_id": 42, "print_status": status, "pause": 0, "progress": 10,
            "remain_time": 12, "print_time": 2, "gcode_name": "Cubo.gcode",
            "start_time": 1766180000, "img": "",
            "settings": "{\"curr_layer\":10,\"total_layers\":100,\"fan_speed_pct\":100,\"print_speed_mode\":2,\"model_hight\":20.0}",
            "slice_param": {
                "image_id": "file/abc.png",
                "paint_infos": [
                    {"paint_index": 0, "paint_color": [255, 0, 0], "material_type": "PLA", "filament_used": 2.27}
                ]
            },
            "reason": 0
        })
    }

    #[test]
    fn live_job_from_the_project_list() {
        let j = parse_live_job(&project(1), &Value::Null).unwrap();
        assert_eq!(j.stage, Stage::Printing);
        assert_eq!(j.current_layer, Some(10));
        assert_eq!(j.total_layers, Some(100));
        assert_eq!(j.fan_percent, Some(100));
        assert_eq!(j.speed_mode, Some(2));
        assert_eq!(j.model_height, Some(20.0));
        assert_eq!(
            j.image.as_deref(),
            Some("https://workbentch.s3.us-east-2.amazonaws.com/file/abc.png")
        );
        assert_eq!(j.materials.len(), 1);
        assert_eq!(j.materials[0].color, [255, 0, 0]);
        assert_eq!(j.materials[0].grams, Some(2.27));
        assert_eq!(j.message, None, "reason 0 is no message");
        assert_eq!(j.job.name, "Cubo");
    }

    #[test]
    fn every_stage() {
        let s = |st| parse_live_job(&project(st), &Value::Null).unwrap().stage;
        assert_eq!(s(4), Stage::Downloading);
        assert_eq!(s(5), Stage::Checking);
        assert_eq!(s(6), Stage::Preheating);
        assert_eq!(s(7), Stage::Slicing);
        assert_eq!(s(2), Stage::Finished);
        assert_eq!(s(3), Stage::Cancelled);
        assert_eq!(s(99), Stage::Unknown);
        let mut p = project(1);
        p["pause"] = json!(1);
        assert_eq!(
            parse_live_job(&p, &Value::Null).unwrap().stage,
            Stage::Paused
        );
    }

    #[test]
    fn project_info_adds_modes_and_limits() {
        let extra = json!({
            "fan_speed_pct": 60, "print_speed_mode": 1, "z_thick": 0.2,
            "print_speed_model_des": [{"title": "Silent", "print_speed_mode": 1}, {"title": "Standard", "print_speed_mode": 2}],
            "temp": {"target_nozzle_temp": 220, "target_hotbed_temp": 60,
                     "limit": {"nozzle_temp_limit": [0, 300], "hotbed_temp_limit": [0, 110]}}
        });
        let p = project(1);
        let j = parse_live_job(&p, &extra).unwrap();
        assert_eq!(j.fan_percent, Some(60), "project info wins");
        assert_eq!(j.speed_modes.len(), 2);
        assert_eq!(j.layer_height, Some(0.2));
        let mut t = Temps::default();
        merge_job_temps(&mut t, &extra, &job_settings(&p));
        assert_eq!(t.nozzle_target, Some(220.0));
        assert_eq!(t.nozzle_range, Some([0, 300]));
        assert_eq!(t.bed_range, Some([0, 110]));
    }

    #[test]
    fn layer_never_passes_the_total() {
        let mut p = project(1);
        p["settings"] = json!({"curr_layer": 120, "total_layers": 100});
        let j = parse_live_job(&p, &Value::Null).unwrap();
        assert_eq!(j.current_layer, Some(100));
    }
}
