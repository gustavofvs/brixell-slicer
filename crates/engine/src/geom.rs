//! 2D geometry on an integer grid of micrometres.
//!
//! Integers keep the boolean operations exact and the results the same on
//! every computer. One unit is 1 µm, so a 260 mm bed is 260 000 units, far
//! inside the safe range of `i32`.

use crate::overhang::segment_dist2;
use i_overlay::core::fill_rule::FillRule;
use i_overlay::core::overlay::Overlay;
use i_overlay::core::overlay_rule::OverlayRule;
use i_overlay::i_float::int::point::IntPoint;
use std::borrow::Cow;
use std::cell::RefCell;

pub type Point = IntPoint<i32>;
/// Closed loop of points. Outer borders run counter-clockwise, holes clockwise.
pub type Contour = Vec<Point>;
/// One outer border followed by its holes.
pub type Shape = Vec<Contour>;
pub type Shapes = Vec<Shape>;

/// Units per millimetre.
pub const SCALE: f64 = 1000.0;

pub fn to_units(mm: f64) -> i32 {
    (mm * SCALE).round() as i32
}

pub fn to_mm(units: i32) -> f64 {
    f64::from(units) / SCALE
}

pub fn point_mm(x: f64, y: f64) -> Point {
    Point::new(to_units(x), to_units(y))
}

/// Twice the signed area of a loop; positive when counter-clockwise.
pub fn signed_area2(c: &[Point]) -> i64 {
    let n = c.len();
    let mut sum = 0i64;
    for i in 0..n {
        let a = c[i];
        let b = c[(i + 1) % n];
        sum += i64::from(a.x) * i64::from(b.y) - i64::from(b.x) * i64::from(a.y);
    }
    sum
}

/// Area in mm² of shapes (holes subtract).
pub fn area_mm2(shapes: &[Shape]) -> f64 {
    let units: i64 = shapes.iter().flatten().map(|c| signed_area2(c)).sum();
    units as f64 / 2.0 / (SCALE * SCALE)
}

pub fn shape_area_mm2(shape: &Shape) -> f64 {
    area_mm2(std::slice::from_ref(shape))
}

/// Moves every border by `delta` µm: negative shrinks, positive grows.
/// Sharp corners stay sharp (mitred), like printed walls.
///
/// Neighbouring moved edges meet in one point wherever that is exact, so a
/// detailed outline stays a clean loop. Leaving each edge its own ends (and
/// letting the boolean pass trim them) makes the edges of a dense outline
/// cross each other by the hundreds, which is what used to cost the time.
pub fn offset(shapes: &[Shape], delta: i32) -> Shapes {
    moved(shapes, delta, false)
}

/// Like [`offset`], but outer corners come out round: nothing ends up farther
/// than `delta` from the shape. For wide margins around a part, where a sharp
/// corner would grow a spike many times as long.
pub fn offset_round(shapes: &[Shape], delta: i32) -> Shapes {
    moved(shapes, delta, true)
}

fn moved<S: std::borrow::Borrow<Shape>>(shapes: &[S], delta: i32, round: bool) -> Shapes {
    if shapes.is_empty() {
        return Vec::new();
    }
    if delta == 0 {
        return shapes.iter().map(|s| s.borrow().clone()).collect();
    }
    let moved: Shape = shapes
        .iter()
        .flat_map(|s| s.borrow())
        .map(|c| moved_loop(c, f64::from(delta), round))
        .filter(|c| c.len() >= 3)
        .collect();
    if moved.is_empty() {
        return Vec::new();
    }
    // Loops that turned inside out wind the other way: only `Positive` counts.
    solve(&[moved], &[], OverlayRule::Subject, FillRule::Positive)
}

