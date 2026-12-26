//! Printing without supports (`brixell_supportless`).
//!
//! Skin that straight strands cannot span is printed as waves: thin lines
//! that go out from what holds the skin, each laid against the one before
//! it, slowly and with the fan on, so every line rests on plastic that has
//! already set instead of on air. Like ripples in a pond with rocks, the
//! waves go round holes and corners: each one is the front of what is
//! already printed, moved on by a line, and never jumps over a gap. The
//! walls of the layer go after the waves, leaning on them.
//!
//! The idea of arcs over air is Steven McCulloch's (2022) and that of
//! wavefronts comes from the WaveOverhangs research (2026), whose published
//! line spacing, flow and speed are used here. The code is our own.
//!
//! Nothing can begin in mid air, though: the tip of an arm that points down
//! has no neighbour to lean on. There, and only there, a thin pillar holds a
//! small spot (see [`seeds`]) and the waves start from it.

use crate::curves;
use crate::geom::{self, Point, Shape, Shapes, to_units};
use crate::overhang::ShapeIndex;
use crate::slicer::Layer;
use rayon::prelude::*;

/// Straight bridges go up to this far (mm): they hold fine and print much
/// faster than waves.
pub const STRAIGHT: f64 = 20.0;

/// Speed of the waves (mm/s): each line sets enough to carry the next.
pub const WAVE_SPEED: f64 = 2.0;

/// Speed of walls over air (mm/s): faster they pull the waves along.
pub const WALL_SPEED: f64 = 10.0;

/// Size (mm) of the spot a pillar holds, across.
const SEED: f64 = 4.0;
/// Radius (mm) of the dot in the middle of it where the waves start.
pub const SEED_START: f64 = 0.2;
/// Farthest (mm) anything that starts in mid air may be from a pillar.
const SEED_REACH: f64 = 12.0;
/// Pillars for one part of a layer, at most.
const MOST_SEEDS: usize = 64;
/// Parts of a layer smaller than this (mm²) are left by the slicing.
const SPECK: f64 = 0.2;

/// Distance between waves (mm), from the published 0.35 for a 0.4 nozzle.
pub fn pitch(nozzle: f64) -> f64 {
    nozzle * 0.875
}

/// Thickness (mm) of the round strand of a wave: 0.15 mm³ for each mm with a
/// 0.4 nozzle, whatever the layer, since nothing presses it flat.
pub fn strand(nozzle: f64) -> f64 {
    nozzle * 1.0925
}

/// The waves over `room` from what `anchor` holds, as closed lines, each
/// with its number: 0 is laid first, on the hold itself.
pub fn waves(anchor: &Shapes, room: &Shapes, step: i32) -> Vec<(i64, Vec<Point>)> {
    let mut out = Vec::new();
    if step <= 0 || room.is_empty() {
        return out;
    }
    let hold = geom::union_all(anchor);
    let allowed = geom::union(room, &hold);
    // The first line lies on the hold, the second on its edge. What is too
    // narrow for that is where the waves start as it is.
    let mut done = geom::offset(&hold, -step);
    let narrow = geom::difference(&hold, &geom::offset(&done, step));
    done.extend(geom::open(&narrow, step / 4));
    let mut area = geom::area_mm2(&done);
    for k in 0.. {
        for c in geom::offset(&done, step / 2).iter().flatten() {
            if c.len() >= 3 {
                let mut line = c.clone();
                line.push(c[0]);
                out.push((k, line));
            }
        }
        let next = geom::intersect(&geom::offset(&done, step), &allowed);
        done = geom::clean(next, 5);
        let now = geom::area_mm2(&done);
        if now <= area + 0.01 {
            break;
        }
        area = now;
    }
    out
}

