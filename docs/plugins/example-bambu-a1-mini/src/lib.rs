use extism_pdk::{FnResult, Json, plugin_fn};
use serde_json::{Value, json};

/// The only function the app calls: one event in, one answer out.
#[plugin_fn]
pub fn handle(Json(input): Json<Value>) -> FnResult<Json<Value>> {
    Ok(Json(answer(&input)))
}

/// Plain function, so `cargo test` can call it without the app or a printer.
pub fn answer(input: &Value) -> Value {
    let serial = input["settings"]["serial"].as_str().unwrap_or_default();
    // Everything the printer has reported so far. The app stores it for us.
    let mut state = if input["state"].is_object() {
        input["state"].clone()
    } else {
        json!({})
    };
    let event = &input["event"];
    let mut actions = vec![];

    match event["type"].as_str().unwrap_or_default() {
        // Connected: ask once for the full report. After that only changes arrive.
        "start" => {
            state = json!({});
            actions.push(send(
                serial,
                json!({ "pushing": {
                    "sequence_id": "0", "command": "pushall", "version": 1, "push_target": 1
                }}),
            ));
        }
        "message" => {
            if let Some(report) = event["payload"].get("print") {
                merge(&mut state, report);
            }
        }
        "command" => match command(event) {
            Some(order) => actions.push(send(serial, order)),
            None => return json!({ "state": state, "error": { "code": "unsupported" } }),
        },
        "print" => {
            let job = &event["job"];
            let file = job["fileName"].as_str().unwrap_or("print.gcode.3mf");
            actions.push(json!({
                "type": "ftp.upload", "connection": "files", "file": "job", "path": format!("/{file}")
            }));
            actions.push(send(serial, start_print(file, event)));
        }
        // An event from a newer app version: ignore it.
        _ => {}
    }

    json!({ "status": status(&state), "state": state, "actions": actions })
}

fn send(serial: &str, payload: Value) -> Value {
    json!({
        "type": "mqtt.publish",
        "connection": "printer",
        "topic": format!("device/{serial}/request"),
        "qos": 1,
        "payload": payload,
    })
}

fn command(event: &Value) -> Option<Value> {
    let print = |command: &str, param: &str| json!({ "print": { "sequence_id": "0", "command": command, "param": param } });
    Some(match event["command"].as_str()? {
        c @ ("pause" | "resume" | "stop") => print(c, ""),
        "setTemperature" => {
            let value = event["value"].as_u64()?;
            match event["target"].as_str()? {
                "nozzle" => print("gcode_line", &format!("M104 S{value}\n")),
                "bed" => print("gcode_line", &format!("M140 S{value}\n")),
                _ => return None,
            }
        }
        _ => return None,
    })
}

fn start_print(file: &str, event: &Value) -> Value {
    // One entry per filament of the file: which AMS Lite slot feeds it.
    let slots: Vec<Value> = event["job"]["filaments"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|f| f["slot"].as_i64().unwrap_or(-1).into())
        .collect();
    let options = &event["options"];
    let on = |name: &str| options[name].as_bool().unwrap_or(false);
    json!({ "print": {
        "sequence_id": "0",
        "command": "project_file",
        "param": "Metadata/plate_1.gcode",
        "url": format!("file:///sdcard/{file}"),
        "subtask_name": event["job"]["name"],
        "project_id": "0", "profile_id": "0", "task_id": "0", "subtask_id": "0",
        "bed_type": "auto",
        "bed_leveling": on("bedLeveling"),
        "flow_cali": on("flowCalibration"),
        "vibration_cali": on("vibrationCalibration"),
        "layer_inspect": false,
        "timelapse": on("timelapse"),
        "use_ams": slots.iter().any(|s| s != &json!(-1)),
        "ams_mapping": slots,
    }})
}

/// Copies what changed over what we already knew.
fn merge(known: &mut Value, change: &Value) {
    match (known, change) {
        (Value::Object(k), Value::Object(c)) => {
            for (key, value) in c {
                merge(k.entry(key.clone()).or_insert(Value::Null), value);
            }
        }
        (k, c) => *k = c.clone(),
    }
}

/// Translates the printer's words into the app's.
fn status(report: &Value) -> Value {
    let Some(raw) = report["gcode_state"].as_str() else {
        return json!({ "state": "unknown" });
    };
    let state = match raw {
        "IDLE" => "idle",
        "PREPARE" | "SLICING" => "preparing",
        "RUNNING" => "printing",
        "PAUSE" => "paused",
        "FINISH" => "finished",
        "FAILED" => "failed",
        _ => "unknown",
    };
    let slots: Vec<Value> = report["ams"]["ams"][0]["tray"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| {
            let index: u32 = t["id"].as_str()?.parse().ok()?;
            let material = t["tray_type"].as_str().filter(|m| !m.is_empty());
            // "DFE2E3FF": red, green, blue, opacity.
            let color = t["tray_color"].as_str().and_then(|c| c.get(..6)).map(|c| format!("#{c}"));
            Some(json!({ "index": index, "loaded": material.is_some(), "material": material, "color": color }))
        })
        .collect();
    json!({
        "state": state,
        "job": {
            "name": report["subtask_name"],
            "progress": report["mc_percent"],
            "remainingMinutes": report["mc_remaining_time"],
            "currentLayer": report["layer_num"],
            "totalLayers": report["total_layer_num"],
        },
        "temperatures": {
            "nozzle": report["nozzle_temper"],
            "targetNozzle": report["nozzle_target_temper"],
            "bed": report["bed_temper"],
            "targetBed": report["bed_target_temper"],
        },
        "slots": slots,
    })
}
