//! Finds where a layer hangs over air, so those lines print slower (and with
//! more fan), and picks the direction for bridges.

use crate::geom::{self, Point, Shapes};
use crate::infill;

/// Shapes cut into horizontal bands, for fast "is this point inside?" tests.
pub struct ShapeIndex {
    min_y: i32,
    band: i32,
    rows: Vec<Vec<(Point, Point)>>,
}

impl ShapeIndex {
    pub fn new(shapes: &Shapes) -> Self {
        let Some((lo, hi)) = geom::bounds(shapes) else {
            return Self {
                min_y: 0,
                band: 1,
                rows: Vec::new(),
            };
        };
        let band = 1000; // 1 mm
        let count = ((hi.y - lo.y) / band + 1) as usize;
        let mut rows = vec![Vec::new(); count];
        for c in shapes.iter().flatten() {
            let n = c.len();
            for i in 0..n {
                let (a, b) = (c[i], c[(i + 1) % n]);
                let r0 = ((a.y.min(b.y) - lo.y) / band) as usize;
                let r1 = ((a.y.max(b.y) - lo.y) / band) as usize;
                for row in &mut rows[r0..=r1.min(count - 1)] {
                    row.push((a, b));
                }
            }
        }
        Self {
            min_y: lo.y,
            band,
            rows,
        }
    }

    pub fn contains(&self, p: Point) -> bool {
        if p.y < self.min_y {
            return false;
        }
        let Some(row) = self.rows.get(((p.y - self.min_y) / self.band) as usize) else {
            return false;
        };
        let mut inside = false;
        for &(a, b) in row {
            if (a.y > p.y) != (b.y > p.y) {
                let t = f64::from(p.y - a.y) / f64::from(b.y - a.y);
                if f64::from(p.x) < f64::from(a.x) + t * f64::from(b.x - a.x) {
                    inside = !inside;
                }
            }
        }
        inside
    }

    /// Whether some border is at most `reach` µm away from `p`.
    fn near_border(&self, p: Point, reach: f64) -> bool {
        let r = reach.ceil() as i32;
        let row_at = |y: i32| i64::from(y - self.min_y).div_euclid(i64::from(self.band));
        let (first, last) = (row_at(p.y - r).max(0), row_at(p.y + r));
        if last < first {
            return false;
        }
        let rows = self.rows.iter().skip(first as usize);
        rows.take((last - first + 1) as usize)
            .flatten()
            .any(|&(a, b)| {
                a.x.min(b.x) - r <= p.x
                    && p.x <= a.x.max(b.x) + r
                    && a.y.min(b.y) - r <= p.y
                    && p.y <= a.y.max(b.y) + r
                    && segment_dist2(a, b, p) <= reach * reach
            })
    }
}

/// Squared distance from `p` to the segment `a`–`b`.
fn segment_dist2(a: Point, b: Point, p: Point) -> f64 {
    let (dx, dy) = (f64::from(b.x - a.x), f64::from(b.y - a.y));
    let (px, py) = (f64::from(p.x - a.x), f64::from(p.y - a.y));
    let len2 = dx * dx + dy * dy;
    let t = if len2 > 0.0 {
        ((px * dx + py * dy) / len2).clamp(0.0, 1.0)
    } else {
        0.0
    };
    let (ex, ey) = (px - dx * t, py - dy * t);
    ex * ex + ey * ey
}

/// From this step on the line's centre is over air: an overhang wall.
pub const OVER_AIR: u8 = 3;

/// How well each point of the layer is held by the layer below.
pub struct Support {
    below: ShapeIndex,
    /// A quarter of a line width, µm.
    quarter: f64,
}

impl Support {
    pub fn new(below: &Shapes, width: f64) -> Self {
        Self {
            below: ShapeIndex::new(below),
            quarter: width / 4.0 * geom::SCALE,
        }
    }

    /// How much of the line hangs past the layer below, in the steps of
    /// Orca's overhang settings: 0 under a tenth of its width, then 1 up to
    /// a quarter, 2 up to half (the centre line reaches the edge), 3 up to
    /// three quarters, 4 up to 95% and 5 when it is all in the air.
    pub fn degree(&self, p: Point) -> u8 {
        let near = |quarters: f64| self.below.near_border(p, quarters * self.quarter);
        if self.below.contains(p) {
            // The centre is held; the outer half may hang.
            if !near(1.6) {
                0
            } else if near(1.0) {
                2
            } else {
                1
            }
        } else if near(1.0) {
            3
        } else if near(1.8) {
            4
        } else {
            5
        }
    }
}

/// Splits a wall into runs by how much it overhangs. Runs shorter than `min_run` µm join the run before them.
pub fn split(points: &[Point], support: &Support, min_run: i32) -> Vec<(u8, Vec<Point>)> {
    let step = 500.0; // test every 0.5 mm
    let mut runs: Vec<(u8, Vec<Point>)> = Vec::new();
    for w in points.windows(2) {
        let (a, b) = (w[0], w[1]);
        let len = geom::dist2(a, b) as f64;
        let pieces = ((len.sqrt() / step).ceil() as usize).max(1);
        for k in 0..pieces {
            let t0 = k as f64 / pieces as f64;
            let tm = (k as f64 + 0.5) / pieces as f64;
            let at = |t: f64| {
                Point::new(
                    a.x + (f64::from(b.x - a.x) * t).round() as i32,
                    a.y + (f64::from(b.y - a.y) * t).round() as i32,
                )
            };
            let d = support.degree(at(tm));
            match runs.last_mut() {
                Some((cur, _)) if *cur == d => {}
                Some((_, pts)) => {
                    let start = at(t0);
                    pts.push(start);
                    runs.push((d, vec![start]));
                }
                None => runs.push((d, vec![a])),
            }
        }
        runs.last_mut().expect("a run exists").1.push(b);
    }
    // Fold tiny runs into their neighbour so the speed does not flicker.
    let mut out: Vec<(u8, Vec<Point>)> = Vec::new();
    for (d, pts) in runs {
        let length: f64 = pts
            .windows(2)
            .map(|w| (geom::dist2(w[0], w[1]) as f64).sqrt())
            .sum();
        match out.last_mut() {
            Some((_, prev)) if length < f64::from(min_run) => prev.extend_from_slice(&pts[1..]),
            Some((pd, prev)) if *pd == d => prev.extend_from_slice(&pts[1..]),
            _ => out.push((d, pts)),
        }
    }
    out
}