/// The waves cut to `area`, in printing order: one front after the other,
/// and along each from the nearest piece.
pub fn in_order(
    waves: &[(i64, Vec<Point>)],
    area: &Shapes,
    min_len: f64,
    from: Point,
) -> Vec<Vec<Point>> {
    let lines: Vec<Vec<Point>> = waves.iter().map(|w| w.1.clone()).collect();
    let cut = curves::clip(&lines, area, min_len, 0, true);
    let mut pieces: Vec<(i64, Vec<Point>)> = cut
        .lines
        .iter()
        .zip(cut.inner)
        .map(|(l, mid)| {
            let mut pts = Vec::with_capacity(mid.len() + 2);
            pts.push(l.a);
            pts.extend(mid);
            pts.push(l.b);
            (waves[l.row as usize].0, pts)
        })
        .collect();
    pieces.sort_by_key(|p| p.0);
    let mut out = Vec::with_capacity(pieces.len());
    let mut at = from;
    let mut start = 0;
    while start < pieces.len() {
        let front = pieces[start].0;
        let end = start + pieces[start..].iter().take_while(|p| p.0 == front).count();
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

/// The parts of a layer with nothing at all under them.
fn floating<'a>(slice: &'a Shapes, below: &'a Shapes) -> impl Iterator<Item = &'a Shape> {
    slice
        .iter()
        .filter(move |s| geom::shape_area_mm2(s) >= SPECK && !geom::overlaps(s, below))
}

/// Heights (mm) of the layers where some part starts with nothing at all
/// under it.
pub fn floating_starts(layers: &[Layer], slices: &[Shapes]) -> Vec<f64> {
    (1..slices.len().min(layers.len()))
        .into_par_iter()
        .filter(|&i| floating(&slices[i], &slices[i - 1]).next().is_some())
        .map(|i| layers[i].print_z)
        .collect()
}

/// Where pillars hold what starts in mid air on a layer: the middle of each
/// part, and more spots where it goes on far from there.
pub fn seeds(slice: &Shapes, below: &Shapes) -> Vec<Point> {
    let mut out = Vec::new();
    for s in floating(slice, below) {
        let mut left = vec![s.clone()];
        for _ in 0..MOST_SEEDS {
            let Some(p) = middle(&left) else {
                break;
            };
            out.push(p);
            left = geom::difference(&left, &[disc(p, SEED_REACH)]);
            left.retain(|s| geom::shape_area_mm2(s) >= SPECK);
        }
    }
    out
}

/// The spots pillars hold, layer by layer.
pub fn pillar_spots(slices: &[Shapes]) -> Vec<Shapes> {
    (0..slices.len())
        .map(|i| {
            if i == 0 {
                return Vec::new();
            }
            let spots: Shapes = seeds(&slices[i], &slices[i - 1])
                .into_iter()
                .map(|p| disc(p, SEED / 2.0))
                .collect();
            geom::union_all(&spots)
        })
        .collect()
}

/// A point well inside the largest of the shapes.
fn middle(shapes: &Shapes) -> Option<Point> {
    let largest = shapes
        .iter()
        .max_by(|a, b| geom::shape_area_mm2(a).total_cmp(&geom::shape_area_mm2(b)))?;
    // Shrunk until nothing is left: what goes last is the middle.
    let mut core = vec![largest.clone()];
    let mut step = to_units(4.0);
    while step >= 25 {
        let less = geom::offset(&core, -step);
        if less.is_empty() {
            step /= 2;
        } else {
            core = less;
        }
    }
    let c = core.first()?.first()?;
    let n = c.len().max(1) as i64;
    let sum = c.iter().fold((0i64, 0i64), |(x, y), p| {
        (x + i64::from(p.x), y + i64::from(p.y))
    });
    let mean = Point::new((sum.0 / n) as i32, (sum.1 / n) as i32);
    if ShapeIndex::new(&core).contains(mean) {
        Some(mean)
    } else {
        c.first().copied()
    }
}

/// A round spot of radius `r` mm.
pub fn disc(at: Point, r: f64) -> Shape {
    const SIDES: usize = 24;
    let c = (0..SIDES)
        .map(|k| {
            let (sin, cos) = (k as f64 / SIDES as f64 * std::f64::consts::TAU).sin_cos();
            Point::new(at.x + to_units(r * cos), at.y + to_units(r * sin))
        })
        .collect();
    vec![c]
}

/// How far (mm) the waves of a layer get from what holds them.
pub fn reach(slice: &Shapes, below: &Shapes, points: impl Iterator<Item = Point>) -> f64 {
    let mut holds = below.clone();
    holds.extend(seeds(slice, below).into_iter().map(|p| disc(p, SEED_START)));
    let edges: Vec<(Point, Point)> = holds
        .iter()
        .flatten()
        .flat_map(|c| (0..c.len()).map(|i| (c[i], c[(i + 1) % c.len()])))
        .collect();
    points
        .map(|p| {
            edges
                .iter()
                .map(|&(a, b)| crate::overhang::segment_dist2(a, b, p))
                .fold(f64::INFINITY, f64::min)
        })
        .filter(|d| d.is_finite())
        .fold(0.0, f64::max)
        .sqrt()
        / geom::SCALE
}
