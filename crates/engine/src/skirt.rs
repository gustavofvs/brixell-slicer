//! Skirt and brim: loops around the first layer that prime the nozzle
//! (skirt) or hold the part down (brim).

use crate::config::{Brim, Config};
use crate::geom::{self, Contour, Point, Shapes, to_units};
use crate::regions::{LayerRegions, Widths};
use crate::toolpath::{Path, Role};

/// Object number for lines that belong to no object (the skirt).
pub const NO_OBJECT: usize = usize::MAX;

/// Outline of each first-layer island, with its object.
fn outlines(cfg: &Config, first: &LayerRegions) -> Vec<(Shapes, usize)> {
    let w = Widths::for_layer(cfg, 0);
    first
        .islands
        .iter()
        .filter_map(|isl| {
            let outer = isl.walls.first()?;
            Some((geom::offset(outer, to_units(w.outer / 2.0)), isl.object))
        })
        .collect()
}

/// How tall a part is for its footprint decides the automatic brim: over
/// three times the side of a square of the same area. A Benchy (2.5) gets
/// none, as in Orca; a 10 × 10 × 40 mm pillar (4) gets one.
fn wants_auto_brim(height: f64, area: f64) -> bool {
    area > 0.0 && height / area.sqrt() > 3.0
}

/// Brim loops for the first layer, innermost first, so each loop presses
/// against the one before.
pub fn brim(cfg: &Config, first: &LayerRegions, object_heights: &[f64]) -> Vec<Path> {
    if cfg.brim == Brim::None || cfg.brim_width <= 0.0 {
        return Vec::new();
    }
    let w = Widths::for_layer(cfg, 0).outer;
    let spacing = Config::spacing(w, cfg.first_layer_height);
    let loops = (cfg.brim_width / spacing).floor().max(1.0) as usize;
    let mut out = Vec::new();
    let all = outlines(cfg, first);
    // The automatic brim looks at each object's whole footprint: a small
    // island inside a big part is held by the rest.
    let mut footprint: Vec<f64> = Vec::new();
    for (outline, object) in &all {
        if footprint.len() <= *object {
            footprint.resize(object + 1, 0.0);
        }
        footprint[*object] += geom::area_mm2(outline);
    }
    for (outline, object) in all {
        let height = object_heights.get(object).copied().unwrap_or(0.0);
        let (outer, inner) = match cfg.brim {
            Brim::Outer => (true, false),
            Brim::Inner => (false, true),
            Brim::Both => (true, true),
            Brim::Auto => (wants_auto_brim(height, footprint[object]), false),
            Brim::None => (false, false),
        };
        for k in 0..loops {
            let d = cfg.brim_gap + w / 2.0 + spacing * k as f64;
            if outer {
                for shape in geom::offset(&outline, to_units(d)) {
                    out.push(loop_path(shape[0].clone(), Role::Brim, w, object));
                }
            }
            if inner {
                // Inside the holes, moving away from the hole's edge.
                for shape in &outline {
                    for hole in &shape[1..] {
                        let as_area = vec![hole.iter().rev().copied().collect::<Contour>()];
                        for s in geom::offset(&[as_area], -to_units(d)) {
                            out.push(loop_path(s[0].clone(), Role::Brim, w, object));
                        }
                    }
                }
            }
        }
    }
    out
}

/// Skirt loops around everything on the first layer (and the brim),
/// outermost first, at `skirt_distance`.
pub fn skirt(cfg: &Config, first: &LayerRegions, brim: &[Path]) -> Vec<Path> {
    if cfg.skirt_loops == 0 && cfg.min_skirt_length <= 0.0 {
        return Vec::new();
    }
    let w = Widths::for_layer(cfg, 0).outer;
    let spacing = Config::spacing(w, cfg.first_layer_height);
    let points = outlines(cfg, first)
        .into_iter()
        .flat_map(|(s, _)| s.into_iter().flat_map(|shape| shape.into_iter().next()))
        .flatten()
        .chain(brim.iter().flat_map(|p| p.points.iter().copied()));
    let hull = geom::convex_hull(points);
    if hull.len() < 3 {
        return Vec::new();
    }
    let base = cfg.skirt_distance + w / 2.0 - if brim.is_empty() { 0.0 } else { w / 2.0 };
    let mut out = Vec::new();
    let mut length = 0.0;
    let mut k = 0;
    while k < cfg.skirt_loops.max(1) || (length < cfg.min_skirt_length && k < 50) {
        let d = base + spacing * k as f64;
        for shape in geom::offset(&[vec![hull.clone()]], to_units(d)) {
            let p = loop_path(shape[0].clone(), Role::Skirt, w, NO_OBJECT);
            length += path_length(&p.points);
            out.push(p);
        }
        k += 1;
    }
    out.reverse();
    out
}

fn loop_path(mut contour: Contour, role: Role, width: f64, object: usize) -> Path {
    if let Some(&first) = contour.first() {
        contour.push(first);
    }
    Path {
        role,
        width,
        points: contour,
        overhang: 0,
        widths: Vec::new(),
        object,
        travel_inside: false,
        tool: None,
        region: Default::default(),
        scarf_z: Vec::new(),
        scarf_flow: Vec::new(),
    }
}

fn path_length(points: &[Point]) -> f64 {
    points
        .windows(2)
        .map(|w| (geom::dist2(w[0], w[1]) as f64).sqrt() / geom::SCALE)
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::regions::build;
    use crate::slicer::{plan_layers, slice_mesh};
    use crate::testing::{config, cube};

    fn first_layer(cfg: &Config) -> LayerRegions {
        let mesh = cube(20.0, 20.0, 20.0, 5.0);
        let layers = plan_layers(cfg, 5.0);
        let slices = slice_mesh(&mesh, &layers, 12);
        build(cfg, &layers, &slices).remove(0)
    }

    #[test]
    fn brim_loops_fill_the_brim_width() {
        let mut cfg = config();
        cfg.brim = Brim::Outer;
        cfg.brim_width = 3.0;
        let first = first_layer(&cfg);
        let b = brim(&cfg, &first, &[5.0]);
        let w = Widths::for_layer(&cfg, 0).outer;
        let expected = (3.0 / Config::spacing(w, cfg.first_layer_height)).floor() as usize;
        assert_eq!(b.len(), expected);
        // Innermost first, each one longer.
        assert!(path_length(&b[0].points) < path_length(&b[1].points));
        assert!(path_length(&b[0].points) > 80.0);
    }

    #[test]
    fn auto_brim_skips_squat_parts() {
        let cfg = config();
        let first = first_layer(&cfg);
        assert!(brim(&cfg, &first, &[5.0]).is_empty());
        assert!(!brim(&cfg, &first, &[70.0]).is_empty());
    }

    #[test]
    fn skirt_goes_around_at_its_distance() {
        let mut cfg = config();
        cfg.skirt_loops = 2;
        cfg.skirt_distance = 3.0;
        let first = first_layer(&cfg);
        let s = skirt(&cfg, &first, &[]);
        assert_eq!(s.len(), 2);
        // Outermost first; the inner one is about 2 × (10 + 3) mm across.
        let inner = &s[1];
        let xs: Vec<f64> = inner.points.iter().map(|p| geom::to_mm(p.x)).collect();
        let span = xs.iter().copied().fold(f64::MIN, f64::max)
            - xs.iter().copied().fold(f64::MAX, f64::min);
        assert!((span - 26.0).abs() < 1.0, "{span}");
    }
}
