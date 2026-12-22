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

/// Skirt loops around everything on the first layer (and the brim), or
/// around each object, outermost first, at `skirt_distance`.
pub fn skirt(cfg: &Config, first: &LayerRegions, brim: &[Path]) -> Vec<Path> {
    if cfg.skirt_loops == 0 && cfg.min_skirt_length <= 0.0 {
        return Vec::new();
    }
    let w = Widths::for_layer(cfg, 0).outer;
    let all = outlines(cfg, first);
    let groups: Vec<Option<usize>> = if cfg.skirt_per_object {
        let mut objects: Vec<usize> = all.iter().map(|(_, o)| *o).collect();
        objects.sort_unstable();
        objects.dedup();
        objects.into_iter().map(Some).collect()
    } else {
        vec![None]
    };
    let mut out = Vec::new();
    for group in groups {
        let mine = |o: usize| group.is_none_or(|g| g == o);
        let points = all
            .iter()
            .filter(|(_, o)| mine(*o))
            .flat_map(|(s, _)| s.iter().flat_map(|shape| shape.iter().next()))
            .flatten()
            .copied()
            .chain(
                brim.iter()
                    .filter(|p| mine(p.object))
                    .flat_map(|p| p.points.iter().copied()),
            );
        let hull = geom::convex_hull(points);
        if hull.len() < 3 {
            continue;
        }
        let has_brim = brim.iter().any(|p| mine(p.object));
        out.extend(loops_around(cfg, &hull, w, has_brim));
    }
    out
}

/// Skirt loops around one hull, outermost first, each starting at the
/// skirt start angle.
fn loops_around(cfg: &Config, hull: &Contour, w: f64, has_brim: bool) -> Vec<Path> {
    let spacing = Config::spacing(w, cfg.first_layer_height);
    let base = cfg.skirt_distance + w / 2.0 - if has_brim { w / 2.0 } else { 0.0 };
    let mut out = Vec::new();
    let mut length = 0.0;
    let mut k = 0;
    while k < cfg.skirt_loops.max(1) || (length < cfg.min_skirt_length && k < 50) {
        let d = base + spacing * k as f64;
        for shape in geom::offset(&[vec![hull.clone()]], to_units(d)) {
            let contour = start_at_angle(shape[0].clone(), cfg.skirt_start_angle);
            let p = loop_path(contour, Role::Skirt, w, NO_OBJECT);
            length += path_length(&p.points);
            out.push(p);
        }
        k += 1;
    }
    out.reverse();
    out
}

/// `c` turned so it starts at the point closest to `angle` degrees around
/// its middle.
fn start_at_angle(mut c: Contour, angle: f64) -> Contour {
    if c.is_empty() {
        return c;
    }
    let k = c.len() as f64;
    let (sx, sy) = c.iter().fold((0.0, 0.0), |(x, y), p| {
        (x + f64::from(p.x), y + f64::from(p.y))
    });
    let (cx, cy) = (sx / k, sy / k);
    let want = angle.to_radians();
    let off = |p: &Point| {
        let a = (f64::from(p.y) - cy).atan2(f64::from(p.x) - cx);
        let d = (a - want).rem_euclid(std::f64::consts::TAU);
        d.min(std::f64::consts::TAU - d)
    };
    if let Some(i) = (0..c.len()).min_by(|&a, &b| off(&c[a]).total_cmp(&off(&c[b]))) {
        c.rotate_left(i);
    }
    c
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
