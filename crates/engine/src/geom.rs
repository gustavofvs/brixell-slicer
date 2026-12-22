//! 2D geometry on an integer grid of micrometres.
//!
//! Integers keep the boolean operations exact and the results the same on
//! every computer. One unit is 1 µm, so a 260 mm bed is 260 000 units, far
//! inside the safe range of `i32`.

use i_overlay::core::fill_rule::FillRule;
use i_overlay::core::overlay::Overlay;
use i_overlay::core::overlay_rule::OverlayRule;
use i_overlay::i_float::int::angle::Angle;
use i_overlay::i_float::int::point::IntPoint;
use i_overlay::mesh::int::outline::offset::IntOutlineOffset;
use i_overlay::mesh::int::style::{IntLineJoin, IntOutlineStyle};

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
pub fn offset(shapes: &[Shape], delta: i32) -> Shapes {
    if shapes.is_empty() {
        return Vec::new();
    }
    if delta == 0 {
        return shapes.to_vec();
    }
    // Corners sharper than ~20° are clipped instead of growing a long spike.
    let join = Angle::from_radians(0.35f64).map_or(IntLineJoin::Bevel, IntLineJoin::Miter);
    let style = IntOutlineStyle::new(delta).line_join(join);
    shapes.outline(&style).unwrap_or_default()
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
pub fn open(shapes: &[Shape], width: i32) -> Shapes {
    tidy(offset(&tidy(offset(shapes, -width)), width))
}

fn overlay(a: &[Shape], b: &[Shape], rule: OverlayRule) -> Shapes {
    Overlay::from_subj_and_clip(&a.to_vec(), &b.to_vec()).overlay(rule, FillRule::NonZero)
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
    Overlay::from_subj(&a.to_vec()).overlay(OverlayRule::Subject, FillRule::NonZero)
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
    overlay(a, b, OverlayRule::Intersect)
}

pub fn difference(a: &[Shape], b: &[Shape]) -> Shapes {
    if a.is_empty() {
        return Vec::new();
    }
    if b.is_empty() || boxes_disjoint(a, b) {
        return a.to_vec();
    }
    overlay(a, b, OverlayRule::Difference)
}

/// Builds shapes from loose loops, whatever their winding, with the
/// non-zero rule. Overlapping objects merge into one.
pub fn shapes_from_loops(loops: Vec<Contour>) -> Shapes {
    if loops.is_empty() {
        return Vec::new();
    }
    let shape: Shape = loops;
    Overlay::from_subj(&shape).overlay(OverlayRule::Subject, FillRule::NonZero)
}

/// Removes points that bend the loop by less than `tolerance` µm. Keeps the
/// G-code short and the boolean operations fast without changing the print.
pub fn simplify_loop(points: &[Point], tolerance: i32) -> Contour {
    if points.len() <= 3 {
        return points.to_vec();
    }
    let tol2 = i128::from(tolerance) * i128::from(tolerance);
    let mut out: Contour = Vec::with_capacity(points.len());
    for &p in points {
        if let Some(&last) = out.last()
            && dist2(last, p) <= i64::from(tolerance) * i64::from(tolerance) / 4
        {
            continue;
        }
        while out.len() >= 2 {
            let a = out[out.len() - 2];
            let b = out[out.len() - 1];
            if within_tol(a, b, p, tol2) && between(a, b, p) {
                out.pop();
            } else {
                break;
            }
        }
        out.push(p);
    }
    // Close the loop: the first points may also be removable.
    while out.len() > 3 {
        let n = out.len();
        let (a, b, c) = (out[n - 2], out[n - 1], out[0]);
        if within_tol(a, b, c, tol2) && between(a, b, c) {
            out.pop();
        } else {
            break;
        }
    }
    while out.len() > 3 {
        let n = out.len();
        let (a, b, c) = (out[n - 1], out[0], out[1]);
        if within_tol(a, b, c, tol2) && between(a, b, c) {
            out.remove(0);
        } else {
            break;
        }
    }
    out
}

/// Checks whether the squared distance from `b` to line `a→c` is ≤ `tol2`
/// without performing any 128-bit integer division (`cross² ≤ tol2 × |ac|²`).
#[inline]
fn within_tol(a: Point, b: Point, c: Point, tol2: i128) -> bool {
    let (acx, acy) = (i128::from(c.x - a.x), i128::from(c.y - a.y));
    let (abx, aby) = (i128::from(b.x - a.x), i128::from(b.y - a.y));
    let len2 = acx * acx + acy * acy;
    if len2 == 0 {
        return abx * abx + aby * aby <= tol2;
    }
    let cross = acx * aby - acy * abx;
    cross * cross <= tol2 * len2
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

#[cfg(test)]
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
