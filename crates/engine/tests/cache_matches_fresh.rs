//! The slicing cache must never change the G-code: whatever was sliced
//! before, a warm engine has to write exactly what a fresh one writes.
//! A setting missing from a cache key prints with the old value, which
//! nobody would notice before the part comes out wrong.

use brixell_core::engine::{CancelToken, PlacedObject, SliceJob, Volume, VolumeKind};
use brixell_engine::BrixellEngine;
use brixell_mesh::{Mesh, Primitive, Transform};
use rayon::prelude::*;
use serde_json::{Map, Value};
use std::path::Path;

fn profile(kind: &str, name: &str) -> Map<String, Value> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../resources/profiles/anycubic-kobra-4")
        .join(kind)
        .join(format!("{name} @Anycubic Kobra 4 0.4 nozzle.json"));
    let path = if kind == "machine" {
        path.with_file_name("Anycubic Kobra 4 0.4 nozzle.json")
    } else {
        path
    };
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// `mesh` standing on the bed, centred on (x, y).
fn placed(mesh: &Mesh, x: f32, y: f32) -> Mesh {
    let b = mesh.bounds().unwrap();
    let c = b.center();
    let mut t = Transform::IDENTITY;
    t.m[0][3] = x - c.x;
    t.m[1][3] = y - c.y;
    t.m[2][3] = -b.min.z;
    mesh.transformed(&t)
}

fn object(name: &str, mesh: Mesh, filament: u8) -> PlacedObject {
    PlacedObject {
        name: name.into(),
        mesh,
        filament,
        extras: Default::default(),
    }
}

/// A ball (overhangs, thin tops) and a cylinder with a hole through it.
fn base() -> SliceJob {
    let mut tube = object(
        "tube",
        placed(&Primitive::Cylinder.mesh(5.0), 128.0, 120.0),
        1,
    );
    tube.extras.volumes.push(Volume {
        kind: VolumeKind::Negative,
        mesh: placed(&Primitive::Cube.mesh(2.5), 128.0, 120.0),
        settings: Map::new(),
        filament: 0,
    });
    let pla = profile("filament", "Anycubic PLA");
    SliceJob {
        objects: vec![
            object(
                "ball",
                placed(&Primitive::Sphere.mesh(5.0), 120.0, 120.0),
                1,
            ),
            tube,
        ],
        machine: profile("machine", ""),
        process: profile("process", "0.20mm Standard"),
        filaments: vec![pla.clone(), pla],
        work_dir: std::env::temp_dir(),
        plate: Default::default(),
    }
}

fn slice(engine: &BrixellEngine, job: &SliceJob) -> Result<String, String> {
    engine
        .slice_to_string(job, &CancelToken::default())
        .map(|(text, _)| text)
        .map_err(|e| e.to_string())
}

fn set(map: &mut Map<String, Value>, key: &str, value: &str) {
    map.insert(key.into(), Value::String(value.into()));
}

/// Another valid value for a setting, from what the profile holds.
fn changed(value: &Value) -> Option<Value> {
    let text = match value {
        Value::String(s) => s.as_str(),
        Value::Array(items) if items.len() == 1 => items[0].as_str()?,
        _ => return None,
    };
    let (number, percent) = match text.strip_suffix('%') {
        Some(n) => (n, "%"),
        None => (text, ""),
    };
    let n: f64 = number.parse().ok()?;
    let new = match (n, percent) {
        (0.0, _) => 1.0,
        (1.0, "") => 0.0,
        (100.0, "%") => 80.0,
        _ => n * 1.25,
    };
    let new = Value::String(format!("{new}{percent}"));
    Some(match value {
        Value::Array(_) => Value::Array(vec![new]),
        _ => new,
    })
}

/// Settings the engine reads at all; the rest cannot go stale.
fn read_by_the_engine(key: &str) -> bool {
    include_str!("../src/config.rs").contains(&format!("\"{key}\""))
}

/// The first line that differs, for a readable failure.
fn first_difference(a: &str, b: &str) -> String {
    a.lines()
        .zip(b.lines())
        .enumerate()
        .find(|(_, (x, y))| x != y)
        .map_or_else(
            || "one is longer".into(),
            |(i, (x, y))| format!("line {}: cached `{x}`, fresh `{y}`", i + 1),
        )
}

/// Slices `after` with an engine that has other slices cached, and alone.
fn stale(warm: &BrixellEngine, name: &str, after: &SliceJob) -> Option<String> {
    let cached = slice(warm, after);
    let fresh = slice(&BrixellEngine::new(), after);
    match (cached, fresh) {
        (Ok(a), Ok(b)) if a != b => Some(format!("{name}: {}", first_difference(&a, &b))),
        (Err(a), Err(b)) if a == b => None,
        (Ok(_), Ok(_)) => None,
        (a, b) => Some(format!(
            "{name}: cached {:?}, fresh {:?}",
            a.map(|_| "ok"),
            b.map(|_| "ok")
        )),
    }
}

/// Checks every job against an engine that sliced `before` first. A few jobs
/// share an engine: fewer than the smallest cache holds, so what `before`
/// left behind is still there for the last one.
fn check_after(before: &SliceJob, jobs: &[(String, SliceJob)]) -> Vec<String> {
    jobs.par_chunks(6)
        .flat_map_iter(|jobs| {
            let warm = BrixellEngine::new();
            let _ = slice(&warm, before);
            jobs.iter()
                .filter_map(|(name, after)| stale(&warm, name, after))
                .collect::<Vec<_>>()
        })
        .collect()
}

fn assert_none_stale(found: Vec<String>) {
    assert!(found.is_empty(), "stale cache:\n{}", found.join("\n"));
}

