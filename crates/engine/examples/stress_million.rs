//! Stress benchmark for multi-million-triangle plates (3×1M and 5×1M triangles).
//!
//! Run with:
//!   cargo run --release -p brixell-engine --example stress_million
//!
//! Generates 5 distinct sculpted organic watertight meshes (~1M triangles each),
//! measures STL load + O(T) `simplify_fast_lod` + IPC pack sizes, cold-slices 3M and
//! 5M-triangle plates printing `timings_ms` per stage, measures warm incremental
//! re-slices (move 1 part / change infill), and compares against Orca / Anycubic
//! Slicer Next if installed.

use brixell_core::engine::{CancelToken, PlacedObject, SliceJob, SlicerEngine};
use brixell_engine::BrixellEngine;
use brixell_mesh::{Mesh, Transform, Vec3, simplify_fast_lod, write_stl};
use brixell_orca_bridge::{OrcaEngine, find_installations};
use serde_json::{Map, Value};
use std::f32::consts::PI;
use std::path::Path;
use std::time::Instant;

const DISPLAY_LOD_TARGET: usize = 75_000;

fn profile(kind: &str, name: &str) -> Map<String, Value> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../resources/profiles/anycubic-kobra-4")
        .join(kind)
        .join(format!("{name}.json"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    serde_json::from_str(&text).expect("profile is JSON")
}

/// Builds a closed watertight sculpted organic shell with ~`2 * rings * segs` triangles.
/// `rings = 708, segs = 708` => ~1,001,112 triangles.
fn sculpted_mesh(seed: usize, rings: usize, segs: usize) -> Mesh {
    let base_r = 18.0 + (seed as f32) * 0.6;
    let freq_a = 3.0 + (seed % 3) as f32;
    let freq_b = 5.0 + ((seed * 2) % 4) as f32;
    let phase = seed as f32 * 0.9;

    // South pole (0), interior rings (1..rings), north pole.
    let vert_count = 2 + (rings - 1) * segs;
    let mut vertices = Vec::with_capacity(vert_count);
    let mut triangles = Vec::with_capacity(2 * segs + (rings - 2) * segs * 2);

    let radius_at = |theta: f32, phi: f32| {
        let wave = 0.08 * (freq_a * theta + phase).sin() * (freq_b * phi).cos()
            + 0.04 * (freq_b * theta - phase).cos() * (freq_a * phi + phase).sin();
        base_r * (1.0 + wave)
    };

    vertices.push(Vec3::new(0.0, 0.0, -base_r * 0.92)); // south pole
    for i in 1..rings {
        let theta = PI * (i as f32 / rings as f32);
        let (st, ct) = theta.sin_cos();
        for j in 0..segs {
            let phi = 2.0 * PI * (j as f32 / segs as f32);
            let (sp, cp) = phi.sin_cos();
            let r = radius_at(theta, phi);
            vertices.push(Vec3::new(r * st * cp, r * st * sp, r * ct * 0.92));
        }
    }
    let north = vertices.len() as u32;
    vertices.push(Vec3::new(0.0, 0.0, base_r * 0.92)); // north pole

    let ring_v = |ring_idx: usize, seg_idx: usize| -> u32 {
        (1 + ring_idx * segs + (seg_idx % segs)) as u32
    };

    // South cap
    for j in 0..segs {
        triangles.push([0, ring_v(0, j + 1), ring_v(0, j)]);
    }
    // Interior bands
    for r in 0..(rings - 2) {
        for j in 0..segs {
            let a = ring_v(r, j);
            let b = ring_v(r, j + 1);
            let c = ring_v(r + 1, j + 1);
            let d = ring_v(r + 1, j);
            triangles.push([a, b, c]);
            triangles.push([a, c, d]);
        }
    }
    // North cap
    let last = rings - 2;
    for j in 0..segs {
        triangles.push([north, ring_v(last, j), ring_v(last, j + 1)]);
    }

    Mesh {
        vertices,
        triangles,
    }
}

fn placed(name: String, mesh: &Mesh, cx: f32, cy: f32) -> PlacedObject {
    let b = mesh.bounds().expect("bounds");
    let c = b.center();
    let mut t = Transform::IDENTITY;
    t.m[0][3] = cx - c.x;
    t.m[1][3] = cy - c.y;
    t.m[2][3] = -b.min.z;
    PlacedObject {
        name,
        mesh: mesh.transformed(&t),
        filament: 1,
        extras: Default::default(),
    }
}

fn make_job(objects: Vec<PlacedObject>, work_dir: &Path, infill_pct: &str) -> SliceJob {
    let mut process = profile("process", "0.20mm Standard @Anycubic Kobra 4 0.4 nozzle");
    process.insert(
        "sparse_infill_density".to_owned(),
        Value::String(infill_pct.to_owned()),
    );
    SliceJob {
        objects,
        machine: profile("machine", "Anycubic Kobra 4 0.4 nozzle"),
        process,
        filaments: vec![profile(
            "filament",
            "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle",
        )],
        work_dir: work_dir.to_owned(),
        plate: Default::default(),
    }
}

fn print_stats(label: &str, ms: f64, stats: &brixell_engine::Stats) {
    println!(
        "  {label:<28} total {:>7.0} ms | {} layers | {:>5.1} min | {:>6.2} g",
        ms,
        stats.layers,
        stats.print_seconds / 60.0,
        stats.grams
    );
    let parts: Vec<String> = stats
        .timings_ms
        .iter()
        .map(|(k, v)| format!("{k}={v:.0}ms"))
        .collect();
    println!("    stages: {}", parts.join("  "));
}

fn main() {
    let temp = tempfile::tempdir().expect("tempdir");
    // 708 x 708 => ~1.00M triangles per sculpted mesh.
    let rings = 708;
    let segs = 708;

    println!("== Generating & benchmarking 5 distinct ~1M-triangle organic meshes ==");
    let mut raw_meshes = Vec::with_capacity(5);
    let mut stl_paths = Vec::with_capacity(5);
    let mut total_load_ms = 0.0;
    let mut total_lod_ms = 0.0;

    for i in 0..5 {
        let t_gen = Instant::now();
        let mesh = sculpted_mesh(i, rings, segs);
        let gen_ms = t_gen.elapsed().as_secs_f64() * 1000.0;

        let path = temp.path().join(format!("organic_{i}.stl"));
        let mut f = std::fs::File::create(&path).expect("create stl");
        write_stl(&mesh, &mut f).expect("write stl");
        drop(f);
        let stl_mb = std::fs::metadata(&path).unwrap().len() as f64 / (1024.0 * 1024.0);

        let t_load = Instant::now();
        let loaded = brixell_mesh::load(&path).expect("load stl");
        let load_ms = t_load.elapsed().as_secs_f64() * 1000.0;
        total_load_ms += load_ms;

        let t_lod = Instant::now();
        let lod = simplify_fast_lod(&mesh, DISPLAY_LOD_TARGET);
        let lod_ms = t_lod.elapsed().as_secs_f64() * 1000.0;
        total_lod_ms += lod_ms;

        let full_mb =
            (8 + mesh.vertices.len() * 12 + mesh.triangles.len() * 12) as f64 / (1024.0 * 1024.0);
        let lod_mb =
            (8 + lod.vertices.len() * 12 + lod.triangles.len() * 12) as f64 / (1024.0 * 1024.0);

        println!(
            "  mesh_{i}: {:>7} tris (gen {gen_ms:>5.0}ms) | STL {stl_mb:>4.1} MB load {load_ms:>5.0}ms (loaded {} tris) | LOD {} tris in {lod_ms:>5.0}ms | IPC {full_mb:>4.1}→{lod_mb:>3.1} MB",
            mesh.triangles.len(),
            loaded[0].mesh.triangles.len(),
            lod.triangles.len()
        );
        raw_meshes.push(mesh);
        stl_paths.push(path);
    }
    println!(
        "  Totals: 5×1M tris load={total_load_ms:.0}ms, simplify_fast_lod={total_lod_ms:.0}ms\n"
    );

    let spots = [
        (60.0, 60.0),
        (130.0, 130.0),
        (200.0, 60.0),
        (60.0, 200.0),
        (200.0, 200.0),
    ];

    let orca = find_installations(None)
        .into_iter()
        .next()
        .map(OrcaEngine::new);

    for count in [3usize, 5usize] {
        let total_tris: usize = raw_meshes[..count].iter().map(|m| m.triangles.len()).sum();
        println!(
            "== Plate: {count}×1M ({:.2}M triangles total) ==",
            total_tris as f64 / 1e6
        );

        let engine = BrixellEngine::new();
        let build_objs = |shift_first_x: f32| -> Vec<PlacedObject> {
            (0..count)
                .map(|i| {
                    let (cx, cy) = spots[i];
                    let dx = if i == 0 { shift_first_x } else { 0.0 };
                    placed(format!("organic_{i}"), &raw_meshes[i], cx + dx, cy)
                })
                .collect()
        };

        let cold_job = make_job(build_objs(0.0), temp.path(), "15%");
        let t0 = Instant::now();
        let (_, cold_stats) = engine
            .slice_to_string(&cold_job, &CancelToken::default())
            .expect("cold slice");
        print_stats(
            "Brixell COLD (15% infill)",
            t0.elapsed().as_secs_f64() * 1000.0,
            &cold_stats,
        );

        let move_job = make_job(build_objs(5.0), temp.path(), "15%");
        let t1 = Instant::now();
        let (_, move_stats) = engine
            .slice_to_string(&move_job, &CancelToken::default())
            .expect("move warm slice");
        print_stats(
            "Brixell WARM (move 1 part)",
            t1.elapsed().as_secs_f64() * 1000.0,
            &move_stats,
        );

        let infill_job = make_job(build_objs(0.0), temp.path(), "25%");
        let t2 = Instant::now();
        let (_, infill_stats) = engine
            .slice_to_string(&infill_job, &CancelToken::default())
            .expect("infill warm slice");
        print_stats(
            "Brixell WARM (infill 15→25%)",
            t2.elapsed().as_secs_f64() * 1000.0,
            &infill_stats,
        );

        if let Some(ref orca_engine) = orca {
            let orca_dir = temp.path().join(format!("orca_{count}"));
            std::fs::create_dir_all(&orca_dir).expect("orca dir");
            let orca_job = make_job(build_objs(0.0), &orca_dir, "15%");
            let t_orca = Instant::now();
            match orca_engine.slice(&orca_job, &CancelToken::default()) {
                Ok(out) => println!(
                    "  {:<28} total {:>7.0} ms | {} layers | {:>5.1} min | {:>6.2} g",
                    out.engine.name,
                    t_orca.elapsed().as_secs_f64() * 1000.0,
                    out.summary.layer_count,
                    out.summary.print_seconds as f64 / 60.0,
                    out.summary.total_grams()
                ),
                Err(e) => println!("  Orca/Anycubic failed: {e}"),
            }
        }
        println!();
    }
    let _ = stl_paths;
}
