//! End-to-end benchmark of one dense sculpture, the way the app handles it:
//! read the file, check it, build the display mesh, slice, and read the G-code
//! back for the preview.
//!
//! ```text
//! cargo run --release -p brixell-engine --example million -- [triangles] [support] [model file] [key=value ...] [out=file.gcode]
//! RAYON_NUM_THREADS=2 taskset -c 0,1 target/release/examples/million   # a weak computer
//! ```
//!
//! The last line prints a hash of the G-code: an optimization that is not
//! supposed to change the print must leave it alone.

use brixell_core::engine::{CancelToken, PlacedObject, SliceJob};
use brixell_engine::BrixellEngine;
use brixell_mesh::{Mesh, Transform, Vec3, simplify_fast_lod, write_stl};
use serde_json::{Map, Value};
use std::f32::consts::PI;
use std::hash::{Hash, Hasher};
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

/// A 170 mm bust-like figure covered in scale and pore sized relief, so every
/// layer has long, wiggly outlines like a real scan or sculpt.
fn sculpture(triangles: usize) -> Mesh {
    let rings = ((triangles / 2) as f32).sqrt() as usize;
    let segs = rings;
    let height = 170.0f32;
    let mut vertices = Vec::with_capacity(rings * segs + 2);
    for i in 0..rings {
        let t = i as f32 / (rings - 1) as f32;
        let body = 34.0 + 16.0 * (t * 2.6 * PI).cos() + 6.0 * (t * 7.0).sin();
        for j in 0..segs {
            let a = 2.0 * PI * j as f32 / segs as f32;
            let folds = 3.0 * (5.0 * a + 9.0 * t).sin() * (PI * t).sin();
            let scales = 0.45 * (60.0 * a).sin() * (95.0 * t * PI).sin();
            let pores = 0.12 * (171.0 * a + 40.0 * t).sin() * (233.0 * t * PI).cos();
            let r = body + folds + scales + pores;
            vertices.push(Vec3::new(r * a.cos(), r * a.sin(), t * height));
        }
    }
    let (south, north) = (vertices.len() as u32, vertices.len() as u32 + 1);
    vertices.push(Vec3::new(0.0, 0.0, 0.0));
    vertices.push(Vec3::new(0.0, 0.0, height));
    let at = |i: usize, j: usize| (i * segs + j % segs) as u32;
    let mut out = Vec::with_capacity(triangles + 2 * segs);
    for j in 0..segs {
        out.push([south, at(0, j + 1), at(0, j)]);
        out.push([north, at(rings - 1, j), at(rings - 1, j + 1)]);
    }
    for i in 0..rings - 1 {
        for j in 0..segs {
            out.push([at(i, j), at(i, j + 1), at(i + 1, j + 1)]);
            out.push([at(i, j), at(i + 1, j + 1), at(i + 1, j)]);
        }
    }
    Mesh {
        vertices,
        triangles: out,
    }
}

/// Highest memory use so far, where the system tells it.
fn peak_mb() -> Option<f64> {
    let status = std::fs::read_to_string("/proc/self/status").ok()?;
    let line = status.lines().find(|l| l.starts_with("VmHWM:"))?;
    let kb: f64 = line.split_ascii_whitespace().nth(1)?.parse().ok()?;
    Some(kb / 1024.0)
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let support = args.iter().any(|a| a == "support");
    let triangles = args
        .iter()
        .find_map(|a| a.parse::<usize>().ok())
        .unwrap_or(1_200_000);
    let temp = tempfile::tempdir().expect("tempdir");
    let path = args
        .iter()
        .find(|a| Path::new(a).is_file())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            let path = temp.path().join("sculpture.stl");
            let file = std::io::BufWriter::new(std::fs::File::create(&path).expect("create"));
            write_stl(&sculpture(triangles), file).expect("write");
            path
        });

    let mut total = 0.0;
    let mut clock = Instant::now();
    let mut lap = |name: &str| {
        let ms = clock.elapsed().as_secs_f64() * 1000.0;
        total += ms;
        let peak = peak_mb().map_or(String::new(), |m| format!("  (peak {m:.0} MB)"));
        println!("  {name:<22}{ms:>8.0} ms{peak}");
        clock = Instant::now();
        total
    };

    let object = brixell_mesh::load(&path).expect("load").remove(0);
    lap("read file");
    let report = object.mesh.report();
    lap("check mesh");
    let lod = simplify_fast_lod(&object.mesh, 300_000);
    lap("display mesh");
    let b = object.mesh.bounds().expect("bounds");
    let c = b.center();
    let mut t = Transform::IDENTITY;
    (t.m[0][3], t.m[1][3], t.m[2][3]) = (130.0 - c.x, 130.0 - c.y, -b.min.z);
    let mut process = profile("process", "0.20mm Standard @Anycubic Kobra 4 0.4 nozzle");
    if support {
        process.insert("enable_support".into(), "1".into());
        process.insert("support_type".into(), "tree(auto)".into());
    }
    for (key, value) in args.iter().filter_map(|a| a.split_once('=')) {
        if key != "out" {
            process.insert(key.into(), value.into());
        }
    }
    let job = SliceJob {
        objects: vec![PlacedObject {
            name: object.name.clone(),
            mesh: object.mesh.transformed(&t),
            filament: 1,
            extras: Default::default(),
        }],
        machine: profile("machine", "Anycubic Kobra 4 0.4 nozzle"),
        process,
        filaments: vec![profile(
            "filament",
            "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle",
        )],
        work_dir: temp.path().to_owned(),
        plate: Default::default(),
    };
    lap("place on the plate");
    let (text, stats) = BrixellEngine::new()
        .slice_to_string(&job, &CancelToken::default())
        .expect("slice");
    lap("slice");
    for (stage, ms) in &stats.timings_ms {
        println!("      {stage:<18}{ms:>8.0} ms");
    }
    let summary = brixell_core::gcode::summarize(&text);
    lap("read summary");
    let layers = brixell_core::gcode::toolpaths(&text);
    lap("read preview paths");
    std::hint::black_box(brixell_core::preview::pack_toolpaths(&layers));
    let total = lap("pack the preview");

    if let Some(out) = args.iter().find_map(|a| a.strip_prefix("out=")) {
        std::fs::write(out, &text).expect("write the G-code");
    }
    let mut hash = std::collections::hash_map::DefaultHasher::new();
    text.hash(&mut hash);
    let moves: usize = layers.iter().map(|l| l.features.len()).sum();
    println!("  {:<22}{total:>8.0} ms", "TOTAL");
    println!(
        "{} triangles (display {}), {} layers, {moves} moves, {:.1} MB of G-code, {:.1} min, {:.2} g, hash {:016x}",
        report.triangle_count,
        lod.triangles.len(),
        summary.layer_count,
        text.len() as f64 / 1e6,
        stats.print_seconds / 60.0,
        stats.grams,
        hash.finish()
    );
}
