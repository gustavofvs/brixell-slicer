//! Compares the Brixell engine with Orca (or Anycubic Slicer Next) on the
//! same models and Kobra 4 profiles: slicing time, print time and grams.
//!
//! cargo run --release -p brixell-engine --example bench -- out_dir model1.stl [model2.stl …]
//!
//! Set `BRIXELL_PROCESS` to pick another process profile ("0.16mm Standard"),
//! and `BRIXELL_SET="enable_support=1 support_type=tree(auto)"` to change
//! settings for both engines.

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

fn job(model: &Path, work_dir: PathBuf, process: &str) -> SliceJob {
    let objects = brixell_mesh::load(model)
        .expect("model loads")
        .into_iter()
        .map(|o| {
            let b = o.mesh.bounds().expect("mesh has points");
            let c = b.center();
            let mut t = Transform::IDENTITY;
            t.m[0][3] = 130.0 - c.x;
            t.m[1][3] = 130.0 - c.y;
            t.m[2][3] = -b.min.z;
            PlacedObject {
                name: o.name,
                mesh: o.mesh.transformed(&t),
                filament: 1,
            }
        })
        .collect();
    let mut job = SliceJob {
        objects,
        machine: profile("machine", "Anycubic Kobra 4 0.4 nozzle"),
        process: profile(
            "process",
            &format!("{process} @Anycubic Kobra 4 0.4 nozzle"),
        ),
        filaments: vec![profile(
            "filament",
            "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle",
        )],
        work_dir,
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
    for model in &args[2..] {
        let model = &absolute(model);
        let name = model
            .file_stem()
            .map_or("model".into(), |s| s.to_string_lossy().into_owned());
        println!("== {name} ({process})");
        let j = job(model, out.join(&name).join("brixell"), &process);
        println!("{}", run(&BrixellEngine::new(), &j));
        if let Some(orca) = &orca {
            let j = job(model, out.join(&name).join("orca"), &process);
            println!("{}", run(orca, &j));
        }
    }
}
