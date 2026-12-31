//! Every print setting the app shows must do something in this engine: one
//! that is ignored lies to the user, one that is refused makes the slice fail.

use brixell_core::engine::{CancelToken, PlacedObject, SliceJob};
use brixell_core::settings::{Kind, SETTINGS};
use brixell_engine::BrixellEngine;
use brixell_mesh::{Mesh, Primitive, Transform};
use rayon::prelude::*;
use serde_json::{Map, Value};
use std::path::Path;

const CONFIG: &str = include_str!("../src/config.rs");

/// Shown, but only Orca follows it for now.
const ONLY_ORCA: &[&str] = &["flush_into_infill"];

#[test]
fn every_setting_on_screen_is_followed() {
    let (before, rest) = CONFIG
        .split_once("const NOT_YET")
        .expect("the refused list");
    let (refused, after) = rest.split_once("];").expect("the end of the list");
    let quoted = |id: &str| format!("\"{id}\"");
    let missing: Vec<_> = SETTINGS
        .iter()
        .map(|d| d.id)
        .filter(|id| !ONLY_ORCA.contains(id))
        .filter(|id| {
            let q = quoted(id);
            refused.contains(&q) || !(before.contains(&q) || after.contains(&q))
        })
        .collect();
    assert!(missing.is_empty(), "ignored or refused: {missing:?}");
}