/// The border `c` with every edge moved `delta` µm to its right, before the
/// parts that crossed each other are cut away.
fn moved_loop(c: &[Point], delta: f64, round: bool) -> Contour {
    // Corners sharper than ~20° are clipped instead of growing a long spike.
    const SHARPEST: f64 = 0.35;
    // Turn between two points of a round corner.
    const TURN: f64 = 0.2;
    let mut pts: Contour = Vec::with_capacity(c.len());
    for &p in c {
        if pts.last() != Some(&p) {
            pts.push(p);
        }
    }
    while pts.len() > 1 && pts.first() == pts.last() {
        pts.pop();
    }
    let n = pts.len();
    if n < 3 {
        return Vec::new();
    }
    // Direction and length of the edge that leaves each point.
    let edges: Vec<(f64, f64, f64)> = (0..n)
        .map(|i| {
            let (a, b) = (pts[i], pts[if i + 1 == n { 0 } else { i + 1 }]);
            let (dx, dy) = (
                f64::from(b.x) - f64::from(a.x),
                f64::from(b.y) - f64::from(a.y),
            );
            let len = (dx * dx + dy * dy).sqrt();
            (dx / len, dy / len, len)
        })
        .collect();
    let at = |p: Point, x: f64, y: f64| {
        Point::new(
            (f64::from(p.x) + x).round() as i32,
            (f64::from(p.y) + y).round() as i32,
        )
    };
    let clip = (SHARPEST / 2.0).tan().recip();
    let mut out: Contour = Vec::with_capacity(n + n / 4);
    for (i, &p) in pts.iter().enumerate() {
        let (ux, uy, ulen) = edges[if i == 0 { n - 1 } else { i - 1 }];
        let (vx, vy, vlen) = edges[i];
        let (cross, dot) = (ux * vy - uy * vx, ux * vx + uy * vy);
        // How far along the edges, in units of `delta`, the moved ones meet.
        let reach = if dot > -0.999_999 {
            cross.abs() / (1.0 + dot)
        } else {
            f64::INFINITY
        };
        let opens = (cross > 0.0) == (delta > 0.0) || cross == 0.0;
        let meet = |k: f64| at(p, (uy + vy) * k, -(ux + vx) * k);
        if opens && round && dot < TURN.cos() {
            let (from, turn) = ((-ux).atan2(uy), cross.atan2(dot));
            let steps = (turn.abs() / TURN).ceil().max(1.0) as usize;
            for k in 0..=steps {
                let a = from + turn * k as f64 / steps as f64;
                out.push(at(p, a.cos() * delta, a.sin() * delta));
            }
        } else if opens {
            if reach <= clip {
                out.push(meet(delta / (1.0 + dot)));
            } else {
                let e = delta.abs() * clip;
                out.push(at(p, uy * delta + ux * e, -ux * delta + uy * e));
                out.push(at(p, vy * delta - vx * e, -vx * delta - vy * e));
            }
        } else if reach * delta.abs() <= 0.5 * ulen.min(vlen) {
            out.push(meet(delta / (1.0 + dot)));
        } else {
            // The moved edges end before they meet: through the corner, the
            // boolean pass knows which side to cut away.
            out.push(at(p, uy * delta, -ux * delta));
            out.push(p);
            out.push(at(p, vy * delta, -vx * delta));
        }
    }
    out
}

/// Drops points closer than `tolerance` µm to the line through their
/// neighbours. Offsets leave such near-duplicates, and each would become a
/// tiny G-code move.
pub fn clean(shapes: Shapes, tolerance: i32) -> Shapes {
    shapes
        .into_iter()
        .filter_map(|shape| {
            let mut out: Shape = Vec::with_capacity(shape.len());
            for (k, c) in shape.iter().enumerate() {
                let c = simplify_loop(c, tolerance);
                if c.len() >= 3 {
                    out.push(c);
                } else if k == 0 {
                    return None;
                }
            }
            Some(out)
        })
        .collect()
}

/// How far (µm) the border of an area to fill may move when it is cleaned:
/// half of what the printer resolves, and far less than the fill overlaps
/// the walls.
const AREA_TOLERANCE: i32 = 6;

/// Cleans the border of an area to fill. Offsets and booleans pile up points
/// a few µm apart on detailed models, and the cost of the next offset grows
/// with the number of points *times* how many fit in its distance. Wall
/// outlines never go through here: they keep the profile's resolution.
pub fn tidy(area: Shapes) -> Shapes {
    clean(area, AREA_TOLERANCE)
}

