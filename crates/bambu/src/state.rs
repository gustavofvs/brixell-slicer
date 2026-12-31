//! What the printer says about itself, kept up to date and turned into what
//! the app shows. A printer first tells everything and then, on some models,
//! only what changed; every field is read loosely because firmwares differ.

use crate::models::{CameraKind, Model};
use crate::view::{
    Alert, AmsBox, AmsFirmware, Control, Detail, Device, Drying, Fans, Features, Job, JobState,
    Local, Nozzle, Printer, Slot, SpeedMode, Stage, Temperatures,
};
use serde_json::{Map, Value};

/// Firmware that wants signed orders says so in this bit of `fun`.
const SIGNED_ORDERS: u64 = 1 << 29;
/// The person stopping a print is not a fault.
const CANCELLED: [i64; 2] = [0x0300_400C, 0x0500_400E];
/// Spools outside the AMS: the left one (or the only one) and the right one.
const OUTSIDE: std::ops::RangeInclusive<i64> = 254..=255;
/// An AMS HT has one slot and numbers from here on.
const AMS_HT: i64 = 128;

/// Where filament comes from, in the printer's own numbers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Tray {
    pub ams: i64,
    pub slot: i64,
}

impl Tray {
    /// One number for both, as the printer counts.
    pub fn absolute(self) -> i64 {
        if self.ams >= AMS_HT {
            self.ams
        } else {
            self.ams * 4 + self.slot
        }
    }

    pub fn outside(self) -> bool {
        OUTSIDE.contains(&self.ams)
    }
}

#[derive(Debug, Default)]
pub(crate) struct Report {
    print: Value,
    modules: Vec<Value>,
    /// Prints seen to start, and connections lost: whoever looked at the
    /// plate before has to look again.
    pub runs: i64,
}

pub(crate) fn int(v: &Value) -> Option<i64> {
    match v {
        Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f.round() as i64)),
        Value::String(s) => {
            let s = s.trim();
            s.parse()
                .ok()
                .or_else(|| s.parse::<f64>().ok().map(|f| f.round() as i64))
        }
        Value::Bool(b) => Some(i64::from(*b)),
        _ => None,
    }
}

fn small(v: &Value) -> Option<i32> {
    int(v).and_then(|n| i32::try_from(n).ok())
}

fn text(v: &Value) -> Option<&str> {
    v.as_str().map(str::trim).filter(|s| !s.is_empty())
}

fn hex(v: &Value) -> Option<u64> {
    let s = text(v)?;
    u64::from_str_radix(s.trim_start_matches("0x"), 16).ok()
}

/// Puts what changed over what was known. Lists of numbered things (AMS,
/// slots, nozzles) change one by one.
fn merge(into: &mut Value, new: Value) {
    match (into, new) {
        (Value::Object(old), Value::Object(new)) => {
            for (k, v) in new {
                match old.get_mut(&k) {
                    Some(o) => merge(o, v),
                    None => {
                        old.insert(k, v);
                    }
                }
            }
        }
        (Value::Array(old), Value::Array(new))
            if !new.is_empty() && new.iter().chain(old.iter()).all(|v| v.get("id").is_some()) =>
        {
            for v in new {
                let id = int(&v["id"]);
                match old.iter_mut().find(|o| int(&o["id"]) == id) {
                    Some(o) => merge(o, v),
                    None => old.push(v),
                }
            }
        }
        (old, new) => *old = new,
    }
}

/// Colour as `RRGGBBAA`.
fn color(v: &Value) -> Option<[u8; 3]> {
    let s = text(v)?.trim_start_matches('#');
    let part = |i: usize| u8::from_str_radix(s.get(i..i + 2)?, 16).ok();
    Some([part(0)?, part(2)?, part(4)?])
}

/// The two halves of a packed temperature: now and wanted.
fn packed(v: &Value) -> Option<(i32, i32)> {
    let n = u32::try_from(int(v)?).ok()?;
    Some(((n & 0xffff) as i32, (n >> 16) as i32))
}

/// Fans count from 0 to 15.
fn fan(v: &Value) -> Option<u8> {
    let n = int(v)?.clamp(0, 15);
    // The screen of the printer rounds to tens as well.
    u8::try_from((n * 100 + 7) / 15)
        .ok()
        .map(|p| (p + 5) / 10 * 10)
}

