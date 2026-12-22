//! Joins sparse infill lines along the outline of their area.
//!
//! Two line ends that sit next to each other on the outline, with no other
//! end between them, are joined by printing along the outline when that
//! stretch is short enough. Shortest stretches are taken first, and a join
//! that would close a loop is skipped. An end left alone follows the outline
//! for a short anchor instead, so it does not stop loose in the air.
//! This is the idea of Orca's `infill_anchor`; the code is our own.

use crate::geom::{Contour, Point, Shape};
use crate::infill::{Line, OnOutline};

/// Gap kept between two anchors heading toward each other (µm).
const STUB_CLEARANCE: f64 = 400.0;

/// Joins `lines` (from [`crate::infill::lines`] on `shapes`) into polylines
/// and orders them from `start`. `anchor` and `anchor_max` are in µm.
/// `inner[k]`, when given, holds the points between line k's `a` and `b`
/// (curved infill); straight lines leave it empty.
pub fn connect(
    lines: Vec<Line>,
    inner: &[Vec<Point>],
    shapes: &[Shape],
    anchor: f64,
    anchor_max: f64,
    start: Point,
) -> Vec<Vec<Point>> {
    if lines.is_empty() {
        return Vec::new();
    }
    let contours: Vec<&Contour> = shapes.iter().flatten().collect();
    let mut rings: Vec<Option<Ring>> = (0..contours.len()).map(|_| None).collect();

    // Every line end, sorted along its contour. End 2k is line k's `a`.
    let mut ends: Vec<usize> = (0..lines.len() * 2).collect();
    let at = |e: usize| -> OnOutline {
        let l = &lines[e / 2];
        if e.is_multiple_of(2) { l.at_a } else { l.at_b }
    };
    ends.retain(|&e| at(e).contour != OnOutline::FREE.contour);
    ends.sort_unstable_by(|&x, &y| {
        let (p, q) = (at(x), at(y));
        p.contour.cmp(&q.contour).then(p.s.total_cmp(&q.s))
    });

    // Stretches between neighbouring ends, and the room around every end.
    let mut joins: Vec<(f64, usize, usize)> = Vec::new();
    let mut room = vec![(0.0f64, 0.0f64); lines.len() * 2]; // (back, forward)
    let mut i = 0;
    while i < ends.len() {
        let c = at(ends[i]).contour as usize;
        let mut j = i;
        while j < ends.len() && at(ends[j]).contour as usize == c {
            j += 1;
        }
        let ring = rings[c].get_or_insert_with(|| Ring::new(contours[c]));
        let group = &ends[i..j];
        let m = group.len();
        for k in 0..m {
            let (e, next) = (group[k], group[(k + 1) % m]);
            let mut gap = at(next).s - at(e).s;
            if gap <= 0.0 {
                gap += ring.length;
            }
            room[e].1 = gap;
            room[next].0 = gap;
            if m > 1 && gap <= anchor_max {
                joins.push((gap, e, next));
            }
        }
        i = j;
    }

    // Take the shortest joins first, never closing a loop.
    joins.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
    let mut chain: Vec<usize> = (0..lines.len()).collect();
    let mut partner: Vec<Option<(usize, bool)>> = vec![None; lines.len() * 2];
    for &(_, e, next) in &joins {
        if partner[e].is_some() || partner[next].is_some() {
            continue;
        }
        let (ra, rb) = (root(&mut chain, e / 2), root(&mut chain, next / 2));
        if ra == rb {
            continue;
        }
        chain[ra] = rb;
        // `true`: from `e` the stretch runs forward along the contour.
        partner[e] = Some((next, true));
        partner[next] = Some((e, false));
    }

    // Walk each chain from one of its free ends.
    let point_of = |e: usize| -> Point {
        let l = &lines[e / 2];
        if e.is_multiple_of(2) { l.a } else { l.b }
    };
    let stub = |e: usize, rings: &mut [Option<Ring>]| -> Vec<Point> {
        // Toward the side with more room, stopping short of its middle so
        // it never meets the neighbour's anchor.
        let (back, fwd) = room[e];
        let forward = fwd >= back;
        let len = anchor.min(0.5 * fwd.max(back) - STUB_CLEARANCE);
        if len < 1.0 {
            return Vec::new();
        }
        // Ends that stop inside have no room, so they never get here.
        let a = at(e);
        let ring = rings[a.contour as usize]
            .get_or_insert_with(|| Ring::new(contours[a.contour as usize]));
        ring.walk(a.s, len, forward)
    };
    let mut done = vec![false; lines.len()];
    let mut pieces: Vec<Vec<Point>> = Vec::new();
    for first in 0..lines.len() * 2 {
        if done[first / 2] || partner[first].is_some() {
            continue;
        }
        // The anchor before the first end is walked tip first.
        let mut path: Vec<Point> = stub(first, &mut rings);
        path.reverse();
        let mut e = first;
        loop {
            done[e / 2] = true;
            let other = e ^ 1;
            path.push(point_of(e));
            if let Some(mid) = inner.get(e / 2) {
                if e % 2 == 0 {
                    path.extend(mid.iter().copied());
                } else {
                    path.extend(mid.iter().rev().copied());
                }
            }
            path.push(point_of(other));
            match partner[other] {
                Some((next, forward)) => {
                    let a = at(other);
                    let ring = rings[a.contour as usize]
                        .get_or_insert_with(|| Ring::new(contours[a.contour as usize]));
                    let gap = if forward {
                        room[other].1
                    } else {
                        room[other].0
                    };
                    let mut bend = ring.walk(a.s, gap, forward);
                    bend.pop(); // that is the next line's own end
                    path.extend(bend);
                    e = next;
                }
                None => {
                    path.extend(stub(other, &mut rings));
                    break;
                }
            }
        }
        path.dedup();
        if path.len() >= 2 {
            pieces.push(path);
        }
    }
    order(pieces, start)
}