#[test]
fn every_setting_invalidates_what_it_changes() {
    // With what is off by default switched on, so the settings that only
    // matter then are seen too.
    let mut rich = base();
    for (k, v) in [
        ("enable_support", "1"),
        ("support_type", "normal(auto)"),
        ("skirt_loops", "2"),
        ("brim_type", "outer_only"),
        ("ironing_type", "top"),
        ("fuzzy_skin", "external"),
        ("wall_generator", "arachne"),
        ("seam_slope_type", "all"),
    ] {
        set(&mut rich.process, k, v);
    }
    let mut raft = base();
    for (k, v) in [
        ("raft_layers", "2"),
        ("enable_support", "1"),
        ("support_type", "tree(auto)"),
    ] {
        set(&mut raft.process, k, v);
    }
    let mut found = Vec::new();
    for (label, job) in [("rich", &rich), ("raft", &raft)] {
        let mut cases = Vec::new();
        for (kind, map) in [
            ("process", &job.process),
            ("machine", &job.machine),
            ("filament", &job.filaments[0]),
        ] {
            for (key, value) in map {
                let Some(v) = changed(value).filter(|_| read_by_the_engine(key)) else {
                    continue;
                };
                let mut after = job.clone();
                match kind {
                    "process" => &mut after.process,
                    "machine" => &mut after.machine,
                    _ => &mut after.filaments[0],
                }
                .insert(key.clone(), v);
                cases.push((format!("{label} {kind} {key}"), after));
            }
        }
        found.extend(check_after(job, &cases));
    }
    assert_none_stale(found);
}

#[test]
fn every_named_choice_invalidates_what_it_changes() {
    let choices: &[(&str, &[&str])] = &[
        ("wall_generator", &["classic", "arachne"]),
        ("seam_position", &["aligned", "back", "random"]),
        ("seam_slope_type", &["none", "external", "all"]),
        (
            "wall_sequence",
            &["inner wall/outer wall", "outer wall/inner wall"],
        ),
        ("wall_direction", &["auto", "ccw", "cw"]),
        ("fuzzy_skin", &["none", "external", "all", "allwalls"]),
        ("ironing_type", &["no ironing", "top", "topmost", "solid"]),
        (
            "ensure_vertical_shell_thickness",
            &[
                "none",
                "ensure_critical_only",
                "ensure_moderate",
                "ensure_all",
            ],
        ),
        ("gap_fill_target", &["everywhere", "topbottom", "nowhere"]),
        (
            "brim_type",
            &[
                "no_brim",
                "outer_only",
                "inner_only",
                "outer_and_inner",
                "auto_brim",
            ],
        ),
        ("print_sequence", &["by layer", "by object"]),
        (
            "top_surface_pattern",
            &["monotonic", "concentric", "alignedrectilinear"],
        ),
        (
            "bottom_surface_pattern",
            &["monotonic", "concentric", "alignedrectilinear"],
        ),
        (
            "internal_solid_infill_pattern",
            &["monotonic", "concentric"],
        ),
        (
            "sparse_infill_pattern",
            &["grid", "gyroid", "cubic", "honeycomb", "concentric", "line"],
        ),
        (
            "support_type",
            &["normal(auto)", "tree(auto)", "normal(manual)"],
        ),
    ];
    let mut cases = Vec::new();
    for (key, values) in choices {
        for value in *values {
            let mut after = base();
            if *key == "support_type" {
                set(&mut after.process, "enable_support", "1");
            }
            set(&mut after.process, key, value);
            cases.push((format!("{key} {value}"), after));
        }
    }
    assert_none_stale(check_after(&base(), &cases));
}

#[test]
fn moving_adding_and_reordering_parts_matches_a_fresh_slice() {
    // The ball's widest row of points lies between two layers, so its widest
    // slice is narrower than the mesh.
    let ball = Primitive::Sphere.mesh(5.55);
    let tube = Primitive::Cylinder.mesh(5.0);
    let plate = |parts: &[(&Mesh, f32, f32, u8)]| {
        let mut job = base();
        job.objects = parts
            .iter()
            .enumerate()
            .map(|(i, &(m, x, y, f))| object(&format!("part{i}"), placed(m, x, y), f))
            .collect();
        job
    };
    let plates = [
        ("one ball", plate(&[(&ball, 60.0, 60.0, 1)])),
        ("one ball, moved", plate(&[(&ball, 90.0, 75.0, 1)])),
        (
            "two balls",
            plate(&[(&ball, 60.0, 60.0, 1), (&ball, 90.0, 75.0, 1)]),
        ),
        (
            "tube then ball",
            plate(&[(&tube, 30.0, 60.0, 1), (&ball, 60.0, 60.0, 1)]),
        ),
        (
            "ball then tube",
            plate(&[(&ball, 60.0, 60.0, 1), (&tube, 30.0, 60.0, 1)]),
        ),
        (
            "touching",
            plate(&[(&ball, 60.0, 60.0, 1), (&tube, 63.0, 60.0, 1)]),
        ),
        (
            "two colours",
            plate(&[(&ball, 60.0, 60.0, 1), (&tube, 30.0, 60.0, 2)]),
        ),
        (
            "two colours, swapped",
            plate(&[(&ball, 60.0, 60.0, 2), (&tube, 30.0, 60.0, 1)]),
        ),
    ];
    assert_none_stale(
        plates
            .par_iter()
            .flat_map_iter(|(a, before)| {
                plates.iter().filter_map(move |(b, after)| {
                    let warm = BrixellEngine::new();
                    let _ = slice(&warm, before);
                    stale(&warm, &format!("{a} -> {b}"), after)
                })
            })
            .collect(),
    );
}