fn fold(text: &str) -> i64 {
    // FNV-1a, cut to what JavaScript counts exactly.
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    for b in text.bytes() {
        h = (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3);
    }
    i64::try_from((h & ((1 << 52) - 1)).max(1)).unwrap_or(1)
}

fn stage_of(code: i64) -> Option<Stage> {
    Some(match code {
        1 | 8 | 40 | 47 | 48 | 52 | 53 => match code {
            8 => Stage::Calibrating,
            _ => Stage::Levelling,
        },
        2 | 7 | 49 | 54 | 58 => Stage::Heating,
        3 | 12 | 18 | 19 | 25 | 31 | 36 | 37 | 38 | 39 | 51 => Stage::Calibrating,
        4 | 22 | 24 => Stage::ChangingFilament,
        5 | 30 => Stage::PausedByFile,
        6 => Stage::FilamentOut,
        9 | 10 | 11 | 41 | 42 => Stage::Inspecting,
        13 => Stage::Homing,
        14 => Stage::Cleaning,
        15 | 29 | 50 => Stage::Cooling,
        16 => Stage::PausedByUser,
        17 => Stage::CoverOpen,
        20 | 21 | 28 => Stage::TemperatureFault,
        23 => Stage::LostSteps,
        26 => Stage::AmsLost,
        27 | 32 | 33 | 34 => Stage::Fault,
        35 => Stage::NozzleClogged,
        _ => return None,
    })
}

impl Stage {
    /// Whether it is a reason to have stopped, not a step of the print.
    fn stops(self) -> bool {
        matches!(
            self,
            Self::PausedByUser
                | Self::PausedByFile
                | Self::FilamentOut
                | Self::CoverOpen
                | Self::TemperatureFault
                | Self::NozzleClogged
                | Self::AmsLost
                | Self::LostSteps
                | Self::Fault
        )
    }
}

impl Report {
    /// Takes a message of the printer. Says whether it was about its state.
    pub fn take(&mut self, message: &mut Value) -> bool {
        if message["info"]["command"] == "get_version" {
            if let Value::Array(m) = message["info"]["module"].take() {
                self.modules = m;
            }
            return true;
        }
        if message["print"]["command"] != "push_status" {
            return false;
        }
        let new = message["print"].take();
        let was = self.working();
        // 0 is everything there is; what it leaves out is gone.
        if int(&new["msg"]) == Some(0) && new.get("gcode_state").is_some() {
            self.print = new;
        } else {
            if !self.print.is_object() {
                self.print = Value::Object(Map::new());
            }
            merge(&mut self.print, new);
        }
        if self.working() && !was {
            self.runs += 1;
        }
        true
    }

    /// The printer said how it is at least once.
    pub fn known(&self) -> bool {
        self.print.get("gcode_state").is_some()
    }

    fn gcode_state(&self) -> &str {
        text(&self.print["gcode_state"]).unwrap_or_default()
    }

    pub fn working(&self) -> bool {
        matches!(
            self.gcode_state(),
            "PREPARE" | "SLICING" | "RUNNING" | "PAUSE"
        )
    }

    pub fn paused(&self) -> bool {
        self.gcode_state() == "PAUSE"
    }

    /// Whether orders have to be signed by Bambu Lab's own programs.
    pub fn signed_orders(&self) -> Option<bool> {
        hex(&self.print["fun"]).map(|f| f & SIGNED_ORDERS != 0)
    }

    /// Marks the last print, to know later whether another one began.
    pub fn stamp(&self) -> i64 {
        fold(&format!("{}/{}", self.runs, self.job_key()))
    }

    fn job_key(&self) -> String {
        let part = |k: &str| match &self.print[k] {
            Value::String(s) => s.clone(),
            Value::Number(n) => n.to_string(),
            _ => String::new(),
        };
        match part("subtask_id") {
            id if !id.is_empty() && id != "0" => id,
            _ => format!("{}/{}", part("gcode_file"), part("subtask_name")),
        }
    }

    pub fn print_error(&self) -> Option<i64> {
        int(&self.print["print_error"]).filter(|&e| e != 0)
    }

    pub fn subtask_id(&self) -> String {
        match &self.print["subtask_id"] {
            Value::String(s) => s.clone(),
            Value::Number(n) => n.to_string(),
            _ => "0".into(),
        }
    }

