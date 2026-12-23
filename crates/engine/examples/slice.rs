//! Slices a model from the command line with the Kobra 4 profiles, to test
//! and time the engine:
//!
//! cargo run --release -p brixell-engine --example slice -- model.stl out.gcode [process]
//!
//! Several models, joined by `+`, stand side by side, each in the next colour.
//!
//! `process` is a profile name such as "0.20mm Standard" (the default is
//! "0.20mm Recommended").
//! Settings after it, as `key=value`, override the process profile, e.g.
//! `brim_type=outer_only skirt_loops=2`. `BRIXELL_FILAMENT` picks another
//! filament profile ("Anycubic PLA High Speed").

use brixell_core::engine::{CancelToken, PlacedObject, SliceJob, SlicerEngine};
use brixell_engine::BrixellEngine;
use brixell_mesh::Transform;
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};
use std::time::Instant;

fn profile(kind: &str, name: &str) -> Map<String, Value> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../resources/profiles/anycubic-kobra-4")
        .join(kind)
        .join(format!("{name}.json"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    serde_json::from_str(&text).expect("profile is JSON")
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("usage: slice <model.stl|3mf> <out.gcode> [process]");
        std::process::exit(2);
    }
    let process = args
        .get(3)
        .filter(|a| !a.contains('='))
        .map_or("0.20mm Recommended", String::as_str);
    let filament = std::env::var("BRIXELL_FILAMENT").unwrap_or_else(|_| "Anycubic PLA".into());
    let overrides: Vec<(&str, &str)> = args[3..].iter().filter_map(|a| a.split_once('=')).collect();
    let t0 = Instant::now();
    let models: Vec<&str> = args[1].split('+').collect();
    let loaded: Vec<_> = models
        .iter()
        .enumerate()
        .flat_map(|(i, m)| {
            let parts = brixell_mesh::load(Path::new(m)).expect("model loads");
            parts.into_iter().map(move |o| (i, o))
        })
        .collect();
    let load_ms = t0.elapsed().as_secs_f64() * 1000.0;

    // Centre each object on the 260 × 260 bed, resting on it.
    let objects = loaded
        .into_iter()
        .map(|(i, o)| {
            let b = o.mesh.bounds().expect("mesh has points");
            let c = b.center();
            let mut t = Transform::IDENTITY;
            t.m[0][3] = 130.0 - c.x + (i as f32 - (models.len() - 1) as f32 / 2.0) * 70.0;
            t.m[1][3] = 130.0 - c.y;
            t.m[2][3] = -b.min.z;
            PlacedObject {
                name: o.name,
                mesh: o.mesh.transformed(&t),
                filament: i as u8 + 1,
                extras: Default::default(),
            }
        })
        .collect();
    let out = PathBuf::from(&args[2]);
    let job = SliceJob {
        objects,
        machine: profile("machine", "Anycubic Kobra 4 0.4 nozzle"),
        process: profile(
            "process",
            &format!("{process} @Anycubic Kobra 4 0.4 nozzle"),
        ),
        filaments: vec![
            profile(
                "filament",
                &format!("{filament} @Anycubic Kobra 4 0.4 nozzle")
            );
            models.len()
        ],
        work_dir: out.parent().map(Path::to_owned).unwrap_or_default(),
        plate: Default::default(),
    };
    let mut job = job;
    for f in &mut job.filaments {
        brixell_core::profiles::use_nozzle_values(f, &job.machine);
    }
    for (k, v) in overrides {
        job.process
            .insert(k.to_owned(), Value::String(v.to_owned()));
    }
    let engine = BrixellEngine::new();
    let t1 = Instant::now();
    let (text, stats) = engine
        .slice_to_string(&job, &CancelToken::default())
        .unwrap_or_else(|e| panic!("slice failed: {e}"));
    let slice_ms = t1.elapsed().as_secs_f64() * 1000.0;
    std::fs::write(&out, &text).expect("write G-code");
    let _ = engine.info();

    println!("load      {load_ms:8.1} ms");
    for (step, ms) in &stats.timings_ms {
        println!("{step:<9} {ms:8.1} ms");
    }
    println!("total     {slice_ms:8.1} ms");
    println!(
        "layers {}  time {}  filament {:.2} m  {:.2} g",
        stats.layers,
        brixell_core::gcode::summarize(&text).print_seconds,
        stats.filament_mm / 1000.0,
        stats.grams
    );
}