/// Convex hull of `points`, counter-clockwise (monotone chain).
pub fn convex_hull(points: impl IntoIterator<Item = Point>) -> Contour {
    let mut pts: Vec<Point> = points.into_iter().collect();
    pts.sort_unstable_by_key(|p| (p.x, p.y));
    pts.dedup();
    if pts.len() < 3 {
        return pts;
    }
    let cross = |o: Point, a: Point, b: Point| {
        i64::from(a.x - o.x) * i64::from(b.y - o.y) - i64::from(a.y - o.y) * i64::from(b.x - o.x)
    };
    let mut hull: Contour = Vec::with_capacity(pts.len() + 1);
    for pass in 0..2 {
        let start = hull.len();
        let iter: Box<dyn Iterator<Item = &Point>> = if pass == 0 {
            Box::new(pts.iter())
        } else {
            Box::new(pts.iter().rev())
        };
        for &p in iter {
            while hull.len() >= start + 2
                && cross(hull[hull.len() - 2], hull[hull.len() - 1], p) <= 0
            {
                hull.pop();
            }
            hull.push(p);
        }
        hull.pop();
    }
    hull
}

/// Shrinks then grows back: removes every part thinner than `2 × width`.
/// A blunt tip can come back as a longer, sharp one: what then sticks out of
/// the original is cut away.
pub fn open(shapes: &[Shape], width: i32) -> Shapes {
    let (back, sharp) = reopened(shapes, width);
    if sharp {
        return intersect(&back, shapes);
    }
    back
}

/// What [`open`] keeps, and the thin parts it takes away.
pub fn open_split(shapes: &[Shape], width: i32) -> (Shapes, Shapes) {
    let (back, sharp) = reopened(shapes, width);
    if sharp {
        return split(shapes, &back);
    }
    let thin = difference(shapes, &back);
    (back, thin)
}

/// `shapes` shrunk and grown back, and whether a tip of it may stick out.
fn reopened(shapes: &[Shape], width: i32) -> (Shapes, bool) {
    // What outlives the shrinking holds a circle this wide. Most pieces of a
    // detailed layer are slivers that do not, and need no closer look.
    let least = 3.0 * f64::from(width - 1).max(0.0).powi(2) / (SCALE * SCALE);
    let wide: Vec<&Shape> = shapes
        .iter()
        .filter(|s| shape_area_mm2(s) >= least)
        .collect();
    let core = tidy(moved(&wide, -width, false));
    let back = tidy(offset(&core, width));
    let sharp = core.iter().flatten().any(|c| has_tip(c));
    (back, sharp)
}

/// Whether `shape` covers any part of `area`.
///
/// Most shapes that do have a corner well inside it, which takes one pass
/// over the borders to see; only the rest are cut to know.
pub fn overlaps(shape: &Shape, area: &[Shape]) -> bool {
    const TRIES: usize = 8;
    let one = std::slice::from_ref(shape);
    if boxes_disjoint(one, area) {
        return false;
    }
    shape.iter().any(|c| {
        c.iter()
            .step_by(c.len() / TRIES + 1)
            .any(|&p| well_inside(p, area))
    }) || !intersect(one, area).is_empty()
}

/// Whether `p` is in `area` and at least 50 µm from its borders.
fn well_inside(p: Point, area: &[Shape]) -> bool {
    const MARGIN: i32 = 50;
    let mut inside = false;
    for c in area.iter().flatten() {
        for (&a, &b) in c.iter().zip(c.iter().cycle().skip(1)) {
            let near = |a: i32, b: i32, p: i32| a.min(b) - MARGIN <= p && p <= a.max(b) + MARGIN;
            if !near(a.y, b.y, p.y) {
                continue;
            }
            let reach = f64::from(MARGIN);
            if near(a.x, b.x, p.x) && segment_dist2(a, b, p) < reach * reach {
                return false;
            }
            if (a.y > p.y) != (b.y > p.y) {
                let t = f64::from(p.y - a.y) / f64::from(b.y - a.y);
                if f64::from(p.x) < f64::from(a.x) + t * f64::from(b.x - a.x) {
                    inside = !inside;
                }
            }
        }
    }
    inside
}

/// Whether [`open`] with the same `width` leaves something, without drawing it.
pub fn survives_open(shape: &Shape, width: i32) -> bool {
    // What a border can reach within `width` covers no more than its length
    // times that, plus a disc for its corners: a shape with more area than
    // all its borders reach has a middle, and most need no closer look.
    let w = f64::from(width);
    let reached: f64 = shape
        .iter()
        .map(|c| w * loop_length(c) + std::f64::consts::PI * w * w)
        .sum();
    shape_area_mm2(shape) * 1e6 > reached * 1.05
        || !tidy(offset(std::slice::from_ref(shape), -width)).is_empty()
}

