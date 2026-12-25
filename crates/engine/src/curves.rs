//! Curved sparse infill: gyroid waves and honeycomb zig-zags, cut to the
//! area like straight lines are, plus concentric loops.
//!
//! The pattern is drawn over the whole area first, in its own turned frame
//! around the object's centre, then cut where it crosses the outline. Each
//! inside piece keeps where its ends sit on the outline, so the anchors can
//! join pieces exactly as they join straight lines. The ideas follow Orca's
//! gyroid and honeycomb fills; the code is our own.

use crate::geom::{self, Point, Shape, Shapes};
use crate::infill::{Line, OnOutline};
use crate::overhang::ShapeIndex;

/// Pieces of curves inside the area: `lines[k]` holds the ends and where
/// they sit on the outline, `inner[k]` the points between them.
#[derive(Default)]
pub struct Pieces {
    pub lines: Vec<Line>,
    pub inner: Vec<Vec<Point>>,
}

/// A frame turned by `angle_deg` around `origin`, in mm.
#[derive(Clone, Copy)]
struct Frame {
    origin: Point,
    sin: f64,
    cos: f64,
}

impl Frame {
    fn new(origin: Point, angle_deg: f64) -> Self {
        let (sin, cos) = angle_deg.to_radians().sin_cos();
        Self { origin, sin, cos }
    }

    /// Frame mm to bed units.
    fn to_bed(self, x: f64, y: f64) -> Point {
        let (bx, by) = (x * self.cos - y * self.sin, x * self.sin + y * self.cos);
        Point::new(
            self.origin.x + (bx * geom::SCALE).round() as i32,
            self.origin.y + (by * geom::SCALE).round() as i32,
        )
    }

    /// Bounds of `shapes` seen from the frame, in mm.
    fn bounds(self, shapes: &[Shape]) -> Option<(f64, f64, f64, f64)> {
        let (lo, hi) = geom::bounds(shapes)?;
        let mut b = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
        for (x, y) in [(lo.x, lo.y), (hi.x, lo.y), (lo.x, hi.y), (hi.x, hi.y)] {
            let dx = f64::from(x - self.origin.x) / geom::SCALE;
            let dy = f64::from(y - self.origin.y) / geom::SCALE;
            let (fx, fy) = (
                dx * self.cos + dy * self.sin,
                -dx * self.sin + dy * self.cos,
            );
            b = (b.0.min(fx), b.1.min(fy), b.2.max(fx), b.3.max(fy));
        }
        Some(b)
    }
}

/// Gyroid waves for the layer at `z` mm. `spacing` is the line spacing and
/// `density` the fill fraction; `angle_deg` turns the pattern.
pub fn gyroid(
    shapes: &[Shape],
    origin: Point,
    angle_deg: f64,
    z: f64,
    spacing: f64,
    density: f64,
) -> Vec<Vec<Point>> {
    // The surface sin x·cos y + sin y·cos z + sin z·cos x = 0 at height z,
    // stretched so one radian is `unit` mm. 2.44 makes the weight match the
    // density the way Orca's gyroid does.
    let unit = spacing / (density * 2.44).max(1e-6);
    let frame = Frame::new(origin, angle_deg);
    let Some((x0, y0, x1, y1)) = frame.bounds(shapes) else {
        return Vec::new();
    };
    let zr = z / unit;
    let (sz, cz) = zr.sin_cos();
    // Walk along whichever axis always has a solution: along x when cos z
    // dominates, otherwise along y (the same equation with x and y swapped).
    let along_x = cz.abs() >= sz.abs();
    let (lo, hi, cross_lo, cross_hi) = if along_x {
        (x0 / unit - 1.0, x1 / unit + 1.0, y0 / unit, y1 / unit)
    } else {
        (y0 / unit - 1.0, y1 / unit + 1.0, x0 / unit, x1 / unit)
    };
    let steps = (((hi - lo) / (std::f64::consts::TAU / 32.0)).ceil() as usize).max(2);
    let k0 = (cross_lo / std::f64::consts::TAU).floor() as i64 - 1;
    let k1 = (cross_hi / std::f64::consts::TAU).ceil() as i64 + 1;
    let mut out = Vec::new();
    for k in k0..=k1 {
        for branch in [false, true] {
            let mut line = Vec::with_capacity(steps + 1);
            for i in 0..=steps {
                let t = lo + (hi - lo) * i as f64 / steps as f64;
                // a·sin(u) + b·cos(u) = c, solved for u, the other axis.
                let (a, b, c) = if along_x {
                    (cz, t.sin(), -sz * t.cos())
                } else {
                    (t.cos(), sz, -t.sin() * cz)
                };
                let r = a.hypot(b);
                // Keep ψ continuous along the curve: with a fixed negative
                // `a` the plain atan2 would jump by 2π where b changes sign.
                let psi = if along_x && cz < 0.0 {
                    b.atan2(a).rem_euclid(std::f64::consts::TAU)
                } else {
                    b.atan2(a)
                };
                let s = (c / r).clamp(-1.0, 1.0).asin();
                let u = if branch { std::f64::consts::PI - s } else { s } - psi
                    + std::f64::consts::TAU * k as f64;
                let (x, y) = if along_x { (t, u) } else { (u, t) };
                line.push(frame.to_bed(x * unit, y * unit));
            }
            out.push(line);
        }
    }
    out
}

