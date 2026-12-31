//! Fills the thin gaps where a full wall does not fit, with one line of
//! varying width down the middle of each gap.
//!
//! [`crate::skeleton`] finds the middle lines; here they are cut to the
//! stretches worth printing.

use crate::config::Config;
use crate::geom::{self, Point, Shape, Shapes, to_units};
use crate::skeleton;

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
    let min_area = width * width;
    let mut gaps: Shapes = Vec::new();
    for k in 0..walls.len() {
        let between = match walls.get(k + 1) {
            Some(w) => geom::difference(
                &geom::offset(&walls[k], -to_units(spacings[k] / 2.0)),
                &geom::offset(w, to_units(spacings[k + 1] / 2.0)),
            ),
            None => geom::difference(inside, fill_area),
        };
        // Too small now is too small later: the slivers a detailed outline
        // leaves by the hundreds go no further.
        gaps.extend(
            between
                .into_iter()
                .filter(|g| geom::shape_area_mm2(g) >= min_area),
        );
    }
    // Drop slivers thinner than ~1/5 of a line: rounding noise, not gaps.
    let gaps = geom::open(&gaps, to_units(width * 0.1));
    gaps.into_iter()
        .filter(|g| geom::shape_area_mm2(g) >= min_area)
        .collect()
}

/// One printed line: points and the width (mm) of the segment ending at each.
pub type Bead = (Vec<Point>, Vec<f64>);

/// Middle lines of a gap, with the local width.
pub fn centerlines(gap: &Shape, min_width: f64, max_width: f64) -> Vec<Bead> {
    skeleton::middle_lines(gap)
        .iter()
        .flat_map(|line| printable(line, min_width, max_width))
        .collect()
}

/// The stretches of a middle line wide enough to print.
fn printable((points, widths): &skeleton::Line, min_width: f64, max_width: f64) -> Vec<Bead> {
    // Keep only stretches wide enough to print.
    let mut out: Vec<Bead> = Vec::new();
    let mut cur: Bead = (Vec::new(), Vec::new());
    for (&p, &w) in points.iter().zip(widths) {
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
        *bead = straighten(bead);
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

/// Joins segments that go straight on with the same width, so a long gap is
/// one move and not a move every quarter of a millimetre.
fn straighten((points, widths): &Bead) -> Bead {
    const OFF: f64 = 8.0; // µm
    const WIDTH: f64 = 0.015; // mm
    let n = points.len();
    let mut out: Bead = (vec![points[0]], vec![0.0]);
    let mut from = 0;
    while from + 1 < n {
        let a = points[from];
        let mut to = from + 1;
        let (mut lo, mut hi) = (widths[to], widths[to]);
        while to + 1 < n {
            let next = to + 1;
            let (nlo, nhi) = (lo.min(widths[next]), hi.max(widths[next]));
            let b = points[next];
            let (dx, dy) = (f64::from(b.x - a.x), f64::from(b.y - a.y));
            let len = dx.hypot(dy);
            let straight = len > 0.0
                && points[from + 1..next].iter().all(|p| {
                    let (px, py) = (f64::from(p.x - a.x), f64::from(p.y - a.y));
                    let along = (px * dx + py * dy) / len;
                    ((px * dy - py * dx) / len).abs() <= OFF && (0.0..=len).contains(&along)
                });
            if nhi - nlo > WIDTH || !straight {
                break;
            }
            (lo, hi, to) = (nlo, nhi, next);
        }
        let (mut len, mut area) = (0.0, 0.0);
        for i in from + 1..=to {
            let seg = (geom::dist2(points[i - 1], points[i]) as f64).sqrt();
            len += seg;
            area += seg * widths[i];
        }
        out.0.push(points[to]);
        out.1.push(if len > 0.0 { area / len } else { widths[to] });
        from = to;
    }
    out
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
        assert!(pts.len() <= 4, "a straight gap is one move: {}", pts.len());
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