/// Length of a closed border, µm.
fn loop_length(c: &[Point]) -> f64 {
    let next = c.iter().cycle().skip(1);
    c.iter()
        .zip(next)
        .map(|(a, b)| (f64::from(b.x) - f64::from(a.x)).hypot(f64::from(b.y) - f64::from(a.y)))
        .sum()
}

/// Whether a border has a corner that points outwards, sharper than square.
fn has_tip(c: &[Point]) -> bool {
    let n = c.len();
    (0..n).any(|i| {
        let (a, b, d) = (c[(i + n - 1) % n], c[i], c[(i + 1) % n]);
        let (ux, uy) = (i64::from(b.x - a.x), i64::from(b.y - a.y));
        let (vx, vy) = (i64::from(d.x - b.x), i64::from(d.y - b.y));
        ux * vy > uy * vx && ux * vx + uy * vy < 0
    })
}

fn overlay(a: &[Shape], b: &[Shape], rule: OverlayRule) -> Shapes {
    solve(a, b, rule, FillRule::NonZero)
}

fn solve(a: &[Shape], b: &[Shape], rule: OverlayRule, fill: FillRule) -> Shapes {
    with_solver(|solver| {
        solver.reinit_with_subj_and_clip(a, b);
        solver.overlay(rule, fill)
    })
}

/// Lends this thread's solver, which keeps its working memory: a slice makes
/// tens of thousands of boolean operations.
fn with_solver<T>(run: impl FnOnce(&mut Overlay<i32>) -> T) -> T {
    thread_local! {
        static SOLVER: RefCell<Overlay<i32>> = RefCell::new(Overlay::new(0));
    }
    SOLVER.with_borrow_mut(run)
}

/// `a` cut in two by `b`: what is inside it and what is outside, for little
/// more than the cost of one of them.
pub fn split(a: &[Shape], b: &[Shape]) -> (Shapes, Shapes) {
    if a.is_empty() {
        return (Vec::new(), Vec::new());
    }
    let b = if boxes_disjoint(a, b) {
        Cow::Borrowed(&[][..])
    } else {
        near(b, a)
    };
    if b.is_empty() {
        return (Vec::new(), a.to_vec());
    }
    with_solver(|solver| {
        solver.reinit_with_subj_and_clip(a, &*b);
        let mut buffer = solver.boolean_buffer.take().unwrap_or_default();
        let parts = solver.build_graph_view(FillRule::NonZero).map(|graph| {
            (
                graph.extract_shapes(OverlayRule::Intersect, &mut buffer),
                graph.extract_shapes(OverlayRule::Difference, &mut buffer),
            )
        });
        solver.boolean_buffer = Some(buffer);
        parts.unwrap_or_default()
    })
}

pub fn union(a: &[Shape], b: &[Shape]) -> Shapes {
    if a.is_empty() {
        return union_all(b);
    }
    if b.is_empty() {
        return union_all(a);
    }
    if boxes_disjoint(a, b) {
        let mut out = Vec::with_capacity(a.len() + b.len());
        out.extend_from_slice(a);
        out.extend_from_slice(b);
        return out;
    }
    overlay(a, b, OverlayRule::Union)
}

/// Merges overlapping shapes and fixes the winding.
pub fn union_all(a: &[Shape]) -> Shapes {
    if a.is_empty() {
        return Vec::new();
    }
    solve(a, &[], OverlayRule::Subject, FillRule::NonZero)
}

/// Returns true when two precomputed axis-aligned bounding boxes cannot overlap.
pub fn boxes_disjoint_bounds(a: (Point, Point), b: (Point, Point)) -> bool {
    a.1.x < b.0.x || b.1.x < a.0.x || a.1.y < b.0.y || b.1.y < a.0.y
}

/// Returns true when the axis-aligned bounding boxes of `a` and `b` cannot overlap.
pub fn boxes_disjoint(a: &[Shape], b: &[Shape]) -> bool {
    let (Some(ab), Some(bb)) = (bounds(a), bounds(b)) else {
        return true;
    };
    boxes_disjoint_bounds(ab, bb)
}

/// Bounding box (min, max) of a single shape.
pub fn shape_bounds(shape: &Shape) -> Option<(Point, Point)> {
    bounds(std::slice::from_ref(shape))
}

/// Returns clones of only the shapes in `candidates` whose bounding boxes overlap `target`.
pub fn filter_overlapping(candidates: &[Shape], target: (Point, Point)) -> Shapes {
    candidates
        .iter()
        .filter(|s| shape_bounds(s).is_some_and(|b| !boxes_disjoint_bounds(b, target)))
        .cloned()
        .collect()
}