/// Honeycomb zig-zags: neighbours meet into hexagons, their shared walls
/// printed side by side. The same on every layer, so the walls stack.
pub fn honeycomb(
    shapes: &[Shape],
    origin: Point,
    angle_deg: f64,
    spacing: f64,
    density: f64,
) -> Vec<Vec<Point>> {
    // Hexagons 2·spacing/density wide across their flats, as in Orca. Each
    // zig-zag runs 4 sides per 3 of height, one per half width, so this
    // lays 4/3 of the nominal density (Orca's honeycomb does the same).
    let side = 2.0 / 3f64.sqrt() * spacing / density.max(1e-6);
    let half = side * 3f64.sqrt() / 2.0;
    let frame = Frame::new(origin, angle_deg);
    let Some((x0, y0, x1, y1)) = frame.bounds(shapes) else {
        return Vec::new();
    };
    let j0 = (y0 / (1.5 * side)).floor() as i64 - 1;
    let j1 = (y1 / (1.5 * side)).ceil() as i64 + 1;
    let m0 = (x0 / half).floor() as i64 - 2;
    let m1 = (x1 / half).ceil() as i64 + 2;
    let mut out = Vec::new();
    for m in m0..=m1 {
        let dir = if m.rem_euclid(2) == 0 { 1.0 } else { -1.0 };
        // Even zig-zags lean right, odd ones left; pairs share a wall.
        let base = 2.0 * half * (m as f64 / 2.0).ceil() - dir * spacing / 2.0;
        let mut line = Vec::new();
        for j in j0..=j1 {
            let x = base
                + if j.rem_euclid(2) == 1 {
                    dir * half
                } else {
                    0.0
                };
            let yc = j as f64 * 1.5 * side;
            line.push(frame.to_bed(x, yc - side / 2.0));
            line.push(frame.to_bed(x, yc + side / 2.0));
        }
        out.push(line);
    }
    out
}

