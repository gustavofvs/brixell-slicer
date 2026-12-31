//! The whole way against the pretend printer: in, watching, ordering,
//! printing and the camera.

mod fake;

use brixell_bambu::camera::{Frame, watch};
use brixell_bambu::send::{Print, remote_name};
use brixell_bambu::view::{Control, JobControl, JobState, PrintOptions, SlotMapping, Stage};
use brixell_bambu::{Access, BambuError, Link, Pins, Ports, identify, models, orders};
use fake::{CODE, Printer, SERIAL, h2d};
use serde_json::json;
use std::sync::Arc;
use std::time::Duration;

const SOON: Duration = Duration::from_secs(5);

async fn start(model: &str, locked: bool) -> (Arc<Printer>, Access) {
    let mut p = Printer::new(h2d(), locked);
    let start = |n: u8, more: usize| {
        let mut v = vec![0, 0, 0, 1, n];
        v.extend(vec![9; more]);
        v
    };
    // Settings and a whole picture, then one that builds on it.
    let mut key = vec![0, 0, 0, 1, 0x67, 0x64, 0, 0x1f, 7, 0, 0, 0, 1, 0x68, 1, 2];
    key.extend(start(0x65, 5000));
    p.video = vec![key, start(0x41, 60)];
    let p = Arc::new(p);
    let [mqtt, ftps, jpeg, rtsp] = p.serve("127.0.0.1", [0; 4]).await;
    let access = Access {
        host: "127.0.0.1".into(),
        serial: SERIAL.into(),
        code: CODE.into(),
        model: models::find(model).unwrap(),
        ports: Ports {
            mqtt,
            ftps,
            jpeg,
            rtsp,
        },
        pins: Pins::default(),
    };
    (p, access)
}