fn profile(kind: &str, name: &str) -> Map<String, Value> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../resources/profiles/anycubic-kobra-4")
        .join(kind)
        .join(format!("{name}.json"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// Two plates joined by a pillar: a bridge, supports on the bed and on the part, flat tops, thin ribs.
fn beam() -> Mesh {
    let block = |(w, d): (f32, f32), h: f32, z: f32| {
        let mut t = Transform::IDENTITY;
        (t.m[0][0], t.m[1][1], t.m[2][2]) = (w, d, h);
        t.m[2][3] = z + h / 2.0;
        Primitive::Cube.mesh(1.0).transformed(&t)
    };
    let mut mesh = block((12.0, 12.0), 1.2, 0.0);
    mesh.append(&block((5.0, 5.0), 4.0, 1.0));
    // A nub too small to need a support.
    mesh.append(&block((0.5, 7.0), 0.6, 3.0));
    mesh.append(&block((20.0, 20.0), 2.4, 4.8));
    // Ribs about as thin as one line.
    mesh.append(&block((0.3, 14.0), 1.5, 7.0));
    mesh.append(&block((8.0, 0.5), 1.5, 7.0));
    mesh
}

/// A ring (overhangs, a hole) and the beam, in two colours when asked.
fn job(rich: &[(&str, &str)], colours: bool) -> SliceJob {
    let at = |mesh: Mesh, x: f32| {
        let b = mesh.bounds().unwrap();
        let c = b.center();
        let mut t = Transform::IDENTITY;
        t.m[0][3] = x - c.x;
        t.m[1][3] = 120.0 - c.y;
        t.m[2][3] = -b.min.z;
        mesh.transformed(&t)
    };
    let part = |name: &str, mesh, filament| PlacedObject {
        name: name.into(),
        mesh,
        filament,
        extras: Default::default(),
    };
    let pla = profile("filament", "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle");
    let mut process = profile("process", "0.20mm Standard @Anycubic Kobra 4 0.4 nozzle");
    for (k, v) in rich {
        process.insert((*k).into(), Value::String((*v).into()));
    }
    SliceJob {
        objects: vec![
            part("ring", at(Primitive::Torus.mesh(12.0), 100.0), 1),
            part("beam", at(beam(), 125.0), if colours { 2 } else { 1 }),
        ],
        machine: profile("machine", "Anycubic Kobra 4 0.4 nozzle"),
        process,
        filaments: vec![pla.clone(), pla],
        work_dir: std::env::temp_dir(),
        plate: Default::default(),
    }
}

/// The moves only: comments repeat the settings, so they always change.
fn moves(job: &SliceJob) -> Result<String, String> {
    let (text, _) = BrixellEngine::new()
        .slice_to_string(job, &CancelToken::default())
        .map_err(|e| e.to_string())?;
    Ok(text
        .lines()
        .map(|l| l.split(';').next().unwrap_or_default().trim_end())
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n"))
}

/// Settings these three plates cannot show: a width used only when the
/// others are zero, an order that needs parts further apart, a speed the
/// default role-based wipe replaces, width tuning that needs a tapered wall,
/// comments, which these moves leave out, and support rules for shapes
/// these plates lack: bridges, gentle slopes, trunks on the plate (each has
/// its own test), and filament choices that need an object's own settings,
/// a third colour or painted parts, vase and list-order settings, and
/// colour blocks, which need parts further apart.
const SEEN_ELSEWHERE: &[&str] = &[
    "brixell_support_auto",
    "brixell_support_everything",
    "brixell_supportless_pillars",
    "line_width",
    "print_sequence",
    "wipe_speed",
    "wall_transition_length",
    "wall_transition_filter_deviation",
    "gcode_label_objects",
    "gcode_comments",
    "min_width_top_surface",
    "support_critical_regions_only",
    "support_object_first_layer_gap",
    "bridge_no_support",
    "max_bridge_length",
    "tree_support_auto_brim",
    "tree_support_brim_width",
    "wall_filament",
    "sparse_infill_filament",
    "solid_infill_filament",
    "wipe_tower_filament",
    "mmu_segmented_region_max_width",
    "mmu_segmented_region_interlocking_depth",
    "spiral_starting_flow_ratio",
    "spiral_finishing_flow_ratio",
    "spiral_mode_smooth",
    "spiral_mode_max_xy_smoothing",
    "timelapse_type",
    "interlocking_beam",
    "interlocking_beam_width",
    "interlocking_orientation",
    "interlocking_beam_layer_count",
    "interlocking_depth",
    "interlocking_boundary_avoidance",
    "print_order",
    "brixell_color_blocks",
    "reduce_crossing_wall",
    "max_travel_detour_distance",
];

#[test]
fn every_value_on_screen_slices() {
    let jobs = [
        job(
            &[
                ("skirt_loops", "2"),
                ("ironing_type", "top"),
                ("fuzzy_skin", "external"),
                ("fuzzy_skin_noise_type", "perlin"),
                ("reduce_crossing_wall", "1"),
                ("min_bead_width", "85%"),
                ("wipe", "1"),
                ("small_perimeter_threshold", "5"),
                ("draft_shield", "enabled"),
                ("single_loop_draft_shield", "1"),
                ("hole_to_polyhole", "1"),
                ("make_overhang_printable", "1"),
                ("infill_combination", "1"),
            ],
            false,
        ),
        job(
            &[
                ("enable_support", "1"),
                ("support_type", "normal(auto)"),
                ("support_interface_bottom_layers", "2"),
                ("support_threshold_angle", "0"),
                ("raft_layers", "2"),
                ("only_one_wall_top", "1"),
                ("overhang_reverse", "1"),
                ("max_volumetric_extrusion_rate_slope", "100"),
            ],
            false,
        ),
        job(
            &[
                ("enable_support", "1"),
                ("support_type", "tree(auto)"),
                ("support_style", "tree_hybrid"),
                ("tree_support_auto_brim", "0"),
                ("wall_generator", "arachne"),
                ("brim_type", "outer_only"),
                ("seam_slope_type", "all"),
            ],
            true,
        ),
        job(
            &[
                ("enable_support", "1"),
                ("support_type", "tree(auto)"),
                ("support_style", "organic"),
                ("support_interface_loop_pattern", "1"),
            ],
            false,
        ),
    ];
    let plain: Vec<_> = jobs.par_iter().map(|j| moves(j).unwrap()).collect();
    let cases: Vec<(&str, Value)> = SETTINGS
        .iter()
        .flat_map(|d| {
            let values: Vec<String> = match d.kind {
                Kind::Choice { options } => options.iter().map(|o| (*o).to_owned()).collect(),
                Kind::Toggle => vec!["0".into(), "1".into()],
                Kind::Integer { min, max } => vec![min.to_string(), max.to_string()],
                Kind::Number {
                    min, max, percent, ..
                } => {
                    let unit = if percent { "%" } else { "" };
                    [min, min + (max - min) / 20.0, (min + max) / 2.0, max]
                        .map(|v| format!("{v}{unit}"))
                        .into()
                }
            };
            values.into_iter().map(|v| (d.id, Value::String(v)))
        })
        .collect();
    let results: Vec<_> = cases
        .par_iter()
        .map(|(id, value)| {
            let mut wrong = Vec::new();
            let mut changed = false;
            for (j, before) in jobs.iter().zip(&plain) {
                let mut j = j.clone();
                j.process.insert((*id).into(), value.clone());
                match moves(&j) {
                    Err(e) => wrong.push(e),
                    Ok(text) => {
                        changed |= text != *before;
                        if text.contains("NaN") || text.contains("inf") {
                            wrong.push("not a number".into());
                        }
                    }
                }
            }
            (*id, value, wrong, changed)
        })
        .collect();
    for (id, value, wrong, _) in &results {
        // Printing one part at a time has real limits, and says so.
        if *id != "print_sequence" {
            assert!(wrong.is_empty(), "{id}={value}: {wrong:?}");
        }
    }
    let idle: Vec<_> = SETTINGS
        .iter()
        .map(|d| d.id)
        .filter(|id| results.iter().all(|r| r.0 != *id || !r.3))
        .filter(|id| !SEEN_ELSEWHERE.contains(id) && !ONLY_ORCA.contains(id))
        .collect();
    assert!(idle.is_empty(), "change nothing: {idle:?}");
}