/// Translates every point in `shapes` by `(dx, dy)` micrometres.
pub fn translate_shapes(shapes: &[Shape], dx: i32, dy: i32) -> Shapes {
    if dx == 0 && dy == 0 {
        return shapes.to_vec();
    }
    shapes
        .iter()
        .map(|shape| {
            shape
                .iter()
                .map(|c| c.iter().map(|p| Point::new(p.x + dx, p.y + dy)).collect())
                .collect()
        })
        .collect()
}

pub fn intersect(a: &[Shape], b: &[Shape]) -> Shapes {
    if a.is_empty() || b.is_empty() || boxes_disjoint(a, b) {
        return Vec::new();
    }
    let (a, b) = (near(a, b), near(b, a));
    if a.is_empty() || b.is_empty() {
        return Vec::new();
    }
    overlay(&a, &b, OverlayRule::Intersect)
}

pub fn difference(a: &[Shape], b: &[Shape]) -> Shapes {
    if a.is_empty() {
        return Vec::new();
    }
    if b.is_empty() || boxes_disjoint(a, b) {
        return a.to_vec();
    }
    let b = near(b, a);
    if b.is_empty() {
        return a.to_vec();
    }
    overlay(a, &b, OverlayRule::Difference)
}

/// The shapes of `from` whose boxes meet the box of some shape of `other`.
/// A layer of a detailed part has hundreds of small areas, and the cost of a
/// boolean operation grows with every border it is given, near or not.
fn near<'a>(from: &'a [Shape], other: &[Shape]) -> Cow<'a, [Shape]> {
    if from.len() < 2 {
        return Cow::Borrowed(from);
    }
    let others: Vec<_> = other.iter().filter_map(shape_bounds).collect();
    let keep: Vec<bool> = from
        .iter()
        .map(|s| {
            shape_bounds(s).is_some_and(|b| others.iter().any(|&o| !boxes_disjoint_bounds(b, o)))
        })
        .collect();
    if keep.iter().all(|&k| k) {
        return Cow::Borrowed(from);
    }
    let kept = from.iter().zip(keep).filter(|(_, k)| *k);
    Cow::Owned(kept.map(|(s, _)| s.clone()).collect())
}

/// Builds shapes from loose loops, whatever their winding, with the
/// non-zero rule. Overlapping objects merge into one.
pub fn shapes_from_loops(loops: Vec<Contour>) -> Shapes {
    if loops.is_empty() {
        return Vec::new();
    }
    let shape: Shape = loops;
    solve(&[shape], &[], OverlayRule::Subject, FillRule::NonZero)
}

/// Shapes bounded by `loops` whatever way each one turns: inside is where
/// an odd number of loops surround a point (holes printed like outlines).
pub fn shapes_even_odd(loops: Vec<Contour>) -> Shapes {
    if loops.is_empty() {
        return Vec::new();
    }
    let shape: Shape = loops;
    solve(&[shape], &[], OverlayRule::Subject, FillRule::EvenOdd)
}

/// Removes points the loop can do without: every removed point stays within
/// `tolerance` µm of the edge that replaces it. Keeps the G-code short and the
/// boolean operations fast without changing the print.
///
/// Each edge grows from its first point for as long as one straight line
/// passes close to all the points skipped so far. Looking only at the last of
/// them instead lets the error build up on dense curves, point after point.
pub fn simplify_loop(points: &[Point], tolerance: i32) -> Contour {
    if points.len() <= 3 {
        return points.to_vec();
    }
    let mut out: Contour = Vec::with_capacity(points.len() / 2 + 2);
    out.push(points[0]);
    let mut edge = Edge::new(points[0], tolerance);
    let mut last = points[0];
    for &p in points[1..].iter().chain(&points[..1]) {
        if p == last {
            continue;
        }
        if !edge.reach(p) {
            out.push(last);
            edge = Edge::new(last, tolerance);
            // A first point always fits.
            edge.reach(p);
        }
        last = p;
    }
    // The loop starts wherever the slicer found it, maybe halfway along an edge.
    while out.len() > 3 {
        let n = out.len();
        if between(out[n - 1], out[0], out[1]) && on_line(out[n - 1], out[0], out[1]) {
            out.remove(0);
        } else {
            break;
        }
    }
    out
}

