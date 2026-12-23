//! Beam interlocking between parts of different filaments
//! (`interlocking_beam`).
//!
//! Two filaments that touch side by side hold on to each other badly, above
//! all two that do not bond, like PLA and TPU. Near the line where they
//! meet, the layer is cut into straight beams: every other beam belongs to
//! one part, the beams between to the other, so each part reaches into the
//! other like the fingers of two hands. The beams turn a quarter turn every
//! few layers, which locks the parts together in every direction. The outer
//! surface keeps its colours clean: no beam comes near it.

use crate::geom::{self, Point, Shape, Shapes};
use crate::slicer::Layer;
use rayon::prelude::*;
use std::sync::Arc;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Beams {
    /// Beam width, mm.
    pub width: f64,
    /// Layers before the beams turn.
    pub layers: usize,
    /// How far from where the parts meet the beams reach, mm.
    pub depth: f64,
    /// How far the beams stay from the outer surface, mm.
    pub avoid: f64,
    /// Beam direction, degrees.
    pub angle: f64,
}

/// Interlocks every pair of touching parts printed with different
/// filaments (`filament[k]` is part k's). Returns the parts it changed.
pub fn apply(
    beams: &Beams,
    layers: &[Layer],
    per_object: &mut [Arc<Vec<Shapes>>],
    filament: &[u8],
) -> std::collections::BTreeSet<usize> {
    let mut touched = std::collections::BTreeSet::new();
    let n = per_object.len();
    let pairs: Vec<(usize, usize)> = (0..n)
        .flat_map(|a| (a + 1..n).map(move |b| (a, b)))
        .filter(|&(a, b)| filament.get(a) != filament.get(b))
        .collect();
    if pairs.is_empty() {
        return touched;
    }
    let count = layers
        .len()
        .min(per_object.iter().map(|o| o.len()).min().unwrap_or(0));
    // Each layer on its own, then written back.
    let changed: Vec<Vec<(usize, Shapes)>> = (0..count)
        .into_par_iter()
        .map(|i| {
            let mut now: Vec<Option<Shapes>> = vec![None; n];
            for &(a, b) in &pairs {
                let sa = now[a].clone().unwrap_or_else(|| per_object[a][i].clone());
                let sb = now[b].clone().unwrap_or_else(|| per_object[b][i].clone());
                if let Some((na, nb)) = lock_layer(beams, i, &sa, &sb) {
                    now[a] = Some(na);
                    now[b] = Some(nb);
                }
            }
            now.into_iter()
                .enumerate()
                .filter_map(|(k, s)| s.map(|s| (k, s)))
                .collect()
        })
        .collect();
    for (i, layer) in changed.into_iter().enumerate() {
        for (k, shapes) in layer {
            Arc::make_mut(&mut per_object[k])[i] = shapes;
            touched.insert(k);
        }
    }
    touched
}

/// Parts `a` and `b` of layer `index` with their beams swapped, or `None`
/// when they do not meet there.
fn lock_layer(beams: &Beams, index: usize, a: &Shapes, b: &Shapes) -> Option<(Shapes, Shapes)> {
    if a.is_empty() || b.is_empty() {
        return None;
    }
    let depth = geom::to_units(beams.depth);
    let (ba, bb) = (geom::bounds(a)?, geom::bounds(b)?);
    let grow = |(lo, hi): (Point, Point)| {
        (
            Point::new(lo.x - depth, lo.y - depth),
            Point::new(hi.x + depth, hi.y + depth),
        )
    };
    if geom::boxes_disjoint_bounds(grow(ba), bb) {
        return None;
    }
    let inner = geom::offset(&geom::union(a, b), -geom::to_units(beams.avoid));
    let zone_a = geom::intersect(&geom::intersect(a, &geom::offset(b, depth)), &inner);
    let zone_b = geom::intersect(&geom::intersect(b, &geom::offset(a, depth)), &inner);
    if zone_a.is_empty() && zone_b.is_empty() {
        return None;
    }
    let zone = geom::union(&zone_a, &zone_b);
    let turn = if (index / beams.layers.max(1)) % 2 == 1 {
        90.0
    } else {
        0.0
    };
    let stripes = stripes(&zone, beams.width, beams.angle + turn);
    // In the zone, the stripes go to `a` and the gaps between to `b`.
    let a_new = geom::union(
        &geom::difference(a, &geom::difference(&zone_a, &stripes)),
        &geom::intersect(&zone_b, &stripes),
    );
    let b_new = geom::union(
        &geom::difference(b, &geom::intersect(&zone_b, &stripes)),
        &geom::difference(&zone_a, &stripes),
    );
    Some((a_new, b_new))
}

