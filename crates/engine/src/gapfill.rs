//! Fills the thin gaps where a full wall does not fit, with one line of
//! varying width down the middle of each gap.
//!
//! A gap is a long thin strip. Its border runs down one side and back up the
//! other, so the middle line is found by splitting the border at the strip's
//! two far ends and pairing each point of one side with the nearest point of
//! the other. A gap that goes all the way round (a ring) pairs its outer
//! border with its hole instead.

use crate::config::Config;
use crate::geom::{self, Contour, Point, Shape, Shapes, to_units};

/// Parts of `base` not covered by the wall lines nor by the fill area.
/// `walls[k]` are wall centre lines, each `spacing[k]` wide, and `inside` is
/// what the innermost one leaves.
pub fn find(
    walls: &[Shapes],
    spacings: &[f64],
    inside: &[Shape],
    fill_area: &[Shape],
    width: f64,
) -> Shapes {
    // Between the inner edge of each wall and the outer edge of the next one,
    // and between the innermost wall and the fill area.
    let mut gaps: Shapes = Vec::new();
    for k in 0..walls.len() {
        let between = match walls.get(k + 1) {
            Some(w) => geom::difference(
                &geom::offset(&walls[k], -to_units(spacings[k] / 2.0)),
                &geom::offset(w, to_units(spacings[k + 1] / 2.0)),
            ),
            None => geom::difference(inside, fill_area),
        };
        if !between.is_empty() {
            gaps.extend(between);
        }
    }
    // Drop slivers thinner than ~1/5 of a line: rounding noise, not gaps.
    let gaps = geom::open(&gaps, to_units(width * 0.1));
    let min_area = width * width;
    gaps.into_iter()
        .filter(|g| geom::shape_area_mm2(g) >= min_area)
        .collect()
}

/// One printed line: points and the width (mm) of the segment ending at each.
pub type Bead = (Vec<Point>, Vec<f64>);

/// Middle lines of a gap, with the local width.
pub fn centerlines(gap: &Shape, min_width: f64, max_width: f64) -> Vec<Bead> {
    let raw = match gap.len() {
        0 => return Vec::new(),
        1 => strip(&gap[0]),
        _ => ring(&gap[0], &gap[1]),
    };
    let Some((points, widths)) = raw else {
        return Vec::new();
    };
    // Keep only stretches wide enough to print.
    let mut out: Vec<Bead> = Vec::new();
    let mut cur: Bead = (Vec::new(), Vec::new());
    for (&p, &w) in points.iter().zip(&widths) {
        if w >= min_width {
            // The first point of a run only starts it: no segment ends there.
            cur.1.push(if cur.0.is_empty() {
                0.0
            } else {
                w.min(max_width)
            });
            cur.0.push(p);
        } else if !cur.0.is_empty() {
            out.push(std::mem::take(&mut cur));
        }
    }
    if !cur.0.is_empty() {
        out.push(cur);
    }
    for bead in &mut out {
        *bead = merge_short(bead);
        // Smooth abrupt width spikes from sharp inner corners.
        let n = bead.1.len();
        if n >= 4 {
            let prev = bead.1.clone();
            for i in 2..n - 1 {
                bead.1[i] = (prev[i - 1] + 2.0 * prev[i] + prev[i + 1]) * 0.25;
            }
        }
    }
    out.retain(|(pts, _)| {
        pts.len() >= 2
            && pts
                .windows(2)
                .map(|w| (geom::dist2(w[0], w[1]) as f64).sqrt())
                .sum::<f64>()
                >= 500.0
    });
    out
}

/// Shortest segment kept in a bead: shorter ones bloat the G-code without
/// changing the print, so they merge into the next one.
const MIN_SEGMENT: f64 = 100.0;