    fn extruder(&self) -> (Option<u8>, Vec<&Value>) {
        let e = &self.print["device"]["extruder"];
        let current = int(&e["state"]).and_then(|s| u8::try_from((s >> 4) & 0xf).ok());
        let info = e["info"].as_array().map(|a| a.iter().collect());
        (current, info.unwrap_or_default())
    }

    /// The nozzle in use on a printer with two.
    pub fn active_nozzle(&self) -> u8 {
        self.extruder().0.filter(|&n| n < 2).unwrap_or(0)
    }

    fn nozzles(&self) -> Vec<Nozzle> {
        let (current, info) = self.extruder();
        let mut all: Vec<Nozzle> = info
            .iter()
            .filter_map(|e| {
                let id = u8::try_from(int(&e["id"])?).ok()?;
                let (temp, target) = packed(&e["temp"])?;
                Some(Nozzle {
                    id,
                    temp,
                    target,
                    active: current == Some(id),
                })
            })
            .filter(|n| n.id < 2)
            .collect();
        all.sort_by_key(|n| n.id);
        all
    }

    fn temperatures(&self, model: &Model) -> Temperatures {
        let p = &self.print;
        let nozzles = self.nozzles();
        let active = nozzles.iter().find(|n| n.active).or(nozzles.first());
        let bed = packed(&p["device"]["bed"]["info"]["temp"]);
        let chamber = packed(&p["device"]["ctc"]["info"]["temp"]);
        Temperatures {
            nozzle: active.map(|n| n.temp).or(small(&p["nozzle_temper"])),
            target_nozzle: active
                .map(|n| n.target)
                .or(small(&p["nozzle_target_temper"])),
            bed: bed.map(|b| b.0).or(small(&p["bed_temper"])),
            target_bed: bed.map(|b| b.1).or(small(&p["bed_target_temper"])),
            nozzle_limit: Some([0, model.nozzle_max]),
            bed_limit: Some([0, model.bed_max]),
            nozzles: if model.dual { nozzles } else { Vec::new() },
            chamber: chamber
                .map(|c| c.0)
                .or(small(&p["chamber_temper"]))
                .filter(|_| model.chamber),
            target_chamber: chamber.map(|c| c.1).filter(|_| model.chamber_max.is_some()),
            chamber_limit: model.chamber_max.map(|m| [0, m]),
        }
    }

    /// The tray each nozzle has loaded, for the nozzle in use first.
    fn loaded(&self, dual: bool) -> Vec<Tray> {
        if dual {
            let (_, info) = self.extruder();
            return info
                .iter()
                .filter_map(|e| int(&e["snow"]))
                .map(|n| Tray {
                    ams: (n >> 8) & 0xff,
                    slot: n & 0xff,
                })
                .collect();
        }
        int(&self.print["ams"]["tray_now"])
            .map(|n| {
                if n >= AMS_HT {
                    Tray { ams: n, slot: 0 }
                } else {
                    Tray {
                        ams: n / 4,
                        slot: n % 4,
                    }
                }
            })
            .into_iter()
            .collect()
    }

    /// Every slot, in the order the app numbers them.
    pub fn trays(&self, model: &Model) -> Vec<(Tray, Slot, Option<u8>)> {
        let mut found = Vec::new();
        for b in self.boxes(model) {
            for (i, s) in b.slots.into_iter().enumerate() {
                let slot = i64::try_from(i).unwrap_or(0);
                found.push((Tray { ams: b.id, slot }, s, b.nozzle));
            }
        }
        found
    }

