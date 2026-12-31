//! The messages a printer understands. [`crate::Link`] numbers and sends them.

use crate::models::Model;
pub use crate::state::Tray;
use crate::view::{AiSettings, FanChannel, JobControl, MoveAxis, MoveDirection};
use crate::{BambuError, Result};
use serde_json::{Value, json};

/// Part of the printer an order is for, and the order without its number.
#[derive(Debug, Clone, PartialEq)]
pub struct Order {
    pub to: &'static str,
    pub body: Value,
}

fn print(body: Value) -> Order {
    Order { to: "print", body }
}

fn system(body: Value) -> Order {
    Order { to: "system", body }
}

pub(crate) fn push_all() -> Order {
    Order {
        to: "pushing",
        body: json!({ "command": "pushall", "version": 1, "push_target": 1 }),
    }
}

pub(crate) fn versions() -> Order {
    Order {
        to: "info",
        body: json!({ "command": "get_version" }),
    }
}

pub fn gcode(lines: &str) -> Order {
    print(json!({ "command": "gcode_line", "param": format!("{lines}\n") }))
}

pub fn control(what: JobControl) -> Order {
    let command = match what {
        JobControl::Pause => "pause",
        JobControl::Resume => "resume",
        JobControl::Stop => "stop",
    };
    print(json!({ "command": command, "param": "" }))
}

/// Leaves out the parts with these numbers for the rest of the print.
pub fn skip(parts: &[u32]) -> Order {
    print(json!({ "command": "skip_objects", "obj_list": parts }))
}

/// 1 silent, 2 standard, 3 sport, 4 ludicrous.
pub fn speed(mode: i32) -> Result<Order> {
    if !(1..=4).contains(&mode) {
        return Err(BambuError::Unsupported);
    }
    Ok(print(
        json!({ "command": "print_speed", "param": mode.to_string() }),
    ))
}

/// Heats a nozzle: 0 is the right one, or the only one.
pub fn nozzle(model: &Model, nozzle: u8, celsius: i32) -> Result<Order> {
    let t = celsius.clamp(0, model.nozzle_max);
    if !model.dual {
        return Ok(gcode(&format!("M104 S{t}")));
    }
    if nozzle > 1 {
        return Err(BambuError::Unsupported);
    }
    Ok(print(json!({
        "command": "set_nozzle_temp", "extruder_index": nozzle, "target_temp": t
    })))
}

pub fn bed(model: &Model, celsius: i32) -> Order {
    gcode(&format!("M140 S{}", celsius.clamp(0, model.bed_max)))
}

pub fn chamber(model: &Model, celsius: i32) -> Result<Order> {
    let max = model.chamber_max.ok_or(BambuError::Unsupported)?;
    Ok(print(json!({
        "command": "set_ctt", "ctt_val": celsius.clamp(0, max), "temper_check": true
    })))
}

pub fn fan(model: &Model, channel: FanChannel, percent: u8) -> Result<Order> {
    let port = match channel {
        FanChannel::Part => 1,
        FanChannel::Aux if model.aux_fan => 2,
        FanChannel::Box if model.chamber_fan => 3,
        _ => return Err(BambuError::Unsupported),
    };
    let s = u32::from(percent.min(100)) * 255 / 100;
    Ok(gcode(&format!("M106 P{port} S{s}")))
}

/// Moves from where the head is. The limits of the printer stay on.
pub fn step(axis: MoveAxis, direction: MoveDirection, millimetres: u32) -> Result<Order> {
    if direction == MoveDirection::Home {
        return Ok(gcode(match axis {
            MoveAxis::X => "G28 X",
            MoveAxis::Y => "G28 Y",
            MoveAxis::Xy => "G28 X Y",
            // Z is found with the head over the middle: all of them go.
            MoveAxis::Z => "G28",
        }));
    }
    let (letter, feed) = match axis {
        MoveAxis::X => ('X', 3000),
        MoveAxis::Y => ('Y', 3000),
        MoveAxis::Z => ('Z', 900),
        MoveAxis::Xy => return Err(BambuError::Unsupported),
    };
    let sign = if direction == MoveDirection::Negative {
        "-"
    } else {
        ""
    };
    let mm = millimetres.min(100);
    Ok(gcode(&format!(
        "M211 S\nM211 X1 Y1 Z1\nM1002 push_ref_mode\nG91\nG1 {letter}{sign}{mm}.0 F{feed}\nM1002 pop_ref_mode\nM211 R"
    )))
}

pub fn motors_off() -> Order {
    gcode("M18")
}

pub fn light(on: bool) -> Order {
    system(json!({
        "command": "ledctrl", "led_node": "chamber_light",
        "led_mode": if on { "on" } else { "off" },
        "led_on_time": 500, "led_off_time": 500, "loop_times": 0, "interval_time": 0
    }))
}

/// The other lamp of the big printers.
pub(crate) fn second_light(on: bool) -> Order {
    let mut o = light(on);
    o.body["led_node"] = "chamber_light2".into();
    o
}

pub fn load(tray: Tray) -> Order {
    print(json!({
        "command": "ams_change_filament", "target": tray.absolute(),
        "ams_id": tray.ams, "slot_id": if tray.outside() { 0 } else { tray.slot },
        "curr_temp": -1, "tar_temp": -1, "soft_temp": 0
    }))
}

pub fn unload(from: Option<Tray>) -> Order {
    print(json!({
        "command": "ams_change_filament", "target": 255,
        "ams_id": from.map_or(255, |t| t.ams), "slot_id": 255,
        "curr_temp": 210, "tar_temp": 210, "soft_temp": 0
    }))
}