fn root(chain: &mut [usize], mut i: usize) -> usize {
    while chain[i] != i {
        chain[i] = chain[chain[i]];
        i = chain[i];
    }
    i
}

/// Nearest-neighbour order, flipping a piece when its far end is closer.
pub fn order(mut pieces: Vec<Vec<Point>>, start: Point) -> Vec<Vec<Point>> {
    let mut out = Vec::with_capacity(pieces.len());
    let mut pos = start;
    while !pieces.is_empty() {
        let mut best = (0, false, i64::MAX);
        for (k, p) in pieces.iter().enumerate() {
            let (a, b) = (p[0], p[p.len() - 1]);
            for (rev, end) in [(false, a), (true, b)] {
                let d = crate::geom::dist2(pos, end);
                if d < best.2 {
                    best = (k, rev, d);
                }
            }
        }
        let mut p = pieces.swap_remove(best.0);
        if best.1 {
            p.reverse();
        }
        pos = p[p.len() - 1];
        out.push(p);
    }
    out
}

/// A closed contour measured along its length.
struct Ring {
    points: Vec<Point>,
    /// Distance from the first point to point `i`; one extra entry for the
    /// whole length.
    along: Vec<f64>,
    length: f64,
}

impl Ring {
    fn new(c: &Contour) -> Self {
        let mut along = Vec::with_capacity(c.len() + 1);
        let mut d = 0.0;
        along.push(0.0);
        for i in 0..c.len() {
            d += (crate::geom::dist2(c[i], c[(i + 1) % c.len()]) as f64).sqrt();
            along.push(d);
        }
        Self {
            points: c.clone(),
            along,
            length: d,
        }
    }

    /// The corners passed while walking `len` from `s`, then the point
    /// where the walk stops.
    fn walk(&self, s: f64, len: f64, forward: bool) -> Vec<Point> {
        let n = self.points.len();
        let mut out = Vec::new();
        if n < 2 || self.length <= 0.0 {
            return out;
        }
        let s = s.rem_euclid(self.length);
        // Edge holding `s`: along[edge] <= s < along[edge + 1].
        let edge = self
            .along
            .partition_point(|&a| a <= s)
            .saturating_sub(1)
            .min(n - 1);
        let mut walked;
        if forward {
            let mut k = edge + 1;
            walked = self.along[k] - s;
            while walked < len && out.len() <= n {
                out.push(self.points[k % n]);
                k += 1;
                walked += self.along[(k - 1) % n + 1] - self.along[(k - 1) % n];
            }
        } else {
            let mut k = edge;
            walked = s - self.along[k];
            while walked < len && out.len() <= n {
                if walked > 0.0 {
                    out.push(self.points[k]);
                }
                let prev = (k + n - 1) % n;
                walked += self.along[prev + 1] - self.along[prev];
                k = prev;
            }
        }
        out.push(self.point_at(if forward { s + len } else { s - len }));
        out
    }

    fn point_at(&self, s: f64) -> Point {
        let n = self.points.len();
        let s = s.rem_euclid(self.length);
        let edge = self
            .along
            .partition_point(|&a| a <= s)
            .saturating_sub(1)
            .min(n - 1);
        let (a, b) = (self.points[edge], self.points[(edge + 1) % n]);
        let seg = self.along[edge + 1] - self.along[edge];
        let t = if seg > 0.0 {
            (s - self.along[edge]) / seg
        } else {
            0.0
        };
        Point::new(
            a.x + (f64::from(b.x - a.x) * t).round() as i32,
            a.y + (f64::from(b.y - a.y) * t).round() as i32,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::{point_mm, rect, to_units};
    use crate::infill;

    fn length(p: &[Point]) -> f64 {
        p.windows(2)
            .map(|w| (crate::geom::dist2(w[0], w[1]) as f64).sqrt())
            .sum()
    }

    #[test]
    fn walks_around_corners() {
        let sq = rect(0.0, 0.0, 10.0, 10.0).remove(0);
        let ring = Ring::new(&sq);
        let total = ring.length;
        assert!((total - 40_000.0).abs() < 1.0);
        // From 5 mm along the first edge, 10 mm on: one corner, then 5 mm.
        let fwd = ring.walk(5_000.0, 10_000.0, true);
        assert_eq!(fwd.len(), 2);
        let back = ring.walk(5_000.0, 10_000.0, false);
        assert_eq!(back.len(), 2);
    }

    #[test]
    fn joins_lines_along_the_outline() {
        let sq = vec![rect(0.0, 0.0, 10.0, 10.0)];
        let l = infill::lines(&sq, 0.0, to_units(2.0), 0, 0);
        let n = l.len();
        let paths = connect(l, &[], &sq, 1_800.0, 20_000.0, point_mm(0.0, 0.0));
        // One zig-zag through all rows, joined along the sides.
        assert_eq!(paths.len(), 1);
        assert!(paths[0].len() >= 2 * n);
        let straight = n as f64 * 10_000.0;
        assert!(length(&paths[0]) > straight + 7_000.0);
    }

    #[test]
    fn a_lone_line_gets_anchors() {
        let sq = vec![rect(0.0, 0.3, 10.0, 1.0)];
        let l = infill::lines(&sq, 0.0, to_units(0.6), 0, 0);
        assert_eq!(l.len(), 1);
        let paths = connect(l, &[], &sq, 1_800.0, 0.0, point_mm(0.0, 0.0));
        assert_eq!(paths.len(), 1);
        assert!(length(&paths[0]) > 10_000.0 + 1_000.0);
    }
}