    pub fn boxes(&self, model: &Model) -> Vec<AmsBox> {
        let ams = &self.print["ams"];
        let there = hex(&ams["ams_exist_bits"]);
        let full = hex(&ams["tray_exist_bits"]);
        let known = hex(&ams["tray_is_bbl_bits"]);
        let loaded = self.loaded(model.dual);
        let mut out = Vec::new();
        let mut index = 0u32;
        let mut units: Vec<&Value> = ams["ams"].as_array().into_iter().flatten().collect();
        units.sort_by_key(|u| int(&u["id"]));
        for unit in units {
            let Some(id) = int(&unit["id"]) else { continue };
            let ht = id >= AMS_HT;
            // Unplugged ones stay in the list on some firmwares.
            let bit = if ht { id - AMS_HT + 4 } else { id };
            if there.is_some_and(|t| t != 0 && t >> bit & 1 == 0) {
                continue;
            }
            let info = hex(&unit["info"]);
            let kind = info.map_or(if ht { 4 } else { 0 }, |i| i & 0xf);
            let trays = unit["tray"].as_array().map_or(&[][..], Vec::as_slice);
            let count: i64 = if ht { 1 } else { 4 };
            let slots = (0..count)
                .map(|n| {
                    let t = trays.iter().find(|t| int(&t["id"]) == Some(n));
                    let bit = if ht { id - AMS_HT + 16 } else { id * 4 + n };
                    let has = |bits: Option<u64>| bits.map(|b| b >> bit & 1 == 1);
                    let named = t.is_some_and(|t| text(&t["tray_type"]).is_some());
                    let s = slot(index, t, has(full).unwrap_or(named), has(known));
                    index += 1;
                    s
                })
                .collect();
            let hot = matches!(kind, 3 | 4);
            out.push(AmsBox {
                id,
                name: Some(
                    match kind {
                        2 => "AMS lite",
                        3 => "AMS 2 Pro",
                        4 => "AMS HT",
                        _ => "AMS",
                    }
                    .to_owned(),
                ),
                temp: small(&unit["temp"]).filter(|&t| t > 0),
                // The lite is open and measures nothing.
                humidity: small(&unit["humidity_raw"]).filter(|&h| h > 0 && kind != 2),
                loaded_slot: loaded
                    .iter()
                    .find(|t| t.ams == id)
                    .and_then(|t| i32::try_from(t.slot).ok()),
                auto_feed: None,
                drying: hot.then(|| drying(unit)),
                slots,
                external: false,
                dry_max: hot.then_some(if kind == 4 { 85 } else { 65 }),
                nozzle: info
                    .filter(|_| model.dual)
                    .and_then(|i| u8::try_from(i >> 8 & 0xf).ok())
                    .filter(|&n| n < 2),
            });
        }
        for t in self.outside(model) {
            let id = if model.dual {
                int(&t["id"]).unwrap_or(255)
            } else {
                254
            };
            out.push(AmsBox {
                id,
                name: None,
                temp: None,
                humidity: None,
                loaded_slot: loaded.iter().any(|l| l.ams == id).then_some(0),
                auto_feed: None,
                drying: None,
                // Nothing tells whether a spool hangs there: the person does.
                slots: vec![slot(index, Some(t), true, Some(false))],
                external: true,
                dry_max: None,
                nozzle: model.dual.then_some(u8::from(id == 254)),
            });
            index += 1;
        }
        out
    }

    fn outside(&self, model: &Model) -> Vec<&Value> {
        if let Some(all) = self.print["vir_slot"].as_array().filter(|a| !a.is_empty()) {
            return all.iter().take(if model.dual { 2 } else { 1 }).collect();
        }
        let one = &self.print["vt_tray"];
        one.is_object().then_some(one).into_iter().collect()
    }

    pub fn fans(&self, model: &Model) -> Fans {
        let p = &self.print;
        Fans {
            part: fan(&p["cooling_fan_speed"]),
            aux: fan(&p["big_fan1_speed"]).filter(|_| model.aux_fan),
            chamber: fan(&p["big_fan2_speed"]).filter(|_| model.chamber_fan),
        }
    }

    pub fn light(&self) -> Option<bool> {
        let all = self.print["lights_report"].as_array()?;
        let l = all.iter().find(|l| l["node"] == "chamber_light")?;
        Some(l["mode"] != "off")
    }

    pub fn camera_off(&self, model: &Model) -> bool {
        model.camera == CameraKind::Rtsp
            && text(&self.print["ipcam"]["rtsp_url"]).is_some_and(|u| u == "disable")
    }