/// Straight lines that turn 90° every few millimetres of height, through
/// waves that lean from one direction into the other, so nothing starts in
/// the air. `pitch` is the distance between lines, mm.
pub fn cross_hatch(
    shapes: &[Shape],
    origin: Point,
    angle_deg: f64,
    z: f64,
    pitch: f64,
) -> Vec<Vec<Point>> {
    use std::f64::consts::PI;
    /// Heights of the straight and the leaning part, in pitches.
    const STRAIGHT: f64 = 0.5;
    const LEAN: f64 = 1.0;
    let frame = Frame::new(origin, angle_deg);
    let Some((x0, y0, x1, y1)) = frame.bounds(shapes) else {
        return Vec::new();
    };
    let step = z / (pitch * (STRAIGHT + LEAN));
    let turn = ((step.fract() * (STRAIGHT + LEAN) - STRAIGHT) / LEAN).max(0.0);
    let mut across = (step.floor() as i64).rem_euclid(2) == 1;
    // The curves cos(πy/p) + r·cos(πx/p) = 0: lines along x at r = 0,
    // diagonal ones at r = 1. Past the middle they are the same seen from y.
    let t = if turn > 0.5 {
        across = !across;
        1.0 - turn
    } else {
        turn
    };
    // The crests move the same way on every layer, at 45° at most.
    let lean = (t * PI).sin();
    let (lo, hi, side_lo, side_hi) = if across {
        (y0, y1, x0, x1)
    } else {
        (x0, x1, y0, y1)
    };
    let (k0, k1) = (
        (side_lo / pitch).floor() as i64 - 1,
        (side_hi / pitch).ceil() as i64 + 1,
    );
    let (m0, m1) = if lean > 0.0 {
        (
            (lo / pitch * 12.0).floor() as i64 - 1,
            (hi / pitch * 12.0).ceil() as i64 + 1,
        )
    } else {
        (0, 1)
    };
    (k0..=k1)
        .map(|k| {
            (m0..=m1)
                .map(|m| {
                    let (along, wave) = if lean > 0.0 {
                        let u = m as f64 * PI / 12.0;
                        (m as f64 / 12.0 * pitch, (-lean * u.cos()).acos() / PI)
                    } else {
                        (if m == 0 { lo - 1.0 } else { hi + 1.0 }, 0.5)
                    };
                    // cos has a line on each side of every full turn.
                    let side = if k.rem_euclid(2) == 0 {
                        k as f64 + wave
                    } else {
                        (k + 1) as f64 - wave
                    } * pitch;
                    if across {
                        frame.to_bed(side, along)
                    } else {
                        frame.to_bed(along, side)
                    }
                })
                .collect()
        })
        .collect()
}

/// Honeycomb whose cells close at the top and bottom: a stack of truncated
/// octahedra. Every layer draws the slanted walls of all cells, and the
/// upright ones of one direction, twice; the next layer those of the other.
pub fn honeycomb_3d(
    shapes: &[Shape],
    origin: Point,
    angle_deg: f64,
    (z, index): (f64, usize),
    spacing: f64,
    density: f64,
) -> Vec<Vec<Point>> {
    // Half a cell. Its walls are 1.31 long per square of this side, over
    // all heights.
    let unit = 1.31 * spacing / density.max(1e-6);
    let frame = Frame::new(origin, angle_deg);
    let Some((x0, y0, x1, y1)) = frame.bounds(shapes) else {
        return Vec::new();
    };
    // Height in the cell, folded: past its middle the neighbours, half a
    // cell away in both directions, look the same.
    let h = (z / unit).rem_euclid(2.0);
    let h = if h > 1.0 { 2.0 - h } else { h };
    let (h, moved) = if h > 0.5 { (1.0 - h, 1.0) } else { (h, 0.0) };
    let across = index % 2 == 1;
    let (lo, hi, side_lo, side_hi) = if across {
        (x0, x1, y0, y1)
    } else {
        (y0, y1, x0, x1)
    };
    let flat = 0.5 - h;
    let reach = 0.5 + h;
    let gap = spacing / 2.0;
    let m0 = (lo / unit / 2.0).floor() as i64 - 1;
    let m1 = (hi / unit / 2.0).ceil() as i64 + 1;
    let k0 = (side_lo / unit / 2.0).floor() as i64 - 1;
    let k1 = (side_hi / unit / 2.0).ceil() as i64 + 1;
    let mut out = Vec::new();
    for k in k0..=k1 {
        for way in [-1.0, 1.0] {
            let base = (2.0 * k as f64 + 1.0 + moved) * unit + way * gap;
            let mut line = Vec::new();
            for m in m0..=m1 {
                let mid = (2.0 * m as f64 + moved) * unit;
                for (along, out) in [
                    (-flat, 0.0),
                    (flat, 0.0),
                    (flat + reach, reach),
                    (2.0 - flat - reach, reach),
                ] {
                    let along = mid + along * unit;
                    let side = base + way * (out * unit - gap * (out / reach)).max(0.0);
                    line.push(if across {
                        frame.to_bed(along, side)
                    } else {
                        frame.to_bed(side, along)
                    });
                }
            }
            line.dedup();
            out.push(line);
        }
    }
    out
}