/// The bridge direction: the angle whose lines land on support at both ends
/// most often, and among those the one with the shortest average span.
pub fn bridge_angle(area: &Shapes, below: &Shapes, spacing: i32, width: i32) -> f64 {
    let anchors = ShapeIndex::new(&geom::offset(below, width));
    let mut best = (f64::MIN, 0.0);
    for step in 0..24 {
        let angle = f64::from(step) * 7.5;
        let lines = infill::lines(area, angle, spacing, 0, 0);
        if lines.is_empty() {
            continue;
        }
        let (mut held, mut total, mut max_span) = (0.0, 0.0, 0.0f64);
        for l in &lines {
            let len = (geom::dist2(l.a, l.b) as f64).sqrt();
            total += len;
            max_span = max_span.max(len);
            if anchors.contains(l.a) && anchors.contains(l.b) {
                held += len;
            }
        }
        let max_span_mm = max_span / geom::SCALE;
        // Mostly "how much is held"; penalise longest unsupported span so corner slivers don't fool it.
        let score = held / total.max(1.0) - 0.05 * (max_span_mm / (max_span_mm + 10.0));
        if score > best.0 {
            best = (score, angle);
        }
    }
    best.1
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::{point_mm, rect};

    #[test]
    fn point_index_matches_shapes() {
        let mut shape = rect(0.0, 0.0, 10.0, 10.0);
        let mut hole = rect(3.0, 3.0, 7.0, 7.0).remove(0);
        hole.reverse();
        shape.push(hole);
        let idx = ShapeIndex::new(&vec![shape]);
        assert!(idx.contains(point_mm(1.0, 1.0)));
        assert!(!idx.contains(point_mm(5.0, 5.0)));
        assert!(!idx.contains(point_mm(11.0, 5.0)));
        assert!(!idx.contains(point_mm(5.0, -1.0)));
    }

    #[test]
    fn overhang_steps_follow_the_distance_to_the_layer_below() {
        let support = Support::new(&vec![rect(0.0, 0.0, 10.0, 10.0)], 0.4);
        let at = |x: f64, y: f64| support.degree(point_mm(x, y));
        assert_eq!(at(9.8, 5.0), 0);
        assert_eq!(at(9.88, 5.0), 1);
        assert_eq!(at(9.95, 5.0), 2);
        assert_eq!(at(10.05, 5.0), 3);
        assert_eq!(at(10.15, 5.0), 4);
        assert_eq!(at(10.25, 5.0), 5);
        // Past the horizontal borders, first and last row included.
        assert_eq!(at(5.0, 10.09), 3);
        assert_eq!(at(5.0, -0.15), 4);
        assert_eq!(at(5.0, -3.0), 5);
    }

    #[test]
    fn finds_the_overhanging_part_of_a_wall() {
        // The layer below ends at x = 10; the wall runs on to x = 20.
        let support = Support::new(&vec![rect(0.0, 0.0, 10.0, 10.0)], 0.4);
        let wall = [point_mm(1.0, 5.0), point_mm(20.0, 5.0)];
        let runs = split(&wall, &support, 300);
        assert_eq!(runs.first().unwrap().0, 0);
        assert_eq!(runs.last().unwrap().0, 5);
        let end_of_held = runs[0].1.last().unwrap();
        assert!((geom::to_mm(end_of_held.x) - 10.0).abs() < 0.6);
    }

    #[test]
    fn bridges_span_the_short_way() {
        // Two pillars at x 0–5 and 15–20 hold a 10 mm gap, 20 mm deep.
        let below = vec![rect(0.0, 0.0, 5.0, 20.0), rect(15.0, 0.0, 20.0, 20.0)];
        let gap = vec![rect(5.0, 0.0, 15.0, 20.0)];
        let a = bridge_angle(&gap, &below, 400, 400);
        assert!(a == 0.0 || a == 180.0, "{a}");
    }

    #[test]
    fn bridge_angle_checks_fine_steps_for_shortest_span() {
        // Narrow 6 mm gap spanned between four surrounding walls: 0° is shorter than 90° or 45°.
        let below = vec![
            rect(0.0, 0.0, 2.0, 24.0),
            rect(8.0, 0.0, 10.0, 24.0),
            rect(2.0, 0.0, 8.0, 2.0),
            rect(2.0, 22.0, 8.0, 24.0),
        ];
        let gap = vec![rect(2.0, 2.0, 8.0, 22.0)];
        let a = bridge_angle(&gap, &below, 400, 400);
        assert!(
            (a - 0.0).abs() < 1e-6 || (a - 180.0).abs() < 1e-6,
            "got {a}"
        );
    }
}