    fn alerts(&self) -> Vec<Alert> {
        let mut out: Vec<Alert> = self.print["hms"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|h| {
                let part = |v: &Value| u32::try_from(int(v)?).ok();
                let (attr, code) = (part(&h["attr"])?, part(&h["code"])?);
                let name = format!(
                    "{:04X}_{:04X}_{:04X}_{:04X}",
                    attr >> 16,
                    attr & 0xffff,
                    code >> 16,
                    code & 0xffff
                );
                Some(Alert {
                    url: format!("https://wiki.bambulab.com/en/x1/troubleshooting/hmscode/{name}"),
                    code: name,
                    severity: u8::try_from(code >> 16).unwrap_or(4).clamp(1, 4),
                })
            })
            .collect();
        if let Some(e) = self.print_error().filter(|e| !CANCELLED.contains(e)) {
            out.push(Alert {
                code: format!("{:04X}_{:04X}", e >> 16 & 0xffff, e & 0xffff),
                url: "https://wiki.bambulab.com/en/hms/home".into(),
                severity: 2,
            });
        }
        out.sort_by_key(|a| a.severity);
        out
    }

    fn device(&self, model: &Model, serial: &str) -> Device {
        let version = |m: &&Value| text(&m["sw_ver"]).map(str::to_owned);
        let ace_firmware = self
            .modules
            .iter()
            .filter_map(|m| {
                let name = text(&m["name"])?;
                // `ams/0`, `n3f/0` (AMS 2 Pro), `n3s/128` (AMS HT), `ams_f1/0` (lite).
                let (kind, id) = name.split_once('/')?;
                let label = match kind {
                    "ams" => "AMS",
                    "n3f" => "AMS 2 Pro",
                    "n3s" => "AMS HT",
                    "ams_f1" => "AMS lite",
                    _ => return None,
                };
                Some(AmsFirmware {
                    box_id: id.parse().ok()?,
                    name: label.into(),
                    version: version(&m)?,
                    latest_version: None,
                    update_available: false,
                })
            })
            .collect();
        Device {
            firmware: self
                .modules
                .iter()
                .find(|m| m["name"] == "ota")
                .as_ref()
                .and_then(version),
            nozzle_diameter: text(&self.print["nozzle_diameter"])
                .and_then(|s| s.parse().ok())
                .or(self.print["nozzle_diameter"].as_f64())
                .filter(|d| *d > 0.0),
            build_volume: Some(model.size),
            serial: Some(serial.to_owned()),
            ace_firmware,
            ..Device::default()
        }
    }

    pub fn detail(
        &self,
        model: &Model,
        printer: Printer,
        serial: &str,
        control: Control,
        problem: Option<String>,
    ) -> Detail {
        let online = printer.online;
        Detail {
            printer,
            ace: self.boxes(model),
            temperatures: self.temperatures(model),
            device: self.device(model, serial),
            features: Features {
                auto_leveling: Some(true),
                timelapse: Some(true),
                vibration_compensation: Some(true),
                flow_calibration: Some(true),
                camera: Some(true),
                axis_move: Some(true),
                light: Some(true),
                light_types: Vec::new(),
                ai_detection: Some(model.ai),
            },
            local: Local {
                control,
                problem,
                alerts: if online { self.alerts() } else { Vec::new() },
                fans: self.fans(model),
                light_on: self.light(),
                camera_off: self.camera_off(model),
                ai_on: self.print["xcam"]["spaghetti_detector"]
                    .as_bool()
                    .or(self.print["xcam"]["printing_monitor"].as_bool())
                    .filter(|_| model.ai),
                dual: model.dual,
            },
        }
    }

