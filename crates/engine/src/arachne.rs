//! Arachne-inspired variable-width wall generation.
//!
//! When `wall_generator = "arachne"`, features thinner than a single outer wall
//! and narrow interior cores between walls (ribs, tapered wedges, text strokes)
//! print as smooth, continuous variable-width wall paths instead of leaving
//! voids or falling back to fragmented gap fill.

#[cfg(doc)]
use crate::config::Config;
use crate::gapfill;
use crate::geom::{self, Point, Shape};
use crate::toolpath::{Path, Role};

/// Width and transition parameters for a batch of variable-width wall beads.
#[derive(Debug, Clone, Copy)]
pub struct BeadSpec {
    pub role: Role,
    pub min_feature: f64,
    pub min_bead: f64,
    pub max_bead: f64,
    pub transition_len: f64,
    /// Width changes smaller than this are ironed out, mm
    /// (`wall_transition_filter_deviation`).
    pub filter: f64,
    /// Beads shorter than this are dropped, mm (`min_length_factor` widths).
    pub min_length: f64,
    pub default_width: f64,
    /// Added to the measured width ([`Config::rounding`]) where a bead fills
    /// a gap between lines; 0 where it is a wall by itself.
    pub rounding: f64,
}

/// Builds ordered variable-width wall paths for `shapes`, clamping bead widths
/// to `[spec.min_bead, spec.max_bead]` and smoothing transitions over `spec.transition_len`.
pub fn build_beads(shapes: &[Shape], spec: BeadSpec, start: Option<Point>) -> Vec<Path> {
    if shapes.is_empty() {
        return Vec::new();
    }
    let mut beads: Vec<gapfill::Bead> = shapes
        .iter()
        .flat_map(|part| gapfill::centerlines(part, spec.min_feature, spec.max_bead))
        .filter(|(points, _)| points.len() >= 2 && length_mm(points) >= spec.min_length)
        .collect();
    if beads.is_empty() {
        return Vec::new();
    }
    let mut at = start;
    let mut out = Vec::with_capacity(beads.len());
    while !beads.is_empty() {
        let here = at.unwrap_or(beads[0].0[0]);
        let (k, flip) = beads
            .iter()
            .enumerate()
            .map(|(k, (pts, _))| {
                let a = geom::dist2(here, pts[0]);
                let b = geom::dist2(here, pts[pts.len() - 1]);
                (k, b < a, a.min(b))
            })
            .min_by_key(|&(_, _, d)| d)
            .map(|(k, flip, _)| (k, flip))
            .expect("beads left");
        let (mut points, mut widths) = beads.swap_remove(k);
        if flip {
            let n = points.len();
            points.reverse();
            widths = (0..n)
                .map(|j| if j == 0 { 0.0 } else { widths[n - j] })
                .collect();
        }
        for w in widths.iter_mut().skip(1) {
            *w = (*w).clamp(spec.min_bead, spec.max_bead);
        }
        steady(&mut widths, spec.filter);
        gapfill::smooth_widths(&points, &mut widths, spec.transition_len);
        for w in widths.iter_mut().skip(1) {
            *w += spec.rounding;
        }
        at = points.last().copied();
        out.push(Path {
            role: spec.role,
            width: spec.default_width,
            points,
            overhang: 0,
            widths,
            travel_inside: false,
            tool: None,
            object: 0,
            region: Default::default(),
            scarf_z: Vec::new(),
            scarf_flow: Vec::new(),
        });
    }
    out
}

fn length_mm(points: &[Point]) -> f64 {
    points
        .windows(2)
        .map(|w| (geom::dist2(w[0], w[1]) as f64).sqrt() / geom::SCALE)
        .sum()
}

