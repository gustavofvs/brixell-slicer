//! A pretend Bambu Lab H2D on this computer, to use the app without a printer:
//!
//! `cargo run -p brixell-bambu --example fake_printer -- [--locked] [video.h264]`
//!
//! It shouts its name in the network, takes the code 12345678, heats and prints
//! what it is sent. The ports are the ones of a real printer, so it needs the
//! right to open the ones below 1024.
//!
//! What is typed here happens at the printer itself, as from its screen or
//! Bambu Connect: `print <name>`, `skip <number>`.

#[allow(dead_code)]
#[path = "../tests/fake/mod.rs"]
mod fake;

use fake::{CODE, Printer, SERIAL, h2d};
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::Duration;
use tokio::net::UdpSocket;

/// Pictures of an Annex B file written with access unit delimiters.
fn pictures(file: &[u8]) -> Vec<Vec<u8>> {
    let mut starts: Vec<usize> = file
        .windows(5)
        .enumerate()
        .filter(|(_, w)| w[..4] == [0, 0, 0, 1] && w[4] & 0x1f == 9)
        .map(|(i, _)| i)
        .collect();
    starts.push(file.len());
    starts
        .windows(2)
        .map(|w| file[w[0]..w[1]].to_vec())
        .collect()
}

/// Two temperatures in one number: the wanted one above, the one of now below.
fn towards(at: &mut Value, target: i64) {
    let now = at.as_i64().unwrap_or(25) & 0xffff;
    let next = now + (target.max(25) - now).clamp(-12, 12);
    *at = (target << 16 | next).into();
}

fn target(at: &Value) -> i64 {
    at.as_i64().unwrap_or(0) >> 16
}

/// Something done at the printer, as the order that does the same.
fn typed(p: &mut Value, line: &str) -> Option<(String, Value)> {
    let (what, rest) = line.trim().split_once(' ')?;
    match what {
        "print" => {
            let id = p["subtask_id"].as_str().and_then(|i| i.parse().ok());
            p["subtask_id"] = (id.unwrap_or(0u64) + 1).to_string().into();
            p["subtask_name"] = rest.into();
            p["gcode_state"] = "RUNNING".into();
            p["layer_num"] = 0.into();
            p["mc_percent"] = 0.into();
            p["stg_cur"] = 2.into();
            p["s_obj"] = json!([]);
            Some(("print".into(), json!({ "command": "project_file" })))
        }
        "skip" => {
            let id: u32 = rest.parse().ok()?;
            let mut all = p["s_obj"].as_array().cloned().unwrap_or_default();
            all.push(id.into());
            p["s_obj"] = all.into();
            None
        }
        _ => None,
    }
}

/// One second in the life of the printer.
fn live(p: &mut Value, orders: &[(String, Value)]) {
    let mut nozzles = [
        target(&p["device"]["extruder"]["info"][0]["temp"]),
        target(&p["device"]["extruder"]["info"][1]["temp"]),
    ];
    let mut bed = target(&p["device"]["bed"]["info"]["temp"]);
    for (_, o) in orders {
        let to = o["target_temp"].as_i64().unwrap_or(0);
        match o["command"].as_str().unwrap_or_default() {
            "set_nozzle_temp" => {
                nozzles[usize::from(o["extruder_index"] == 1)] = to;
            }
            "gcode_line" => {
                let line = o["param"].as_str().unwrap_or_default();
                if let Some(to) = line.trim().strip_prefix("M140 S") {
                    bed = to.parse().unwrap_or(bed);
                }
            }
            "project_file" => {
                nozzles = [220, 220];
                bed = 60;
                p["total_layer_num"] = 120.into();
                p["mc_remaining_time"] = 24.into();
            }
            "stop" => {
                nozzles = [0, 0];
                bed = 0;
            }
            _ => {}
        }
    }
    let info = &mut p["device"]["extruder"]["info"];
    towards(&mut info[0]["temp"], nozzles[0]);
    towards(&mut info[1]["temp"], nozzles[1]);
    let hot = nozzles[0] > 0 && info[0]["temp"].as_i64().unwrap_or(0) & 0xffff >= nozzles[0];
    towards(&mut p["device"]["bed"]["info"]["temp"], bed);
    if p["gcode_state"] == "RUNNING" && hot {
        let layer = p["layer_num"].as_i64().unwrap_or(0) + 1;
        p["stg_cur"] = 0.into();
        p["layer_num"] = layer.min(120).into();
        p["mc_percent"] = (layer * 100 / 120).min(100).into();
        p["mc_remaining_time"] = (24 - layer / 5).max(0).into();
        if layer >= 120 {
            p["gcode_state"] = "FINISH".into();
        }
    }
}

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let locked = args.iter().any(|a| a == "--locked");
    let mut state = h2d();
    if locked {
        // New firmware out of developer mode says it only takes signed orders.
        state["fun"] = "20000000".into();
    }
    let mut printer = Printer::new(state, locked);
    if let Some(file) = args.iter().find(|a| !a.starts_with("--")) {
        printer.video = pictures(&std::fs::read(file)?);
    }
    let printer = Arc::new(printer);
    printer.serve("127.0.0.1", [8883, 990, 6000, 322]).await;
    println!("H2D at 127.0.0.1, code {CODE}");

    let voice = UdpSocket::bind("127.0.0.1:0").await?;
    let hello = format!(
        "NOTIFY * HTTP/1.1\r\nLocation: 127.0.0.1\r\nUSN: {SERIAL}\r\nDevModel.bambu.com: O1D\r\nDevName.bambu.com: H2D\r\nDevConnect.bambu.com: lan\r\n\r\n"
    );
    let (tx, screen) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for line in std::io::stdin().lines().map_while(Result::ok) {
            let _ = tx.send(line);
        }
    });
    let mut heard = 0;
    loop {
        // Nobody listening is fine: the app only does it while it searches.
        let _ = voice.send_to(hello.as_bytes(), "127.0.0.1:2021").await;
        let mut new = printer.orders.lock().unwrap()[heard..].to_vec();
        heard += new.len();
        for (part, order) in &new {
            println!("{}", json!({ part.as_str(): order }));
        }
        let files: Vec<_> = std::mem::take(&mut *printer.files.lock().unwrap());
        for (name, data) in files {
            println!("file {name}: {} bytes", data.len());
        }
        printer.change(|p| {
            new.extend(screen.try_iter().filter_map(|line| typed(p, &line)));
            live(p, &new);
        });
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
}
