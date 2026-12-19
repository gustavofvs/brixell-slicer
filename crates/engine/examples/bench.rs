//! Compares the Brixell engine with Orca (or Anycubic Slicer Next) on the
//! same models and Kobra 4 profiles: slicing time, print time and grams.
//!
//! cargo run --release -p brixell-engine --example bench -- out_dir model1.stl [model2.stl …]
//!
//! Set `BRIXELL_PROCESS` to pick another process profile ("0.16mm Standard"),
//! and `BRIXELL_SET="enable_support=1 support_type=tree(auto)"` to change
//! settings for both engines. `BRIXELL_PLATE=1` slices all models on one
//! plate; `BRIXELL_PLATE=colours` gives each model its own filament slot.

use brixell_core::engine::{CancelToken, PlacedObject, SliceJob, SlicerEngine};
use brixell_engine::BrixellEngine;
use brixell_mesh::Transform;
use brixell_orca_bridge::{OrcaEngine, find_installations};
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

/// One plate with `models` side by side along X; with `colours`, model k
/// prints with filament slot k + 1.
fn job(models: &[PathBuf], work_dir: PathBuf, process: &str, colours: bool) -> SliceJob {
    let loaded: Vec<_> = models
        .iter()
        .flat_map(|m| brixell_mesh::load(m).expect("model loads"))
        .collect();
    let widths: Vec<f32> = loaded
        .iter()
        .map(|o| {
            let b = o.mesh.bounds().expect("mesh has points");
            b.max.x - b.min.x
        })
        .collect();
    let gap = 10.0;
    let total: f32 = widths.iter().sum::<f32>() + gap * (widths.len().saturating_sub(1)) as f32;
    let mut left = 130.0 - total / 2.0;
    let objects: Vec<PlacedObject> = loaded
        .into_iter()
        .zip(&widths)
        .enumerate()
        .map(|(k, (o, &w))| {
            let b = o.mesh.bounds().expect("mesh has points");
            let c = b.center();
            let mut t = Transform::IDENTITY;
            t.m[0][3] = left + w / 2.0 - c.x;
            t.m[1][3] = 130.0 - c.y;
            t.m[2][3] = -b.min.z;
            left += w + gap;
            PlacedObject {
                name: o.name,
                mesh: o.mesh.transformed(&t),
                filament: if colours { (k + 1).min(4) as u8 } else { 1 },
                extras: Default::default(),
            }
        })
        .collect();
    let slots = usize::from(objects.iter().map(|o| o.filament).max().unwrap_or(1));
    let mut job = SliceJob {
        objects,
        machine: profile("machine", "Anycubic Kobra 4 0.4 nozzle"),
        process: profile(
            "process",
            &format!("{process} @Anycubic Kobra 4 0.4 nozzle"),
        ),
        filaments: vec![profile("filament", "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle"); slots],
        work_dir,
        plate: Default::default(),
    };
    // BRIXELL_SET="key=value key=value" overrides the process for both.
    if let Ok(set) = std::env::var("BRIXELL_SET") {
        for (k, v) in set.split_whitespace().filter_map(|a| a.split_once('=')) {
            job.process
                .insert(k.to_owned(), Value::String(v.to_owned()));
        }
    }
    job
}

fn run(engine: &dyn SlicerEngine, job: &SliceJob) -> String {
    std::fs::create_dir_all(&job.work_dir).expect("work dir");
    let t = Instant::now();
    match engine.slice(job, &CancelToken::default()) {
        Ok(out) => format!(
            "{:<22} slice {:>8.0} ms | print {:>6.1} min | {:>6.2} g | {} layers | {}",
            out.engine.name,
            t.elapsed().as_secs_f64() * 1000.0,
            out.summary.print_seconds as f64 / 60.0,
            out.summary.total_grams(),
            out.summary.layer_count,
            out.gcode_path.display()
        ),
        Err(e) => format!("{:<22} failed: {e}", engine.info().name),
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("usage: bench <out_dir> <model> [model …]");
        std::process::exit(2);
    }
    // Orca and Anycubic Slicer Next only find files by absolute path.
    let absolute = |p: &str| std::path::absolute(p).unwrap_or_else(|_| PathBuf::from(p));
    let out = absolute(&args[1]);
    let process = std::env::var("BRIXELL_PROCESS").unwrap_or_else(|_| "0.20mm Standard".into());
    let orca = find_installations(None)
        .into_iter()
        .next()
        .map(OrcaEngine::new);
    if orca.is_none() {
        println!("(no Orca or Anycubic Slicer Next found: Brixell only)");
    }
    // BRIXELL_PLATE=1 puts all models on one plate; BRIXELL_PLATE=colours
    // also gives each its own filament slot (tool changes).
    let plate = std::env::var("BRIXELL_PLATE").ok();
    let models: Vec<PathBuf> = args[2..].iter().map(|m| absolute(m)).collect();
    let runs: Vec<(String, Vec<PathBuf>)> = if plate.is_some() {
        vec![("plate".into(), models)]
    } else {
        models
            .into_iter()
            .map(|m| {
                let name = m
                    .file_stem()
                    .map_or("model".into(), |s| s.to_string_lossy().into_owned());
                (name, vec![m])
            })
            .collect()
    };
    let colours = plate.as_deref() == Some("colours");
    for (name, models) in &runs {
        println!("== {name} ({process})");
        let j = job(models, out.join(name).join("brixell"), &process, colours);
        println!("{}", run(&BrixellEngine::new(), &j));
        if let Some(orca) = &orca {
            let j = job(models, out.join(name).join("orca"), &process, colours);
            println!("{}", run(orca, &j));
        }
    }
}