/// Loops `pitch` µm apart going in from the outline of `shapes`.
pub fn concentric(shapes: &[Shape], pitch: i32, tolerance: i32) -> Vec<Vec<Point>> {
    let mut out = Vec::new();
    let mut current: Shapes = shapes.to_vec();
    while !current.is_empty() && pitch > 0 {
        for contour in current.iter().flatten() {
            if contour.len() >= 3 {
                let mut l = contour.clone();
                l.push(contour[0]);
                out.push(l);
            }
        }
        current = geom::clean(geom::offset(&current, -pitch), tolerance);
    }
    out
}

/// One outline edge, with where it starts along its contour.
struct Edge {
    a: Point,
    b: Point,
    contour: u32,
    start: f64,
}

/// Outline edges bucketed in square cells, for fast crossing tests.
struct EdgeGrid {
    edges: Vec<Edge>,
    cells: Vec<Vec<u32>>,
    lo: Point,
    cell: i32,
    nx: i32,
    ny: i32,
}

impl EdgeGrid {
    fn new(shapes: &[Shape]) -> Option<Self> {
        let (lo, hi) = geom::bounds(shapes)?;
        let cell = 2_000;
        let nx = (hi.x - lo.x) / cell + 1;
        let ny = (hi.y - lo.y) / cell + 1;
        let mut grid = Self {
            edges: Vec::new(),
            cells: vec![Vec::new(); (nx * ny) as usize],
            lo,
            cell,
            nx,
            ny,
        };
        for (ci, contour) in shapes.iter().flatten().enumerate() {
            let n = contour.len();
            let mut along = 0.0;
            for i in 0..n {
                let (a, b) = (contour[i], contour[(i + 1) % n]);
                let id = grid.edges.len() as u32;
                grid.edges.push(Edge {
                    a,
                    b,
                    contour: ci as u32,
                    start: along,
                });
                along += (geom::dist2(a, b) as f64).sqrt();
                let (cx0, cy0, cx1, cy1) = grid.cell_range(a, b);
                for cy in cy0..=cy1 {
                    for cx in cx0..=cx1 {
                        grid.cells[(cy * nx + cx) as usize].push(id);
                    }
                }
            }
        }
        Some(grid)
    }

    fn cell_range(&self, a: Point, b: Point) -> (i32, i32, i32, i32) {
        let c = |v: i32, lo: i32, n: i32| ((v - lo).div_euclid(self.cell)).clamp(0, n - 1);
        (
            c(a.x.min(b.x), self.lo.x, self.nx),
            c(a.y.min(b.y), self.lo.y, self.ny),
            c(a.x.max(b.x), self.lo.x, self.nx),
            c(a.y.max(b.y), self.lo.y, self.ny),
        )
    }