    pub fn job(&self, model: &Model, printer_id: i64, now: i64) -> Option<Job> {
        let p = &self.print;
        let stage = int(&p["stg_cur"]).and_then(stage_of);
        let layer = int(&p["layer_num"]).unwrap_or(0);
        let (state, stage) = match self.gcode_state() {
            "PREPARE" | "SLICING" => (JobState::Preparing, stage.or(Some(Stage::Downloading))),
            // Heating and levelling are part of the file on these printers.
            "RUNNING" if layer == 0 && stage.is_some_and(|s| !s.stops()) => {
                (JobState::Preparing, stage)
            }
            "RUNNING" => (JobState::Printing, stage.filter(|s| !s.stops())),
            "PAUSE" => (JobState::Paused, stage.filter(|s| s.stops())),
            "FINISH" => (JobState::Finished, None),
            "FAILED" => (JobState::Cancelled, None),
            _ => return None,
        };
        let count = |k: &str| int(&p[k]).and_then(|n| u32::try_from(n).ok());
        let t = self.temperatures(model);
        let name = text(&p["subtask_name"]).or(text(&p["gcode_file"]));
        let started = int(&p["gcode_start_time"]).filter(|&s| s > 1_500_000_000 && s <= now);
        let active = matches!(
            state,
            JobState::Printing | JobState::Paused | JobState::Preparing
        );
        Some(Job {
            project_id: fold(&self.job_key()),
            printer_id,
            name: clean_name(name.unwrap_or_default()),
            state,
            status_code: None,
            progress: if state == JobState::Finished {
                100
            } else {
                count("mc_percent").map_or(0, |n| n.min(100) as u8)
            },
            remaining_minutes: count("mc_remaining_time").filter(|_| active),
            elapsed_minutes: started
                .filter(|_| active)
                .and_then(|s| u32::try_from((now - s) / 60).ok()),
            current_layer: count("layer_num"),
            total_layers: count("total_layer_num").filter(|&n| n > 0),
            layer_height: None,
            total_time: None,
            filament_used_mm: None,
            fan_speed: self.fans(model).part,
            target_nozzle_temp: t.target_nozzle,
            target_bed_temp: t.target_bed,
            speed_mode: small(&p["spd_lvl"]).filter(|m| (1..=4).contains(m)),
            speed_modes: ["silent", "standard", "sport", "ludicrous"]
                .into_iter()
                .zip(1..)
                .map(|(title, mode)| SpeedMode {
                    mode,
                    title: title.into(),
                })
                .collect(),
            reason: None,
            image_url: None,
            stage,
            skipped: p["s_obj"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|n| int(n).and_then(|n| u32::try_from(n).ok()))
                .collect(),
        })
    }
}

fn clean_name(name: &str) -> String {
    let base = name.rsplit('/').next().unwrap_or(name);
    let base = base.strip_suffix(".3mf").unwrap_or(base);
    base.strip_suffix(".gcode").unwrap_or(base).to_owned()
}

fn slot(index: u32, t: Option<&Value>, loaded: bool, known: Option<bool>) -> Slot {
    let t = t.unwrap_or(&Value::Null);
    let tagged = text(&t["tag_uid"]).is_some_and(|u| u.bytes().any(|b| b != b'0'));
    Slot {
        index,
        material: text(&t["tray_type"])
            .filter(|_| loaded)
            .unwrap_or_default()
            .to_owned(),
        color: color(&t["tray_color"])
            .filter(|_| loaded)
            .unwrap_or([128, 128, 128]),
        loaded,
        rfid: loaded && (tagged || known == Some(true)),
        // Only a spool with a tag knows.
        remain: int(&t["remain"])
            .filter(|r| tagged && (0..=100).contains(r))
            .and_then(|r| u8::try_from(r).ok()),
    }
}