/// Every other band `width` mm wide at `angle` degrees, over `area`. The
/// bands are laid from the bed's origin, so they line up on every part.
fn stripes(area: &Shapes, width: f64, angle: f64) -> Shapes {
    let Some((lo, hi)) = geom::bounds(area) else {
        return Vec::new();
    };
    let (s, c) = angle.to_radians().sin_cos();
    // Across the bands: n = (c, s); along them: d = (-s, c).
    let corners = [(lo.x, lo.y), (hi.x, lo.y), (lo.x, hi.y), (hi.x, hi.y)]
        .map(|(x, y)| (f64::from(x), f64::from(y)));
    let across = corners.map(|(x, y)| x * c + y * s);
    let along = corners.map(|(x, y)| -x * s + y * c);
    let min = |v: [f64; 4]| v.iter().copied().fold(f64::MAX, f64::min);
    let max = |v: [f64; 4]| v.iter().copied().fold(f64::MIN, f64::max);
    let w = width * geom::SCALE;
    let (t0, t1) = (
        (min(across) / w).floor() as i64,
        (max(across) / w).ceil() as i64,
    );
    let (s0, s1) = (min(along) - w, max(along) + w);
    let at = |t: f64, u: f64| {
        Point::new(
            (t * c - u * s).round() as i32,
            (t * s + u * c).round() as i32,
        )
    };
    let bands: Shapes = (t0..t1)
        .filter(|k| k.rem_euclid(2) == 0)
        .map(|k| {
            let (a, b) = (k as f64 * w, (k + 1) as f64 * w);
            let shape: Shape = vec![vec![at(a, s0), at(b, s0), at(b, s1), at(a, s1)]];
            shape
        })
        .collect();
    geom::intersect(&bands, area)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn square(x0: f64, y0: f64, x1: f64, y1: f64) -> Shapes {
        let p = |x: f64, y: f64| geom::point_mm(x, y);
        vec![vec![vec![p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1)]]]
    }

    #[test]
    fn touching_parts_swap_beams_near_where_they_meet() {
        let beams = Beams {
            width: 0.8,
            layers: 2,
            depth: 1.6,
            avoid: 1.6,
            angle: 0.0,
        };
        let a = square(0.0, 0.0, 10.0, 10.0);
        let b = square(10.0, 0.0, 20.0, 10.0);
        let (na, nb) = lock_layer(&beams, 0, &a, &b).expect("they meet");
        // Same plastic in all, shared differently.
        let total = geom::area_mm2(&a) + geom::area_mm2(&b);
        assert!((geom::area_mm2(&na) + geom::area_mm2(&nb) - total).abs() < 0.05);
        assert!(
            geom::intersect(&na, &nb)
                .iter()
                .map(geom::shape_area_mm2)
                .sum::<f64>()
                < 0.01
        );
        // Each part now reaches into the other.
        assert!(!geom::intersect(&na, &b).is_empty());
        assert!(!geom::intersect(&nb, &a).is_empty());
        // Away from the outside: the outer edge keeps its colours.
        let edge = square(0.0, 0.0, 20.0, 1.0);
        assert!(geom::area_mm2(&geom::intersect(&nb, &geom::intersect(&edge, &a))) < 0.01);
        // Far parts are left alone.
        assert!(lock_layer(&beams, 0, &a, &square(30.0, 0.0, 40.0, 10.0)).is_none());
    }
}