    /// Where segment p→q crosses the outline: (t along the segment, point,
    /// spot on the outline), sorted by t. When it runs along an edge, which
    /// is no crossing, gives the spot where it starts.
    fn crossings(
        &self,
        p: Point,
        q: Point,
        seen: &mut Vec<u32>,
        out: &mut Vec<(f64, Point, OnOutline)>,
    ) -> Option<OnOutline> {
        out.clear();
        seen.clear();
        let mut along = None;
        let (cx0, cy0, cx1, cy1) = self.cell_range(p, q);
        let (px, py) = (f64::from(p.x), f64::from(p.y));
        let (dx, dy) = (f64::from(q.x - p.x), f64::from(q.y - p.y));
        for cy in cy0..=cy1 {
            for cx in cx0..=cx1 {
                for &id in &self.cells[(cy * self.nx + cx) as usize] {
                    if seen.contains(&id) {
                        continue;
                    }
                    seen.push(id);
                    let e = &self.edges[id as usize];
                    let (ex, ey) = (f64::from(e.b.x - e.a.x), f64::from(e.b.y - e.a.y));
                    let denom = dx * ey - dy * ex;
                    let (wx, wy) = (f64::from(e.a.x) - px, f64::from(e.a.y) - py);
                    if denom == 0.0 {
                        if wx * dy == wy * dx {
                            let len = ex.hypot(ey);
                            along = Some(OnOutline {
                                contour: e.contour,
                                s: e.start + wx.hypot(wy).min(len),
                            });
                        }
                        continue;
                    }
                    let t = (wx * ey - wy * ex) / denom;
                    let u = (wx * dy - wy * dx) / denom;
                    // Half-open on both, so a shared corner counts once.
                    if (0.0..1.0).contains(&t) && (0.0..1.0).contains(&u) {
                        let at =
                            Point::new((px + t * dx).round() as i32, (py + t * dy).round() as i32);
                        let len = ex.hypot(ey);
                        out.push((
                            t,
                            at,
                            OnOutline {
                                contour: e.contour,
                                s: e.start + u * len,
                            },
                        ));
                    }
                }
            }
        }
        out.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
        along
    }
}