fn drying(unit: &Value) -> Drying {
    let left = int(&unit["dry_time"]).and_then(|n| u32::try_from(n).ok());
    let left = left.unwrap_or(0);
    let set = |k: &str| int(&unit["dry_setting"][k]).and_then(|n| u32::try_from(n).ok());
    Drying {
        active: left > 0,
        target_temp: set("dry_temperature").unwrap_or(0),
        duration_minutes: set("dry_duration").map_or(left, |h| (h * 60).max(left)),
        remaining_minutes: left,
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::models::find;
    use serde_json::json;

    pub fn report(print: Value) -> Report {
        let mut r = Report::default();
        let mut print = print;
        print["command"] = "push_status".into();
        assert!(r.take(&mut json!({ "print": print })));
        r
    }

    fn printer() -> Printer {
        Printer {
            id: -1,
            name: "Oficina".into(),
            model: "Bambu Lab P1S".into(),
            online: true,
            busy: false,
        }
    }

    fn p1s() -> Value {
        json!({
            "msg": 0, "gcode_state": "RUNNING", "stg_cur": 0, "mc_percent": 42,
            "mc_remaining_time": 73, "layer_num": 12, "total_layer_num": 90,
            "subtask_name": "vaso", "gcode_file": "vaso.gcode.3mf", "subtask_id": "0",
            "nozzle_temper": 219.6, "nozzle_target_temper": 220, "bed_temper": 54.9,
            "bed_target_temper": 55, "chamber_temper": 5, "cooling_fan_speed": "15",
            "big_fan1_speed": "0", "big_fan2_speed": "8", "spd_lvl": 2,
            "nozzle_diameter": "0.4", "print_error": 0,
            "lights_report": [{ "node": "chamber_light", "mode": "on" }],
            "hms": [{ "attr": 0x0300_0100u32, "code": 0x0001_0001 }],
            "ams": {
                "ams_exist_bits": "1", "tray_exist_bits": "5", "tray_now": "2",
                "ams": [{ "id": "0", "temp": "27.4", "humidity": "4", "humidity_raw": "31",
                    "tray": [
                        { "id": "0", "tray_type": "PLA", "tray_color": "FF8000FF",
                          "tag_uid": "AB12000000000000", "remain": 60 },
                        { "id": "1" },
                        { "id": "2", "tray_type": "PETG", "tray_color": "0A0B0CFF", "remain": -1 },
                        { "id": "3" }
                    ] }]
            },
            "vt_tray": { "id": "254", "tray_type": "TPU", "tray_color": "FFFFFFFF" }
        })
    }

    #[test]
    fn reads_a_printer_with_one_nozzle() {
        let r = report(p1s());
        let m = find("C12").unwrap();
        let d = r.detail(m, printer(), "S", Control::Unknown, None);
        let t = &d.temperatures;
        assert_eq!((t.nozzle, t.target_nozzle), (Some(220), Some(220)));
        assert_eq!(
            (t.bed, t.chamber),
            (Some(55), None),
            "the P1S has no chamber sensor"
        );
        assert!(t.nozzles.is_empty());
        let [ams, outside] = &d.ace[..] else {
            panic!("{:?}", d.ace)
        };
        assert_eq!(
            (ams.loaded_slot, ams.humidity, ams.temp),
            (Some(2), Some(31), Some(27))
        );
        assert_eq!(ams.slots[0].color, [255, 128, 0]);
        assert_eq!((ams.slots[0].rfid, ams.slots[0].remain), (true, Some(60)));
        assert_eq!((ams.slots[2].rfid, ams.slots[2].remain), (false, None));
        assert!(!ams.slots[1].loaded);
        assert!(outside.external && outside.slots[0].index == 4);
        assert_eq!(
            d.local.fans,
            Fans {
                part: Some(100),
                aux: Some(0),
                chamber: Some(50)
            }
        );
        assert_eq!(d.local.light_on, Some(true));
        assert_eq!(d.local.alerts[0].code, "0300_0100_0001_0001");
        assert_eq!(d.local.alerts[0].severity, 1);
        let j = r.job(m, -1, 0).unwrap();
        assert_eq!(
            (j.state, j.progress, j.remaining_minutes),
            (JobState::Printing, 42, Some(73))
        );
        assert_eq!((j.name.as_str(), j.speed_mode), ("vaso", Some(2)));
        assert_eq!(r.signed_orders(), None);
    }

    #[test]
    fn a_change_leaves_the_rest_as_it_was() {
        let mut r = report(p1s());
        let m = find("C12").unwrap();
        r.take(&mut json!({ "print": { "command": "push_status", "msg": 1, "mc_percent": 43,
            "ams": { "tray_exist_bits": "7",
                "ams": [{ "id": "0", "tray": [{ "id": "1", "tray_type": "ABS", "tray_color": "000000FF" }] }] } } }));
        let b = &r.boxes(m)[0];
        assert_eq!(b.slots[1].material, "ABS");
        assert_eq!(
            (b.slots[0].material.as_str(), b.humidity),
            ("PLA", Some(31))
        );
        assert_eq!(r.job(m, -1, 0).unwrap().progress, 43);
        // An answer to an order is not a state.
        assert!(!r.take(&mut json!({ "print": { "command": "pause", "result": "success" } })));
        // Everything again, without the AMS: it was unplugged.
        r.take(
            &mut json!({ "print": { "command": "push_status", "msg": 0, "gcode_state": "IDLE" } }),
        );
        assert!(r.boxes(m).is_empty() && r.job(m, -1, 0).is_none());
    }

    pub fn h2d() -> Value {
        json!({
            "msg": 0, "gcode_state": "IDLE", "fun": "20000000",
            "ipcam": { "rtsp_url": "disable" },
            "device": {
                "extruder": { "state": 0x112, "info": [
                    { "id": 0, "temp": (220u32 << 16) | 31, "snow": 0xff00 },
                    { "id": 1, "temp": (250u32 << 16) | 249, "snow": 0x0001 }
                ] },
                "bed": { "info": { "temp": (60u32 << 16) | 58 } },
                "ctc": { "info": { "temp": 33 } }
            },
            "ams": { "ams_exist_bits": "11", "tray_exist_bits": "1000f", "ams": [
                { "id": "0", "info": "103", "temp": "30", "humidity_raw": "20", "dry_time": 90,
                  "dry_setting": { "dry_temperature": 55, "dry_duration": 8 },
                  "tray": [{ "id": "0", "tray_type": "PLA", "tray_color": "FF0000FF" },
                           { "id": "1", "tray_type": "PETG", "tray_color": "00FF00FF" },
                           { "id": "2", "tray_type": "PLA", "tray_color": "0000FFFF" },
                           { "id": "3" }] },
                { "id": "128", "info": "4", "tray": [{ "id": "0", "tray_type": "PA-CF", "tray_color": "111111FF" }] }
            ] },
            "vir_slot": [{ "id": "254" }, { "id": "255", "tray_type": "TPU", "tray_color": "FFFFFFFF" }]
        })
    }

    #[test]
    fn reads_a_printer_with_two_nozzles() {
        let r = report(h2d());
        let m = find("O1D").unwrap();
        let d = r.detail(m, printer(), "S", Control::ReadOnly, None);
        let t = &d.temperatures;
        assert_eq!(t.nozzles.len(), 2);
        assert!(t.nozzles[1].active && !t.nozzles[0].active);
        assert_eq!(
            (t.nozzle, t.target_nozzle),
            (Some(249), Some(250)),
            "the one in use"
        );
        assert_eq!((t.bed, t.target_bed), (Some(58), Some(60)));
        assert_eq!((t.chamber, t.target_chamber), (Some(33), Some(0)));
        let feeds: Vec<_> = d.ace.iter().map(|b| (b.id, b.nozzle, b.external)).collect();
        assert_eq!(
            feeds,
            [
                (0, Some(1), false),
                (128, Some(0), false),
                (254, Some(1), true),
                (255, Some(0), true)
            ]
        );
        assert_eq!(d.ace[0].loaded_slot, Some(1));
        assert_eq!(d.ace[3].loaded_slot, Some(0));
        assert!(d.ace[0].slots[3].loaded && d.ace[0].slots[3].material.is_empty());
        let dry = d.ace[0].drying.as_ref().unwrap();
        assert_eq!(
            (dry.active, dry.remaining_minutes, dry.duration_minutes),
            (true, 90, 480)
        );
        assert_eq!(d.ace[1].slots.len(), 1);
        assert!(d.local.camera_off);
        assert_eq!(r.signed_orders(), Some(true));
        let trays: Vec<_> = r.trays(m).iter().map(|t| t.0.absolute()).collect();
        assert_eq!(trays, [0, 1, 2, 3, 128, 254, 255]);
    }

    #[test]
    fn tells_getting_ready_from_printing_and_why_it_stopped() {
        let m = find("BL-P001").unwrap();
        let at = |state: &str, stage: i64, layer: i64| {
            let r = report(
                json!({ "msg": 0, "gcode_state": state, "stg_cur": stage, "layer_num": layer }),
            );
            let j = r.job(m, -1, 0).unwrap();
            (j.state, j.stage)
        };
        assert_eq!(
            at("PREPARE", -1, 0),
            (JobState::Preparing, Some(Stage::Downloading))
        );
        assert_eq!(
            at("RUNNING", 1, 0),
            (JobState::Preparing, Some(Stage::Levelling))
        );
        assert_eq!(at("RUNNING", 0, 0), (JobState::Printing, None));
        assert_eq!(
            at("RUNNING", 4, 9),
            (JobState::Printing, Some(Stage::ChangingFilament))
        );
        assert_eq!(
            at("PAUSE", 6, 9),
            (JobState::Paused, Some(Stage::FilamentOut))
        );
        assert_eq!(at("FAILED", 0, 9), (JobState::Cancelled, None));
    }

    #[test]
    fn another_print_changes_the_stamp() {
        let mut r = report(json!({ "msg": 0, "gcode_state": "FINISH", "subtask_name": "a" }));
        let before = r.stamp();
        for state in ["RUNNING", "FINISH"] {
            r.take(&mut json!({ "print": { "command": "push_status", "msg": 1, "gcode_state": state } }));
        }
        assert_ne!(r.stamp(), before, "the same file, printed again");
    }
}