/// Keeps a bead at one width until the measured one strays more than
/// `filter` from it, so small wobbles of the outline do not show.
fn steady(widths: &mut [f64], filter: f64) {
    if filter <= 0.0 || widths.len() < 3 {
        return;
    }
    let mut held = widths[1];
    for w in widths.iter_mut().skip(1) {
        if (*w - held).abs() > filter {
            held = *w;
        }
        *w = held;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::BrixellEngine;
    use crate::geom::point_mm;
    use brixell_core::engine::{CancelToken, PlacedObject, SliceJob};
    use serde_json::{Map, Value};
    use std::path::Path;

    fn profile(kind: &str, name: &str) -> Map<String, Value> {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../resources/profiles/anycubic-kobra-4")
            .join(kind)
            .join(format!("{name}.json"));
        let text = std::fs::read_to_string(&path).expect("profile exists");
        serde_json::from_str(&text).expect("valid json")
    }

    fn wedge_shape() -> Shape {
        // Tapered wedge from 0.25 mm height at x=0 to 1.0 mm height at x=20 mm.
        vec![vec![
            point_mm(0.0, 0.0),
            point_mm(20.0, 0.0),
            point_mm(20.0, 1.0),
            point_mm(0.0, 0.25),
        ]]
    }

    #[test]
    fn small_wobbles_keep_one_width() {
        let mut w = vec![0.0, 0.40, 0.42, 0.39, 0.60, 0.61];
        steady(&mut w, 0.05);
        assert_eq!(w, vec![0.0, 0.40, 0.40, 0.40, 0.60, 0.60]);
    }

    #[test]
    fn tapered_wedge_produces_smooth_variable_width_bead() {
        let wedge = wedge_shape();
        let spec = BeadSpec {
            role: Role::OuterWall,
            min_feature: 0.1,
            min_bead: 0.25,
            max_bead: 0.85,
            transition_len: 0.4,
            filter: 0.0,
            min_length: 0.0,
            default_width: 0.42,
            rounding: 0.0,
        };
        let paths = build_beads(&[wedge], spec, None);
        assert_eq!(paths.len(), 1);
        let widths: Vec<f64> = paths[0].widths.iter().copied().skip(1).collect();
        assert!(widths.len() >= 3);
        let min_w = widths.iter().copied().fold(f64::INFINITY, f64::min);
        let max_w = widths.iter().copied().fold(f64::NEG_INFINITY, f64::max);
        assert!(
            max_w > min_w + 0.2,
            "expected tapered widths, got {min_w}..{max_w}"
        );
        assert!(
            min_w >= 0.249 && max_w <= 0.851,
            "out of clamp: {min_w}..{max_w}"
        );
    }

    #[test]
    fn thin_rib_uses_variable_inner_wall_in_arachne_mode() {
        let mut rib = crate::testing::cube(120.0, 120.0, 1.0, 5.0);
        for v in &mut rib.vertices {
            if v.x > 120.5 {
                v.x = 121.15; // 1.15 mm wide rib: 2 outer walls leave a narrow core
            }
            if v.y > 120.5 {
                v.y = 140.0;
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let base_job = |mode: &str| {
            let mut process = profile("process", "0.20mm Standard @Anycubic Kobra 4 0.4 nozzle");
            process.insert("wall_generator".into(), Value::String(mode.into()));
            process.insert("wall_loops".into(), Value::String("2".into()));
            SliceJob {
                objects: vec![PlacedObject {
                    name: "rib".into(),
                    mesh: rib.clone(),
                    filament: 1,
                    extras: Default::default(),
                }],
                machine: profile("machine", "Anycubic Kobra 4 0.4 nozzle"),
                process,
                filaments: vec![profile(
                    "filament",
                    "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle",
                )],
                work_dir: dir.path().to_owned(),
                plate: Default::default(),
            }
        };

        let (arachne_gcode, arachne_stats) = BrixellEngine::new()
            .slice_to_string(&base_job("arachne"), &CancelToken::default())
            .unwrap();
        let (classic_gcode, _) = BrixellEngine::new()
            .slice_to_string(&base_job("classic"), &CancelToken::default())
            .unwrap();

        assert!(arachne_gcode.contains(";TYPE:Outer wall"));
        assert!(
            arachne_gcode.contains(";TYPE:Inner wall"),
            "arachne should fill narrow rib core as variable-width Inner wall"
        );
        // Solid rib volume: 1.15 × 20 × 5 = 115 mm³; allow ±18% for rounding/top/bottom overlap.
        let mm3 = arachne_stats.filament_mm * std::f64::consts::PI * (1.75_f64 / 2.0).powi(2);
        assert!(mm3 > 85.0 && mm3 < 145.0, "unexpected volume: {mm3:.1} mm³");
        assert_ne!(
            arachne_gcode, classic_gcode,
            "arachne should differ from classic on thin rib"
        );
    }
}