/// Cuts `curves` to the inside of `shapes`. Pieces shorter than `min_len`
/// µm are dropped, and those that stop inside the area too, unless `free`.
pub fn clip(curves: &[Vec<Point>], shapes: &[Shape], min_len: f64, set: u8, free: bool) -> Pieces {
    let mut pieces = Pieces::default();
    let Some(grid) = EdgeGrid::new(shapes) else {
        return pieces;
    };
    let index = ShapeIndex::new(&shapes.to_vec());
    let (mut seen, mut hits) = (Vec::new(), Vec::new());
    let mut last_spot = None;
    for (row, curve) in curves.iter().enumerate() {
        let Some(&first) = curve.first() else {
            continue;
        };
        let mut inside = index.contains(first);
        // Current piece: where it entered (if on the outline) and its points.
        let stop = free.then_some(OnOutline::FREE);
        let mut entered: Option<OnOutline> = if inside { stop } else { None };
        let mut points: Vec<Point> = if inside { vec![first] } else { Vec::new() };
        let mut length = 0.0;
        // Counting crossings goes wrong where a curve touches a corner or
        // runs along the border: around those, the middle of each stretch
        // says which side it is on.
        let mut unsure = false;
        for w in curve.windows(2) {
            let (p, q) = (w[0], w[1]);
            let along = grid.crossings(p, q, &mut seen, &mut hits);
            if let Some(spot) = along
                .or(hits.first().map(|h| h.2))
                .or(last_spot)
                .filter(|_| unsure || along.is_some())
            {
                hits.insert(0, (0.0, p, spot));
            }
            unsure = along.is_some() || !hits.is_empty();
            for k in 0..hits.len() {
                let (_, at, spot) = hits[k];
                last_spot = Some(spot);
                let next = hits.get(k + 1).map_or(q, |h| h.1);
                let starts = k == 0 && at == p;
                let now = if geom::dist2(at, next) > 16 {
                    index.contains(Point::new(
                        i32::midpoint(at.x, next.x),
                        i32::midpoint(at.y, next.y),
                    ))
                } else {
                    inside != !starts
                };
                if now == inside {
                    continue;
                }
                if let Some(&last) = points.last() {
                    length += (geom::dist2(last, at) as f64).sqrt();
                }
                points.push(at);
                if inside {
                    if let (Some(a), true) = (entered, length >= min_len) {
                        let mid = points[1..points.len() - 1].to_vec();
                        pieces.lines.push(Line {
                            a: points[0],
                            b: at,
                            row: row as i64,
                            set,
                            at_a: a,
                            at_b: spot,
                        });
                        pieces.inner.push(mid);
                    }
                    points.clear();
                    entered = None;
                } else {
                    points.clear();
                    points.push(at);
                    entered = Some(spot);
                    length = 0.0;
                }
                inside = now;
            }
            if inside {
                if let Some(&last) = points.last() {
                    length += (geom::dist2(last, q) as f64).sqrt();
                }
                points.push(q);
            }
        }
        if let (true, Some(a), Some(b), true) = (inside, entered, stop, length >= min_len)
            && points.len() > 1
        {
            pieces.lines.push(Line {
                a: points[0],
                b: points[points.len() - 1],
                row: row as i64,
                set,
                at_a: a,
                at_b: b,
            });
            pieces.inner.push(points[1..points.len() - 1].to_vec());
        }
    }
    pieces
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::{point_mm, rect};

    fn length(p: &[Point]) -> f64 {
        p.windows(2)
            .map(|w| (geom::dist2(w[0], w[1]) as f64).sqrt())
            .sum::<f64>()
            / geom::SCALE
    }

    fn filled_length(curves: &[Vec<Point>], area: &[Shape]) -> f64 {
        let cut = clip(curves, area, 0.0, 0, false);
        cut.lines
            .iter()
            .zip(&cut.inner)
            .map(|(l, mid)| {
                let mut p = vec![l.a];
                p.extend(mid.iter().copied());
                p.push(l.b);
                length(&p)
            })
            .sum()
    }

    #[test]
    fn a_line_along_the_border_does_not_leak_out() {
        let area = vec![rect(0.0, 0.0, 10.0, 10.0), rect(20.0, 0.0, 30.0, 10.0)];
        // Along the bottom, up past the corner and away, then back over both.
        let line: Vec<Point> = [
            (-5.0, 0.0),
            (10.0, 0.0),
            (15.0, 0.0),
            (15.0, 20.0),
            (0.0, 20.0),
            (0.0, 10.0),
            (10.0, 10.0),
            (20.0, 20.0),
            (30.0, 10.0),
            (30.0, -5.0),
        ]
        .map(|(x, y)| point_mm(x, y))
        .to_vec();
        for free in [false, true] {
            let cut = clip(std::slice::from_ref(&line), &area, 0.0, 0, free);
            for (l, mid) in cut.lines.iter().zip(&cut.inner) {
                for p in [l.a, l.b].iter().chain(mid) {
                    assert!((0..=10_000).contains(&p.y), "{p:?}");
                    assert!(!(10_001..20_000).contains(&p.x), "{p:?}");
                }
            }
        }
    }

    #[test]
    fn clips_a_line_to_a_square() {
        let sq = vec![rect(0.0, 0.0, 10.0, 10.0)];
        let line = vec![point_mm(-5.0, 5.0), point_mm(15.0, 5.0)];
        let cut = clip(&[line], &sq, 0.0, 0, false);
        assert_eq!(cut.lines.len(), 1);
        assert!((length(&[cut.lines[0].a, cut.lines[0].b]) - 10.0).abs() < 0.01);
    }

    #[test]
    fn a_hole_splits_the_curve() {
        let mut area = rect(0.0, 0.0, 30.0, 10.0);
        let mut hole = rect(10.0, -1.0, 20.0, 11.0).remove(0);
        hole.reverse();
        area.push(hole);
        let line = vec![point_mm(-5.0, 5.0), point_mm(5.0, 5.0), point_mm(35.0, 5.0)];
        let cut = clip(&[line], &[area], 0.0, 0, false);
        assert_eq!(cut.lines.len(), 2);
        assert_eq!(cut.inner[0].len(), 1);
    }

    #[test]
    fn patterns_lay_down_their_density() {
        // Length per area should be density / spacing.
        let sq = vec![rect(0.0, 0.0, 40.0, 40.0)];
        let (spacing, density) = (0.4, 0.15);
        let want = 1600.0 * density / spacing;
        let hc = filled_length(
            &honeycomb(&sq, point_mm(20.0, 20.0), 0.0, spacing, density),
            &sq,
        );
        assert!(
            (hc / want - 4.0 / 3.0).abs() < 0.1,
            "honeycomb {hc} vs {want}"
        );
        let gy = filled_length(
            &gyroid(&sq, point_mm(20.0, 20.0), 0.0, 3.0, spacing, density),
            &sq,
        );
        // The 2.44 fit trades some length for the gyroid's weight.
        assert!(gy > 0.6 * want && gy < 1.4 * want, "gyroid {gy} vs {want}");
    }

    #[test]
    fn stacked_patterns_lay_down_their_density_and_stand_on_the_layer_below() {
        let sq = vec![rect(0.0, 0.0, 40.0, 40.0)];
        let o = point_mm(20.0, 20.0);
        let (spacing, density, h) = (0.4, 0.15, 0.2);
        let want = 1600.0 * density / spacing;
        let hatch = |i: usize| cross_hatch(&sq, o, 0.0, i as f64 * h, spacing / density);
        let comb = |i: usize| honeycomb_3d(&sq, o, 0.0, (i as f64 * h, i), spacing, density);
        let mean = |f: &dyn Fn(usize) -> Vec<Vec<Point>>| {
            (0..100).map(|i| filled_length(&f(i), &sq)).sum::<f64>() / 100.0 / want
        };
        let (a, b) = (mean(&hatch), mean(&comb));
        assert!((0.95..1.2).contains(&a), "cross hatch {a}");
        assert!((0.9..1.1).contains(&b), "3D honeycomb {b}");

        // How much of each layer has something within a line of it below.
        let held = |up: &[Vec<Point>], below: &[&[Vec<Point>]]| {
            let (mut on, mut all) = (0, 0);
            for w in up.iter().flat_map(|l| l.windows(2)) {
                let n = (geom::dist2(w[0], w[1]) as f64).sqrt() / 300.0;
                for s in 0..=n as i32 {
                    let t = f64::from(s) / n.max(1.0);
                    let p = (
                        f64::from(w[0].x) + f64::from(w[1].x - w[0].x) * t,
                        f64::from(w[0].y) + f64::from(w[1].y - w[0].y) * t,
                    );
                    if !(5_000.0..35_000.0).contains(&p.0) || !(5_000.0..35_000.0).contains(&p.1) {
                        continue;
                    }
                    all += 1;
                    let near = below
                        .iter()
                        .copied()
                        .flatten()
                        .flat_map(|l| l.windows(2))
                        .any(|e| {
                            let (ax, ay) = (f64::from(e[0].x), f64::from(e[0].y));
                            let (dx, dy) = (f64::from(e[1].x) - ax, f64::from(e[1].y) - ay);
                            let u = (((p.0 - ax) * dx + (p.1 - ay) * dy)
                                / (dx * dx + dy * dy).max(1.0))
                            .clamp(0.0, 1.0);
                            (ax + dx * u - p.0).hypot(ay + dy * u - p.1) < spacing * geom::SCALE
                        });
                    on += i32::from(near);
                }
            }
            f64::from(on) / f64::from(all)
        };
        for i in 2..40 {
            let k = held(&hatch(i), &[&hatch(i - 1)]);
            assert!(k > 0.8, "cross hatch layer {i}: {k}");
            // The upright walls of a direction come every other layer.
            let k = held(&comb(i), &[&comb(i - 1), &comb(i - 2)]);
            assert!(k > 0.8, "3D honeycomb layer {i}: {k}");
        }
    }

    #[test]
    fn concentric_loops_step_inward() {
        let sq = vec![rect(0.0, 0.0, 10.0, 10.0)];
        let loops = concentric(&sq, 1_000, 10);
        assert_eq!(loops.len(), 5);
    }
}