/// Bambu Lab's number for a generic filament, and the temperatures it takes.
fn generic(material: &str) -> Option<(&'static str, i32, i32)> {
    let m = material.to_uppercase();
    let has = |p: &str| m.starts_with(p);
    Some(if has("PLA-CF") {
        ("GFL98", 190, 240)
    } else if has("PLA") {
        ("GFL99", 190, 240)
    } else if has("PETG-CF") || has("PET-CF") {
        ("GFG98", 220, 270)
    } else if has("PETG") {
        ("GFG99", 220, 270)
    } else if has("ABS") {
        ("GFB99", 240, 280)
    } else if has("ASA") {
        ("GFB98", 240, 280)
    } else if has("TPU") {
        ("GFU99", 200, 250)
    } else if has("PA-CF") || has("PAHT-CF") {
        ("GFN98", 270, 300)
    } else if has("PA") {
        ("GFN99", 270, 300)
    } else if has("PC") {
        ("GFC99", 260, 290)
    } else if has("PVA") {
        ("GFS99", 190, 240)
    } else if has("HIPS") {
        ("GFS98", 220, 270)
    } else {
        return None;
    })
}

/// Tells the printer what is in a slot without a tag.
pub fn describe(tray: Tray, material: &str, color: [u8; 3]) -> Result<Order> {
    let (id, min, max) = generic(material).ok_or(BambuError::Material)?;
    let [r, g, b] = color;
    Ok(print(json!({
        "command": "ams_filament_setting", "ams_id": tray.ams,
        "slot_id": if tray.outside() { 0 } else { tray.slot },
        "tray_id": if tray.outside() { 254 } else { tray.slot },
        "tray_info_idx": id, "setting_id": "", "tray_type": material.to_uppercase(),
        "tray_color": format!("{r:02X}{g:02X}{b:02X}FF"),
        "nozzle_temp_min": min, "nozzle_temp_max": max
    })))
}

pub fn read_tag(tray: Tray) -> Order {
    print(json!({ "command": "ams_get_rfid", "ams_id": tray.ams, "slot_id": tray.slot }))
}

/// Dries what is in an AMS that heats. `None` stops it.
pub fn dry(ams: i64, how: Option<(u32, u32)>, filament: &str) -> Order {
    let (temp, minutes) = how.unwrap_or((0, 0));
    print(json!({
        "command": "ams_filament_drying", "ams_id": ams, "mode": i32::from(how.is_some()),
        "filament": filament, "temp": temp, "cooling_temp": if how.is_some() { 40 } else { 0 },
        "duration": minutes.div_ceil(60).min(24), "humidity": 0, "rotate_tray": false,
        "close_power_conflict": false
    }))
}

pub fn watch(ai: AiSettings) -> Order {
    Order {
        to: "xcam",
        body: json!({
            "command": "xcam_control_set", "module_name": "spaghetti_detector",
            "control": ai.enabled, "enable": ai.enabled, "print_halt": ai.notice_mode > 0,
            "halt_print_sensitivity": match ai.sensitivity { 0 => "low", 1 => "medium", _ => "high" }
        }),
    }
}

pub(crate) fn clear_error(code: i64, subtask: &str) -> Order {
    print(json!({ "command": "clean_print_error", "subtask_id": subtask, "print_error": code }))
}

pub(crate) fn dismiss(code: i64) -> Order {
    system(json!({
        "command": "uiop", "name": "print_error", "action": "close", "source": 1,
        "type": "dialog", "err": format!("{code:08X}")
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::find;

    #[test]
    fn stays_inside_what_the_printer_takes() {
        let (mini, h2d) = (find("N1").unwrap(), find("O1D").unwrap());
        assert_eq!(bed(mini, 200).body["param"], "M140 S80\n");
        assert_eq!(nozzle(mini, 0, 999).unwrap().body["param"], "M104 S300\n");
        let left = nozzle(h2d, 1, 220).unwrap().body;
        assert_eq!(
            (&left["extruder_index"], &left["target_temp"]),
            (&json!(1), &json!(220))
        );
        assert!(nozzle(h2d, 2, 220).is_err());
        assert!(chamber(mini, 40).is_err());
        assert_eq!(chamber(h2d, 90).unwrap().body["ctt_val"], 65);
        assert!(fan(mini, FanChannel::Aux, 50).is_err());
        assert_eq!(
            fan(h2d, FanChannel::Box, 100).unwrap().body["param"],
            "M106 P3 S255\n"
        );
        assert!(speed(5).is_err());
    }

    #[test]
    fn a_step_keeps_the_limits_on() {
        let o = step(MoveAxis::Z, MoveDirection::Negative, 5000).unwrap();
        let line = o.body["param"].as_str().unwrap();
        assert!(
            line.contains("M211 X1 Y1 Z1") && line.contains("G1 Z-100.0"),
            "{line}"
        );
        assert!(line.ends_with("M211 R\n"));
        let home = step(MoveAxis::Z, MoveDirection::Home, 0).unwrap();
        assert_eq!(home.body["param"], "G28\n");
    }

    #[test]
    fn names_slots_as_the_printer_does() {
        let o = load(Tray { ams: 1, slot: 2 }).body;
        assert_eq!(
            (&o["target"], &o["ams_id"], &o["slot_id"]),
            (&json!(6), &json!(1), &json!(2))
        );
        assert_eq!(load(Tray { ams: 128, slot: 0 }).body["target"], 128);
        let o = describe(Tray { ams: 0, slot: 3 }, "PETG", [255, 0, 16])
            .unwrap()
            .body;
        assert_eq!(
            (&o["tray_info_idx"], &o["tray_color"]),
            (&json!("GFG99"), &json!("FF0010FF"))
        );
        assert!(describe(Tray { ams: 0, slot: 0 }, "???", [0; 3]).is_err());
    }
}
