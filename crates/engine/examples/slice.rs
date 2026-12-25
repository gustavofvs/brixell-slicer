//! Slices a model from the command line to test and time the engine:
//!
//! cargo run --release -p brixell-engine --example slice -- model.stl out.gcode [process]
//!
//! Several models, joined by `+`, stand side by side, each in the next colour.
//!
//! `process` is a profile name such as "0.20mm Standard" (the default is
//! the one the printer's maker picked).
//! Settings after it, as `key=value`, override the process profile, e.g.
//! `brim_type=outer_only skirt_loops=2`. `BRIXELL_FILAMENT` picks another
//! filament profile ("Anycubic PLA High Speed") and `BRIXELL_PRINTER` another
//! printer ("Bambu Lab A1"; the default is the Kobra 4).

use brixell_core::engine::{CancelToken, PlacedObject, SliceJob, SlicerEngine};
use brixell_core::profiles::{MachineInfo, ProfileKind, ProfileLibrary};
use brixell_engine::BrixellEngine;
use brixell_mesh::Transform;
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};
use std::time::Instant;

/// The printer from `BRIXELL_PRINTER` ("Bambu Lab A1"), with the named
/// presets or, without names, the ones its maker picked.
fn presets(process: Option<&str>) -> ([Map<String, Value>; 3], MachineInfo) {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../resources/profiles");
    let lib = ProfileLibrary::load_dir(&dir).expect("bundled profiles load");
    let printer = std::env::var("BRIXELL_PRINTER").unwrap_or_else(|_| "Anycubic Kobra 4".into());
    let machine = lib
        .get(ProfileKind::Machine, &format!("{printer} 0.4 nozzle"))
        .unwrap_or_else(|e| panic!("{printer}: {e}"));
    let pick = |kind, key: &str, name: Option<&str>| {
        let own = machine.values.get(key).and_then(|v| match v {
            Value::Array(items) => items.first()?.as_str(),
            v => v.as_str(),
        });
        let all: Vec<_> = lib.compatible(kind, &machine.name).collect();
        let found = match name {
            Some(n) => all
                .iter()
                .find(|p| p.name == n || p.name.split(" @").next() == Some(n)),
            None => all
                .iter()
                .find(|p| Some(p.name.as_str()) == own)
                .or(all.first()),
        };
        let found = found.unwrap_or_else(|| panic!("no {kind:?} {name:?} for {printer}"));
        println!("{kind:?} {}", found.name);
        found.values.clone()
    };
    let filament = std::env::var("BRIXELL_FILAMENT").ok();
    let values = [
        machine.values.clone(),
        pick(ProfileKind::Process, "default_print_profile", process),
        pick(
            ProfileKind::Filament,
            "default_filament_profile",
            filament.as_deref(),
        ),
    ];
    let info = MachineInfo::from_profile(machine).expect("printer reads");
    (values, info)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("usage: slice <model.stl|3mf> <out.gcode> [process]");
        std::process::exit(2);
    }
    let process = args.get(3).filter(|a| !a.contains('=')).map(String::as_str);
    let ([machine, process, filament], info) = presets(process);
    let bed = info.bed_size.map(|side| side as f32 / 2.0);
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

    // Centre each object on the bed, resting on it.
    let objects = loaded
        .into_iter()
        .map(|(i, o)| {
            let b = o.mesh.bounds().expect("mesh has points");
            let c = b.center();
            let mut t = Transform::IDENTITY;
            t.m[0][3] = bed[0] - c.x + (i as f32 - (models.len() - 1) as f32 / 2.0) * 70.0;
            t.m[1][3] = bed[1] - c.y;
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
        machine,
        process,
        filaments: vec![filament; models.len()],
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
