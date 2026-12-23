//! Printing without any support (`brixell_supportless`).
//!
//! Skin that has nothing under it is printed as arcs: rings grown out from
//! the part of the layer below that holds it, one line apart, printed in
//! order from the hold outwards. Each ring is laid against the one before
//! it, so every line rests on plastic that has already cooled instead of on
//! air. The walls of that layer go after the arcs, leaning on them.
//!
//! This works for anything that grows out of the part below: shelves and
//! flat overhangs held on one side (even wide ones), long bridges, the
//! underside of a T, mushroom caps. It cannot work for a part that starts in
//! mid air, with nothing below it to grow from (the tip of an arm pointing
//! down, a letter hanging from above): those are listed by
//! [`floating_starts`] so the app can warn before printing.

use crate::curves;
use crate::geom::{self, Point, Shapes};
use crate::slicer::Layer;

/// Bridges where every point lies this close to a hold (mm) stay straight
/// bridges: up to about twice this span, straight strands hold fine and
/// print much faster than arcs.
pub const STRAIGHT_REACH: f64 = 10.0;

/// Arcs are printed at most this fast (mm/s), so each one cools enough to
/// carry the next.
pub const ARC_SPEED: f64 = 4.0;

/// The rings, cut to `area`, in printing order: ring by ring from the hold
/// outwards, and along each ring from the nearest piece.
pub fn ordered_arcs(
    rings: &[Vec<Point>],
    area: &Shapes,
    width: f64,
    from: Point,
) -> Vec<Vec<Point>> {
    let cut = curves::clip(rings, area, width, 0, true);
    let mut pieces: Vec<(i64, Vec<Point>)> = cut
        .lines
        .iter()
        .zip(cut.inner)
        .map(|(l, mid)| {
            let mut pts = Vec::with_capacity(mid.len() + 2);
            pts.push(l.a);
            pts.extend(mid);
            pts.push(l.b);
            (l.row, pts)
        })
        .collect();
    pieces.sort_by_key(|p| p.0);
    let mut out = Vec::with_capacity(pieces.len());
    let mut at = from;
    let mut start = 0;
    while start < pieces.len() {
        let row = pieces[start].0;
        let end = start + pieces[start..].iter().take_while(|p| p.0 == row).count();
        let mut left: Vec<Vec<Point>> = pieces[start..end]
            .iter_mut()
            .map(|p| std::mem::take(&mut p.1))
            .collect();
        while !left.is_empty() {
            let (k, flip) = left
                .iter()
                .enumerate()
                .map(|(k, p)| {
                    let a = geom::dist2(at, p[0]);
                    let b = geom::dist2(at, p[p.len() - 1]);
                    (k, b < a, a.min(b))
                })
                .min_by_key(|&(_, _, d)| d)
                .map(|(k, f, _)| (k, f))
                .expect("pieces left");
            let mut p = left.swap_remove(k);
            if flip {
                p.reverse();
            }
            at = p[p.len() - 1];
            out.push(p);
        }
        start = end;
    }
    out
}

/// Heights (mm) of the layers where some part starts with nothing at all
/// under it: there is nothing to grow arcs from, so it would print in air.
pub fn floating_starts(layers: &[Layer], slices: &[Shapes]) -> Vec<f64> {
    (1..slices.len().min(layers.len()))
        .filter(|&i| {
            let below = &slices[i - 1];
            slices[i].iter().any(|s| {
                // Specks left by the slicing are not parts.
                geom::shape_area_mm2(s) >= 0.2
                    && geom::intersect(std::slice::from_ref(s), below).is_empty()
            })
        })
        .map(|i| layers[i].print_z)
        .collect()
}
