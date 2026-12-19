//! Test helpers: the real Kobra 4 profiles shipped with the app.

use crate::config::Config;
use brixell_core::engine::{PlacedObject, SliceJob};
use brixell_mesh::{Mesh, Vec3};
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

fn profile(kind: &str, name: &str) -> Map<String, Value> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../resources/profiles/anycubic-kobra-4")
        .join(kind)
        .join(format!("{name}.json"));
    let text = std::fs::read_to_string(&path).expect("profile exists");
    serde_json::from_str(&text).expect("profile is JSON")
}

pub fn job(objects: Vec<PlacedObject>, work_dir: PathBuf) -> SliceJob {
    SliceJob {
        objects,
        machine: profile("machine", "Anycubic Kobra 4 0.4 nozzle"),
        process: profile("process", "0.20mm Standard @Anycubic Kobra 4 0.4 nozzle"),
        filaments: vec![profile(
            "filament",
            "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle",
        )],
        work_dir,
        plate: Default::default(),
    }
}

pub fn config() -> Config {
    Config::from_job(&job(Vec::new(), PathBuf::new()))
}

/// Axis-aligned box from (x, y, 0), `s` wide and `h` tall.
pub fn cube(x: f32, y: f32, s: f32, h: f32) -> Mesh {
    let v = |a: f32, b: f32, c: f32| Vec3::new(x + a * s, y + b * s, c * h);
    Mesh {
        vertices: vec![
            v(0.0, 0.0, 0.0),
            v(1.0, 0.0, 0.0),
            v(1.0, 1.0, 0.0),
            v(0.0, 1.0, 0.0),
            v(0.0, 0.0, 1.0),
            v(1.0, 0.0, 1.0),
            v(1.0, 1.0, 1.0),
            v(0.0, 1.0, 1.0),
        ],
        triangles: vec![
            [0, 2, 1],
            [0, 3, 2],
            [4, 5, 6],
            [4, 6, 7],
            [0, 1, 5],
            [0, 5, 4],
            [1, 2, 6],
            [1, 6, 5],
            [2, 3, 7],
            [2, 7, 6],
            [3, 0, 4],
            [3, 4, 7],
        ],
    }
}