/// Joins segments shorter than [`MIN_SEGMENT`]; a merged segment takes the
/// length-weighted width of its parts.
fn merge_short((points, widths): &Bead) -> Bead {
    let mut out: Bead = (
        Vec::with_capacity(points.len()),
        Vec::with_capacity(points.len()),
    );
    let Some(&first) = points.first() else {
        return out;
    };
    out.0.push(first);
    out.1.push(0.0);
    let (mut len, mut area) = (0.0, 0.0);
    for i in 1..points.len() {
        let seg = (geom::dist2(points[i - 1], points[i]) as f64).sqrt();
        len += seg;
        area += seg * widths[i];
        let last = out.0[out.0.len() - 1];
        let span = (geom::dist2(last, points[i]) as f64).sqrt();
        if span >= MIN_SEGMENT || i + 1 == points.len() {
            out.0.push(points[i]);
            out.1.push(if len > 0.0 { area / len } else { widths[i] });
            (len, area) = (0.0, 0.0);
        }
    }
    out
}

/// Densifies a loop so the pairing has points every `step` µm.
fn densify(c: &[Point], step: f64, closed: bool) -> Vec<Point> {
    let mut out = Vec::with_capacity(c.len() * 2);
    let n = c.len();
    let segs = if closed { n } else { n.saturating_sub(1) };
    for i in 0..segs {
        let (a, b) = (c[i], c[(i + 1) % n]);
        out.push(a);
        let len = (geom::dist2(a, b) as f64).sqrt();
        let k = (len / step).floor() as i32;
        for j in 1..k {
            let t = f64::from(j) / f64::from(k);
            out.push(Point::new(
                a.x + (f64::from(b.x - a.x) * t).round() as i32,
                a.y + (f64::from(b.y - a.y) * t).round() as i32,
            ));
        }
    }
    if !closed && let Some(&last) = c.last() {
        out.push(last);
    }
    out
}

/// Nearest point to `p` on the polyline `line` (closed when `closed`).
fn nearest_on(line: &[Point], closed: bool, p: Point) -> (Point, f64) {
    let n = line.len();
    let segs = if closed { n } else { n.saturating_sub(1) };
    let mut best = (line[0], f64::MAX);
    for i in 0..segs {
        let (a, b) = (line[i], line[(i + 1) % n]);
        let (ax, ay) = (f64::from(a.x), f64::from(a.y));
        let (dx, dy) = (f64::from(b.x) - ax, f64::from(b.y) - ay);
        let len2 = dx * dx + dy * dy;
        let t = if len2 > 0.0 {
            ((f64::from(p.x) - ax) * dx + (f64::from(p.y) - ay) * dy) / len2
        } else {
            0.0
        }
        .clamp(0.0, 1.0);
        let (qx, qy) = (ax + dx * t, ay + dy * t);
        let d = (qx - f64::from(p.x)).hypot(qy - f64::from(p.y));
        if d < best.1 {
            best = (Point::new(qx.round() as i32, qy.round() as i32), d);
        }
    }
    best
}

fn mid(a: Point, b: Point) -> Point {
    Point::new(
        ((i64::from(a.x) + i64::from(b.x)) / 2) as i32,
        ((i64::from(a.y) + i64::from(b.y)) / 2) as i32,
    )
}

const STEP: f64 = 300.0;

fn strip(c: &Contour) -> Option<Bead> {
    if c.len() < 3 {
        return None;
    }
    // The two far ends: the farthest pair of points (on a sample if large).
    let stride = (c.len() / 200).max(1);
    let mut ends = (0, 0, 0i64);
    for i in (0..c.len()).step_by(stride) {
        for j in (i + 1..c.len()).step_by(stride) {
            let d = geom::dist2(c[i], c[j]);
            if d > ends.2 {
                ends = (i, j, d);
            }
        }
    }
    let (i, j, _) = ends;
    let side_a: Vec<Point> = c[i..=j].to_vec();
    let mut side_b: Vec<Point> = c[j..].iter().chain(&c[..=i]).copied().collect();
    side_b.reverse();
    let a = densify(&side_a, STEP, false);
    let mut points = Vec::with_capacity(a.len());
    let mut widths = Vec::with_capacity(a.len());
    let mut prev_w: Option<f64> = None;
    for &p in &a {
        let (q, d) = nearest_on(&side_b, false, p);
        let w = d / geom::SCALE;
        // Clamp anomalous spikes where a pairing jumps across an L/U inner corner.
        let w = match prev_w {
            Some(pw) if w > pw * 2.5 && pw > 0.05 => pw * 1.5,
            _ => w,
        };
        prev_w = Some(w);
        points.push(mid(p, q));
        widths.push(w);
    }
    Some((points, widths))
}