/// An edge that grows while it stays close to every point it skips.
struct Edge {
    from: Point,
    tolerance: f64,
    /// The directions that pass close to all points so far lie between these
    /// two, counter-clockwise. `None` while all points are next to `from`.
    limits: Option<[(f64, f64); 2]>,
    /// How far from `from` the points have been.
    far: f64,
}

impl Edge {
    fn new(from: Point, tolerance: i32) -> Self {
        Self {
            from,
            tolerance: f64::from(tolerance),
            limits: None,
            far: 0.0,
        }
    }

    /// Whether an edge that ends at `p` passes close to all points before it.
    /// When it does, `p` counts from then on.
    fn reach(&mut self, p: Point) -> bool {
        let (x, y) = (
            f64::from(p.x) - f64::from(self.from.x),
            f64::from(p.y) - f64::from(self.from.y),
        );
        let len = (x * x + y * y).sqrt();
        // Turning back would leave the farthest point outside the edge.
        if len + self.tolerance < self.far {
            return false;
        }
        let cross = |a: (f64, f64), b: (f64, f64)| a.0 * b.1 - a.1 * b.0;
        if let Some([low, high]) = self.limits
            && (cross(low, (x, y)) < 0.0
                || cross((x, y), high) < 0.0
                || low.0 * x + low.1 * y < 0.0)
        {
            return false;
        }
        self.far = self.far.max(len);
        if len > self.tolerance {
            let sin = self.tolerance / len;
            let cos = (1.0 - sin * sin).sqrt();
            let (x, y) = (x / len, y / len);
            let low = (x * cos + y * sin, y * cos - x * sin);
            let high = (x * cos - y * sin, y * cos + x * sin);
            self.limits = Some(match self.limits {
                None => [low, high],
                Some([a, b]) => [
                    if cross(a, low) > 0.0 { low } else { a },
                    if cross(high, b) > 0.0 { high } else { b },
                ],
            });
        }
        true
    }
}

/// Whether `b` is within 1 µm of the line through `a` and `c`.
fn on_line(a: Point, b: Point, c: Point) -> bool {
    let (acx, acy) = (i64::from(c.x - a.x), i64::from(c.y - a.y));
    let (abx, aby) = (i64::from(b.x - a.x), i64::from(b.y - a.y));
    let cross = i128::from(acx * aby - acy * abx);
    cross * cross <= i128::from(acx * acx + acy * acy)
}

/// `b` projects between `a` and `c` (so removing it does not cut a spike).
fn between(a: Point, b: Point, c: Point) -> bool {
    let (acx, acy) = (i64::from(c.x - a.x), i64::from(c.y - a.y));
    let (abx, aby) = (i64::from(b.x - a.x), i64::from(b.y - a.y));
    let dot = acx * abx + acy * aby;
    dot >= 0 && dot <= acx * acx + acy * acy
}

pub fn dist2(a: Point, b: Point) -> i64 {
    let dx = i64::from(a.x - b.x);
    let dy = i64::from(a.y - b.y);
    dx * dx + dy * dy
}

/// Bounding box (min, max) of shapes.
pub fn bounds(shapes: &[Shape]) -> Option<(Point, Point)> {
    let mut it = shapes.iter().flatten().flatten();
    let first = *it.next()?;
    Some(it.fold((first, first), |(lo, hi), p| {
        (
            Point::new(lo.x.min(p.x), lo.y.min(p.y)),
            Point::new(hi.x.max(p.x), hi.y.max(p.y)),
        )
    }))
}

