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

    /// Distance from `p` to the closest border, when that is under `reach` µm.
    pub fn border_within(&self, p: Point, reach: f64) -> Option<f64> {
        let r = reach.ceil() as i32;
        let row_at = |y: i32| i64::from(y - self.min_y).div_euclid(i64::from(self.band));
        let (first, last) = (row_at(p.y - r).max(0), row_at(p.y + r));
        if last < first {
            return None;
        }
        let rows = self.rows.iter().skip(first as usize);
        rows.take((last - first + 1) as usize)
            .flatten()
            .filter(|&&(a, b)| {
                a.x.min(b.x) - r <= p.x
                    && p.x <= a.x.max(b.x) + r
                    && a.y.min(b.y) - r <= p.y
                    && p.y <= a.y.max(b.y) + r
            })
            .map(|&(a, b)| segment_dist2(a, b, p))
            .min_by(f64::total_cmp)
            .map(f64::sqrt)
            .filter(|&d| d <= reach)
    }
}

/// Squared distance from `p` to the segment `a`–`b`.
pub fn segment_dist2(a: Point, b: Point, p: Point) -> f64 {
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

/// Share of the line past the layer below (%) that means nothing holds it: an
/// overhang wall, printed like a bridge.
pub const IN_AIR: u8 = 100;
/// A line of the waves that go out over air without supports.
pub const WAVE: u8 = 101;
/// How hanging a wall over a curled edge counts as.
const CURLED: u8 = 50;

/// Hanging less than this share of the line (%) changes nothing.
const HELD: f64 = 0.1;

/// How well each point of the layer is held by the layer below.
pub struct Support {
    below: ShapeIndex,
    /// Edges of the layer below that curl up (`slowdown_for_curled_perimeters`).
    curled: Option<ShapeIndex>,
    /// Line width, µm.
    width: f64,
}

impl Support {
    pub fn new(below: &Shapes, width: f64) -> Self {
        Self {
            below: ShapeIndex::new(below),
            curled: None,
            width: width * geom::SCALE,
        }
    }

    /// How much of the line's width (%) hangs past the layer below, in steps
    /// of 5: 0 when held, 50 when the centre runs along the edge and
    /// [`IN_AIR`] when nothing holds it.
    /// Also slows walls over `curled`, as over a half-hanging line.
    pub fn with_curled(mut self, curled: &Shapes) -> Self {
        self.curled = Some(ShapeIndex::new(curled));
        self
    }

    pub fn hang(&self, p: Point) -> u8 {
        let own = self.own_hang(p);
        match &self.curled {
            Some(c) if own < CURLED && c.contains(p) => CURLED,
            _ => own,
        }
    }

    fn own_hang(&self, p: Point) -> u8 {
        let share = if self.below.contains(p) {
            match self.below.border_within(p, (0.5 - HELD) * self.width) {
                Some(d) => 0.5 - d / self.width,
                None => return 0,
            }
        } else {
            // Like Orca, a line with a mere corner on the edge counts as loose.
            match self.below.border_within(p, 0.475 * self.width) {
                Some(d) => 0.5 + d / self.width,
                None => return IN_AIR,
            }
        };
        ((share * 20.0).round() as u8 * 5).min(IN_AIR - 5)
    }
}

/// A stretch of wall while it is being put together by [`split`].
struct Run {
    points: Vec<Point>,
    length: f64,
    /// Length times hang, for the mean.
    weighted: f64,
    in_air: f64,
}

impl Run {
    fn hang(&self) -> u8 {
        if self.in_air * 2.0 > self.length {
            return IN_AIR;
        }
        let held = self.length - self.in_air;
        if held <= 0.0 {
            return 0;
        }
        let mean = (self.weighted - self.in_air * f64::from(IN_AIR)) / held;
        ((mean / 5.0).round() as u8 * 5).min(IN_AIR - 5)
    }

    fn join(&mut self, next: Self) {
        self.points.extend_from_slice(&next.points[1..]);
        self.length += next.length;
        self.weighted += next.weighted;
        self.in_air += next.in_air;
    }
}

/// Splits a wall into runs by how much it hangs ([`Support::hang`]). Runs
/// shorter than `min_run` µm join their neighbours and share the mean, so the
/// speed follows the slope without flickering.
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
            let d = support.hang(at(tm));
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
    let short = |r: &Run| r.length < f64::from(min_run);
    let mut out: Vec<Run> = Vec::new();
    for (hang, points) in runs {
        let length: f64 = points
            .windows(2)
            .map(|w| (geom::dist2(w[0], w[1]) as f64).sqrt())
            .sum();
        let run = Run {
            points,
            length,
            weighted: length * f64::from(hang),
            in_air: if hang == IN_AIR { length } else { 0.0 },
        };
        match out.last_mut() {
            Some(prev) if short(prev) => prev.join(run),
            _ => out.push(run),
        }
    }
    if out.len() > 1 && out.last().is_some_and(short) {
        let tail = out.pop().expect("a run exists");
        out.last_mut().expect("a run exists").join(tail);
    }
    let mut merged: Vec<(u8, Vec<Point>)> = Vec::new();
    for run in out {
        let hang = run.hang();
        match merged.last_mut() {
            Some((last, points)) if *last == hang => points.extend_from_slice(&run.points[1..]),
            _ => merged.push((hang, run.points)),
        }
    }
    merged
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
    fn hang_follows_the_distance_to_the_layer_below() {
        let support = Support::new(&vec![rect(0.0, 0.0, 10.0, 10.0)], 0.4);
        let at = |x: f64, y: f64| support.hang(point_mm(x, y));
        assert_eq!(at(9.8, 5.0), 0);
        assert_eq!(at(9.88, 5.0), 20);
        assert_eq!(at(9.96, 5.0), 40);
        assert_eq!(at(10.0, 5.0), 50);
        assert_eq!(at(10.1, 5.0), 75);
        assert_eq!(at(10.18, 5.0), 95);
        assert_eq!(at(10.25, 5.0), IN_AIR);
        // Past the horizontal borders, first and last row included.
        assert_eq!(at(5.0, 10.1), 75);
        assert_eq!(at(5.0, -0.18), 95);
        assert_eq!(at(5.0, -3.0), IN_AIR);
    }

    #[test]
    fn a_wall_that_leans_out_slowly_is_split_by_the_way() {
        let support = Support::new(&vec![rect(0.0, 0.0, 10.0, 10.0)], 0.4);
        // Drifts from held to hanging over 9 mm.
        let wall = [point_mm(9.8, 0.5), point_mm(10.15, 9.5)];
        let runs = split(&wall, &support, 1000);
        let hangs: Vec<u8> = runs.iter().map(|r| r.0).collect();
        assert!(hangs.len() >= 6, "{hangs:?}");
        assert!(hangs.is_sorted(), "{hangs:?}");
        assert!(runs.windows(2).all(|w| w[0].1.last() == w[1].1.first()));
    }

    #[test]
    fn finds_the_overhanging_part_of_a_wall() {
        // The layer below ends at x = 10; the wall runs on to x = 20.
        let support = Support::new(&vec![rect(0.0, 0.0, 10.0, 10.0)], 0.4);
        let wall = [point_mm(1.0, 5.0), point_mm(20.0, 5.0)];
        let runs = split(&wall, &support, 300);
        assert_eq!(runs.first().unwrap().0, 0);
        assert_eq!(runs.last().unwrap().0, IN_AIR);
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
