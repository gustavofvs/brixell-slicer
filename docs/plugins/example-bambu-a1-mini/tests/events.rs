use bambu_a1_mini::answer;
use serde_json::{Value, json};

fn event(state: Value, event: Value) -> Value {
    answer(&json!({
        "api": 1, "now": 0, "settings": { "host": "192.168.0.20", "serial": "TEST123" },
        "state": state, "event": event,
    }))
}

#[test]
fn a_partial_report_keeps_what_was_known() {
    let full =
        json!({ "print": { "gcode_state": "RUNNING", "mc_percent": 40, "bed_temper": 60.0 } });
    let first = event(
        Value::Null,
        json!({ "type": "message", "connection": "printer", "payload": full }),
    );
    let change = json!({ "print": { "mc_percent": 41 } });
    let second = event(
        first["state"].clone(),
        json!({ "type": "message", "connection": "printer", "payload": change }),
    );
    assert_eq!(second["status"]["state"], "printing");
    assert_eq!(second["status"]["job"]["progress"], 41);
    assert_eq!(second["status"]["temperatures"]["bed"], 60.0);
}

#[test]
fn printing_uploads_first_and_starts_after() {
    let out = event(
        json!({}),
        json!({
            "type": "print",
            "job": { "name": "Boat", "fileName": "boat.gcode.3mf", "filaments": [{ "index": 0, "slot": 2 }] },
            "options": { "bedLeveling": true },
        }),
    );
    assert_eq!(out["actions"][0]["type"], "ftp.upload");
    let order = &out["actions"][1]["payload"]["print"];
    assert_eq!(order["url"], "file:///sdcard/boat.gcode.3mf");
    assert_eq!(order["ams_mapping"], json!([2]));
    assert_eq!(order["bed_leveling"], true);
}

#[test]
fn unknown_commands_are_refused() {
    let out = event(json!({}), json!({ "type": "command", "command": "fly" }));
    assert_eq!(out["error"]["code"], "unsupported");
}