pub fn rect(x0: f64, y0: f64, x1: f64, y1: f64) -> Shape {
    vec![vec![
        point_mm(x0, y0),
        point_mm(x1, y0),
        point_mm(x1, y1),
        point_mm(x0, y1),
    ]]
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A 40 mm long wedge whose 4 mm wide tip is cut flat.
    fn wedge() -> Shapes {
        vec![vec![vec![
            point_mm(0.0, -8.0),
            point_mm(40.0, -2.0),
            point_mm(40.0, 2.0),
            point_mm(0.0, 8.0),
        ]]]
    }

    #[test]
    fn a_wide_margin_has_no_spikes() {
        let spike = vec![vec![vec![
            point_mm(0.0, -5.0),
            point_mm(25.0, 0.0),
            point_mm(0.0, 5.0),
        ]]];
        let far = |s: &Shapes| to_mm(bounds(s).unwrap().1.x);
        assert!(far(&offset(&spike, to_units(5.0))) > 45.0);
        let round = offset_round(&spike, to_units(5.0));
        assert!((far(&round) - 30.0).abs() < 0.1, "{}", far(&round));
        // Holes shrink the same way as before.
        let plate = difference(
            &[rect(0.0, 0.0, 30.0, 30.0)],
            &[rect(10.0, 10.0, 20.0, 20.0)],
        );
        let grown = offset_round(&plate, to_units(1.0));
        assert_eq!(grown[0].len(), 2);
        assert!((area_mm2(&grown) - (900.0 + 120.0 + 3.13 - 64.0)).abs() < 0.2);
    }

    #[test]
    fn opening_never_grows_a_shape() {
        let opened = open(&wedge(), to_units(2.5));
        assert!(!opened.is_empty());
        assert!(area_mm2(&difference(&opened, &wedge())) < 0.01);
    }

    #[test]
    fn quick_answers_match_the_full_cut() {
        let plate = difference(
            &[rect(0.0, 0.0, 30.0, 30.0)],
            &[rect(10.0, 10.0, 20.0, 20.0)],
        );
        // Inside, in the hole, round the plate, across a side, touching it,
        // a hair over it, far away.
        for (shape, covers) in [
            (rect(2.0, 2.0, 5.0, 5.0), true),
            (rect(12.0, 12.0, 18.0, 18.0), false),
            (rect(-5.0, -5.0, 40.0, 40.0), true),
            (rect(-5.0, 14.0, 5.0, 16.0), true),
            (rect(30.0, 0.0, 40.0, 30.0), false),
            (rect(29.98, 0.0, 40.0, 30.0), true),
            (rect(50.0, 0.0, 60.0, 30.0), false),
        ] {
            assert_eq!(overlaps(&shape, &plate), covers, "{shape:?}");
            assert_eq!(!intersect(&[shape], &plate).is_empty(), covers);
        }
        for shape in plate.iter().chain(&wedge()) {
            for w in [0.1, 1.0, 3.0, 4.9, 5.1, 7.0, 9.0] {
                let w = to_units(w);
                let left = !open(std::slice::from_ref(shape), w).is_empty();
                assert_eq!(survives_open(shape, w), left, "{w}");
            }
        }
    }

    #[test]
    fn offsets_shrink_and_grow() {
        let sq = vec![rect(0.0, 0.0, 10.0, 10.0)];
        let inner = offset(&sq, -to_units(1.0));
        assert!((area_mm2(&inner) - 64.0).abs() < 0.01);
        let outer = offset(&sq, to_units(1.0));
        assert!(area_mm2(&outer) > 143.0);
        // Shrinking past the middle leaves nothing.
        assert!(offset(&sq, -to_units(6.0)).is_empty());
    }

    /// The offset of the geometry library, which leaves every edge its own ends.
    fn plain_offset(shapes: &[Shape], delta: i32) -> Shapes {
        use i_overlay::i_float::int::angle::Angle;
        use i_overlay::mesh::int::outline::offset::IntOutlineOffset;
        use i_overlay::mesh::int::style::{IntLineJoin, IntOutlineStyle};
        let join = IntLineJoin::Miter(Angle::from_radians(0.35f64).unwrap());
        shapes
            .outline(&IntOutlineStyle::new(delta).line_join(join))
            .unwrap()
    }

    #[test]
    fn offsets_of_detailed_outlines_match_the_plain_ones() {
        // Wavy rings with a hole and jagged noise, from smooth to very dense.
        for (points, wave, noise) in [(60, 0.0, 0.0), (900, 0.6, 0.02), (1500, 0.3, 0.05)] {
            let ring = |radius: f64, seed: u32| -> Contour {
                let mut random = seed;
                (0..points)
                    .map(|i| {
                        random = random.wrapping_mul(1_103_515_245).wrapping_add(12_345);
                        let jag = f64::from((random >> 16) & 0xff) / 255.0 - 0.5;
                        let a = f64::from(i) / f64::from(points) * std::f64::consts::TAU;
                        let r = radius + wave * (a * 23.0).sin() + noise * jag;
                        point_mm(r * a.cos(), r * a.sin())
                    })
                    .collect()
            };
            let mut hole = ring(4.0, 7);
            hole.reverse();
            let shape = vec![vec![ring(9.0, 3), hole]];
            for delta in [-2600, -1200, -420, 40, 420] {
                let (ours, plain) = (offset(&shape, delta), plain_offset(&shape, delta));
                let off =
                    area_mm2(&difference(&ours, &plain)) + area_mm2(&difference(&plain, &ours));
                // Less than 3 µm along the ~82 mm of border.
                assert!(off < 0.25, "{points} points by {delta}: {off:.3} mm² apart");
            }
        }
    }

    #[test]
    fn booleans() {
        let a = vec![rect(0.0, 0.0, 10.0, 10.0)];
        let b = vec![rect(5.0, 0.0, 15.0, 10.0)];
        assert!((area_mm2(&union(&a, &b)) - 150.0).abs() < 0.01);
        assert!((area_mm2(&intersect(&a, &b)) - 50.0).abs() < 0.01);
        assert!((area_mm2(&difference(&a, &b)) - 50.0).abs() < 0.01);
    }

    #[test]
    fn loops_with_holes_and_any_winding() {
        let outer = rect(0.0, 0.0, 10.0, 10.0).remove(0);
        let mut hole = rect(3.0, 3.0, 7.0, 7.0).remove(0);
        hole.reverse();
        let shapes = shapes_from_loops(vec![outer.clone(), hole]);
        assert_eq!(shapes.len(), 1);
        assert_eq!(shapes[0].len(), 2);
        assert!((area_mm2(&shapes) - 84.0).abs() < 0.01);
        // A clockwise outer loop is still read as solid.
        let mut cw = outer;
        cw.reverse();
        assert!((area_mm2(&shapes_from_loops(vec![cw])) - 100.0).abs() < 0.01);
    }

    #[test]
    fn simplifies_straight_runs() {
        let mut pts = Vec::new();
        for i in 0..=100 {
            pts.push(point_mm(f64::from(i) * 0.1, 0.0));
        }
        pts.push(point_mm(10.0, 10.0));
        pts.push(point_mm(0.0, 10.0));
        let s = simplify_loop(&pts, 12);
        assert_eq!(s.len(), 4);
    }

    #[test]
    fn simplified_curves_stay_within_the_tolerance() {
        for (radius, spacing) in [(3.0, 0.02), (10.0, 0.02), (10.0, 0.3), (120.0, 0.05)] {
            let n = (radius * std::f64::consts::TAU / spacing) as u32;
            let circle: Contour = (0..n)
                .map(|i| {
                    let a = f64::from(i) / f64::from(n) * std::f64::consts::TAU;
                    point_mm(radius * a.cos(), radius * a.sin())
                })
                .collect();
            let simple = simplify_loop(&circle, 12);
            // The middle of an edge is where it cuts the curve the most.
            let worst = (0..simple.len())
                .map(|i| {
                    let (a, b) = (simple[i], simple[(i + 1) % simple.len()]);
                    let middle = (f64::from(a.x + b.x) / 2.0).hypot(f64::from(a.y + b.y) / 2.0);
                    radius * SCALE - middle
                })
                .fold(0.0, f64::max);
            assert!(
                worst < 14.0,
                "radius {radius}, points every {spacing}: {worst:.0} µm off"
            );
            assert!(simple.len() * 2 < circle.len() || spacing > 0.1);
        }
        // Out and back along a line keeps its far end.
        let spike =
            [(0, 0), (500, 0), (1000, 2), (500, 4), (0, 400)].map(|(x, y)| Point::new(x, y));
        assert!(simplify_loop(&spike, 12).contains(&Point::new(1000, 2)));
    }

    #[test]
    fn disjoint_union_and_helpers() {
        let a = vec![rect(0.0, 0.0, 10.0, 10.0)];
        let b = vec![rect(20.0, 0.0, 30.0, 10.0)];
        let u = union(&a, &b);
        assert_eq!(u.len(), 2);
        assert!((area_mm2(&u) - 200.0).abs() < 0.01);

        let moved = translate_shapes(&a, to_units(20.0), to_units(5.0));
        assert_eq!(
            bounds(&moved),
            Some((point_mm(20.0, 5.0), point_mm(30.0, 15.0)))
        );

        let target = bounds(&b).unwrap();
        let kept = filter_overlapping(&u, target);
        assert_eq!(kept.len(), 1);
        assert_eq!(bounds(&kept), Some(target));
    }
}