async fn until(what: &str, done: impl Fn() -> bool) {
    for _ in 0..100 {
        if done() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("never: {what}");
}

#[tokio::test]
async fn the_address_alone_tells_the_serial() {
    let (_p, a) = start("O1D", false).await;
    let (serial, pin) = identify(&a.host, a.ports.mqtt).await.unwrap();
    assert_eq!(serial.as_deref(), Some(SERIAL));
    assert!(pin.is_some());
}

#[tokio::test]
async fn follows_and_orders_a_printer() {
    let (p, a) = start("O1D", false).await;
    let link = Link::open(a);
    link.ready(SOON).await.unwrap();
    until("the versions", || {
        link.detail(-1, "x").device.firmware.is_some()
    })
    .await;
    let d = link.detail(-1, "Oficina");
    assert!(d.printer.online && !d.printer.busy);
    assert_eq!(d.ace.len(), 4);
    assert_eq!((d.ace[0].nozzle, d.ace[1].nozzle), (Some(0), Some(1)));
    assert_eq!(d.device.ace_firmware[0].name, "AMS 2 Pro");
    assert_eq!(link.control(), Control::Unknown);

    link.light(false).await.unwrap();
    // A report that was already on its way may still tell the old state.
    until("the light", || {
        link.detail(-1, "x").local.light_on == Some(false)
    })
    .await;
    p.change(|s| {
        s["gcode_state"] = "RUNNING".into();
        s["stg_cur"] = 0.into();
        s["layer_num"] = 3.into();
        s["mc_percent"] = 12.into();
    });
    until("the print", || link.job(-1).is_some()).await;
    assert_eq!(link.idle(), Err(BambuError::Busy));
    link.order(orders::control(JobControl::Pause))
        .await
        .unwrap();
    assert_eq!(link.control(), Control::Full, "it did what it was told");
    until("the pause", || {
        link.job(-1).is_some_and(|j| j.state == JobState::Paused)
    })
    .await;
    link.order(orders::speed(3).unwrap()).await.unwrap();
    until("the speed", || {
        link.job(-1).is_some_and(|j| j.speed_mode == Some(3))
    })
    .await;
    for part in [2, 5] {
        link.order(orders::skip(&[part])).await.unwrap();
    }
    until("the parts left out", || {
        link.job(-1).is_some_and(|j| j.skipped == [2, 5])
    })
    .await;
}

#[tokio::test]
async fn a_locked_printer_is_watched_and_says_why() {
    let (_p, a) = start("O1D", true).await;
    let link = Link::open(a);
    link.ready(SOON).await.unwrap();
    assert!(link.detail(-1, "x").printer.online);
    let order = link.order(orders::control(JobControl::Stop)).await;
    assert_eq!(order, Err(BambuError::Locked));
    assert_eq!(link.control(), Control::ReadOnly);
    link.light(true).await.unwrap();
    assert_eq!(link.control(), Control::ReadOnly, "the lamp proves nothing");
    let file = tempfile::NamedTempFile::new().unwrap();
    let r = link.upload(file.path(), "a.gcode.3mf", |_| {}).await;
    assert_eq!(r, Err(BambuError::Locked), "before the upload");
}

fn print<'a>(file: &'a std::path::Path, mapping: &'a [SlotMapping]) -> Print<'a> {
    Print {
        file,
        title: "Vaso",
        filaments: 2,
        mapping,
        nozzles: &[0, 1],
        options: PrintOptions::default(),
    }
}

#[tokio::test]
async fn prints_with_the_slots_of_the_right_nozzle() {
    let (p, a) = start("O1D", false).await;
    let link = Link::open(a);
    link.ready(SOON).await.unwrap();
    let file = tempfile::NamedTempFile::new().unwrap();
    std::fs::write(file.path(), vec![5; 150_000]).unwrap();
    let name = remote_name("Vaso");
    let before = link.idle().unwrap();
    link.upload(file.path(), &name, |_| {}).await.unwrap();
    {
        let files = p.files.lock().unwrap();
        assert_eq!(
            (files[0].0.as_str(), files[0].1.len()),
            ("/Vaso.gcode.3mf", 150_000)
        );
    }
    let slot = |filament, slot, material: &str| SlotMapping {
        filament,
        slot,
        material: material.into(),
        color: [0; 3],
        grams: 1.0,
    };
    for (bad, why) in [
        // Slot 0 feeds the right nozzle; filament 1 prints with the left.
        ([slot(0, 1, "PLA"), slot(1, 0, "PLA")], BambuError::Slot),
        ([slot(0, 2, "PLA"), slot(1, 4, "PLA")], BambuError::Material),
        ([slot(0, 0, "PLA"), slot(1, 6, "PLA")], BambuError::Slot),
    ] {
        assert_eq!(
            link.start(&print(file.path(), &bad), &name, "AB").await,
            Err(why)
        );
    }
    let good = [slot(0, 0, "PLA"), slot(1, 4, "PLA")];
    link.start(&print(file.path(), &good), &name, "AB")
        .await
        .unwrap();
    let o = &p.heard("project_file")[0];
    assert_eq!(o["ams_mapping"], json!([0, 4]));
    assert_eq!(o["ams_mapping2"][1], json!({ "ams_id": 1, "slot_id": 0 }));
    until("the new print", || {
        link.job(-1).is_some_and(|j| {
            (j.state, j.stage, j.name.as_str())
                == (JobState::Preparing, Some(Stage::Heating), "Vaso")
        })
    })
    .await;
    p.change(|s| s["gcode_state"] = "FINISH".into());
    until("the end", || link.idle().is_ok()).await;
    assert_ne!(
        link.idle().unwrap(),
        before,
        "the plate is not empty any more"
    );
}

#[tokio::test]
async fn shows_both_kinds_of_camera() {
    for model in ["C12", "O1D"] {
        let (p, a) = start(model, true).await;
        let link = Link::open(a);
        link.ready(SOON).await.unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::channel(32);
        let (seen, end) = tokio::join!(
            async {
                let mut seen = Vec::new();
                while seen.len() < 3 {
                    seen.push(rx.recv().await.unwrap());
                }
                drop(rx);
                seen
            },
            watch(&link, tx)
        );
        end.unwrap();
        if model == "C12" {
            assert_eq!(seen[0], Frame::Jpeg(p.jpeg.clone()));
            continue;
        }
        let [
            Frame::Config(_),
            Frame::Video {
                key: true, data, ..
            },
            Frame::Video { key: false, .. },
        ] = &seen[..]
        else {
            panic!("{seen:?}")
        };
        assert_eq!(data.len(), 4 + 5001);
        p.change(|s| s["ipcam"]["rtsp_url"] = "disable".into());
        until("the view off", || link.camera_off()).await;
        let (tx, _rx) = tokio::sync::mpsc::channel(1);
        assert_eq!(watch(&link, tx).await, Err(BambuError::CameraOff));
    }
}

#[tokio::test]
async fn says_what_is_wrong_with_the_way_in() {
    let (_p, a) = start("O1D", false).await;
    let mut wrong = a.clone();
    wrong.code = "00000000".into();
    assert_eq!(Link::open(wrong).ready(SOON).await, Err(BambuError::Code));
    let mut other = a.clone();
    other.pins.mqtt = Some("ab".into());
    let link = Link::open(other);
    assert_eq!(link.ready(SOON).await, Err(BambuError::Certificate));
    let d = link.detail(-1, "x");
    assert_eq!(d.local.problem.as_deref(), Some("bambuCertificate"));
    let mut nowhere = a;
    nowhere.ports.mqtt = 1;
    let link = Link::open(nowhere);
    assert!(matches!(
        link.ready(SOON).await,
        Err(BambuError::Offline(_))
    ));
    assert!(matches!(
        link.order(orders::motors_off()).await,
        Err(BambuError::Offline(_))
    ));
}