/// Limits how fast a variable-width bead can grow or shrink along its length
/// (`transition_len_mm`), preventing pressure-advance blobs on tapered walls.
pub fn smooth_widths(points: &[Point], widths: &mut [f64], transition_len_mm: f64) {
    let n = points.len().min(widths.len());
    if n < 3 || transition_len_mm <= 1e-4 {
        return;
    }
    let max_rate = 1.0 / transition_len_mm; // mm of width change per mm of travel
    // Forward pass.
    for i in 2..n {
        let seg = (geom::dist2(points[i - 1], points[i]) as f64).sqrt() / geom::SCALE;
        let max_delta = seg * max_rate;
        let prev = widths[i - 1];
        widths[i] = widths[i].clamp((prev - max_delta).max(0.05), prev + max_delta);
    }
    // Backward pass for symmetry.
    for i in (1..n - 1).rev() {
        let seg = (geom::dist2(points[i], points[i + 1]) as f64).sqrt() / geom::SCALE;
        let max_delta = seg * max_rate;
        let next = widths[i + 1];
        widths[i] = widths[i].clamp((next - max_delta).max(0.05), next + max_delta);
    }
}

fn ring(outer: &Contour, hole: &Contour) -> Option<Bead> {
    if outer.len() < 3 || hole.len() < 3 {
        return None;
    }
    let a = densify(outer, STEP, true);
    let mut points = Vec::with_capacity(a.len() + 1);
    let mut widths = Vec::with_capacity(a.len() + 1);
    for &p in &a {
        let (q, d) = nearest_on(hole, true, p);
        points.push(mid(p, q));
        widths.push(d / geom::SCALE);
    }
    points.push(points[0]);
    widths.push(widths[0]);
    Some((points, widths))
}

/// Filament per mm for a bead of `width`, never thinner than the layer allows.
pub fn e_per_mm(cfg: &Config, width: f64, height: f64) -> f64 {
    cfg.e_per_mm(width.max(height * 0.5), height)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::{point_mm, rect};

    #[test]
    fn a_thin_strip_gets_one_middle_line() {
        let gap = rect(0.0, 0.0, 10.0, 0.3);
        let beads = centerlines(&gap, 0.1, 1.0);
        assert_eq!(beads.len(), 1);
        let (pts, widths) = &beads[0];
        assert!(pts.iter().all(|p| (geom::to_mm(p.y) - 0.15).abs() < 0.02));
        let w = widths[widths.len() / 2];
        assert!((w - 0.3).abs() < 0.02, "{w}");
    }

    #[test]
    fn a_ring_gap_gets_a_closed_line() {
        let outer = rect(0.0, 0.0, 10.0, 10.0).remove(0);
        let mut hole = rect(0.3, 0.3, 9.7, 9.7).remove(0);
        hole.reverse();
        let beads = centerlines(&vec![outer, hole], 0.1, 1.0);
        assert_eq!(beads.len(), 1);
        assert_eq!(beads[0].0.first(), beads[0].0.last());
        let _ = point_mm(0.0, 0.0);
    }

    #[test]
    fn finds_the_gap_between_two_walls() {
        // A 2 mm wide bar: two 0.45 walls each side leave a sliver inside.
        let outer = vec![rect(0.2, 0.2, 29.8, 1.2)];
        let inside = geom::offset(&outer, -to_units(0.2));
        let gaps = find(&[outer], &[0.4], &inside, &[], 0.4);
        assert_eq!(gaps.len(), 1);
        assert!((geom::shape_area_mm2(&gaps[0]) - 29.6 * 0.6).abs() < 1.0);
    }
}
