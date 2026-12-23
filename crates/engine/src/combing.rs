//! Travels that go around walls (`reduce_crossing_wall`): where a straight
//! travel would cross an outer wall, it follows the inside of that wall from
//! where it meets it to where it leaves it, the shorter way round. Oozing
//! then lands inside the part instead of as strings on its surface.

use crate::geom::{self, Shapes};
use crate::toolpath::{Path, Role};

/// The walls to stay inside of on one layer, as loops in mm.
pub struct Walls {
    loops: Vec<Ring>,
    /// Ends of a travel this close outside a ring (mm) count as on it.
    near: f64,
}

struct Ring {
    points: Vec<(f64, f64)>,
    /// Distance along the ring to each point; the last entry is the length.
    along: Vec<f64>,
    min: (f64, f64),
    max: (f64, f64),
}

impl Walls {
    /// From the outer walls of a layer, moved one line inside them.
    pub fn new(paths: &[Path]) -> Self {
        let mut width = 0.0f64;
        // An outer wall may come in pieces (overhang runs, a scarf) and stop
        // short of its start (seam gap): pieces that follow on are joined,
        // and a loop whose ends are close counts as closed.
        let mut loops: Vec<geom::Contour> = Vec::new();
        let mut current: Vec<geom::Point> = Vec::new();
        let mut close = |current: &mut Vec<geom::Point>, width: f64| {
            let near = geom::to_units(width.max(0.2) * 3.0);
            if current.len() >= 4 {
                let (a, b) = (current[0], current[current.len() - 1]);
                if geom::dist2(a, b) <= i64::from(near) * i64::from(near) {
                    if a == b {
                        current.pop();
                    }
                    loops.push(std::mem::take(current));
                }
            }
            current.clear();
        };
        for p in paths {
            let outer =
                matches!(p.role, Role::OuterWall | Role::OverhangWall) && !p.points.is_empty();
            if outer && current.last() == p.points.first() {
                current.extend_from_slice(&p.points[1..]);
                continue;
            }
            close(&mut current, width);
            if outer {
                width = width.max(p.width);
                current = p.points.clone();
            }
        }
        close(&mut current, width);
        let inside: Shapes = geom::offset(
            &geom::shapes_even_odd(loops),
            -geom::to_units(width.max(0.2)),
        );
        let loops: Vec<Ring> = inside
            .iter()
            .flatten()
            .filter(|c| c.len() >= 3)
            .map(|c| {
                let mut points: Vec<(f64, f64)> = c
                    .iter()
                    .map(|p| (geom::to_mm(p.x), geom::to_mm(p.y)))
                    .collect();
                points.push(points[0]);
                let mut along = vec![0.0];
                for w in points.windows(2) {
                    let last = *along.last().expect("starts with 0");
                    along.push(last + dist(w[0], w[1]));
                }
                let min = points
                    .iter()
                    .fold((f64::MAX, f64::MAX), |m, p| (m.0.min(p.0), m.1.min(p.1)));
                let max = points
                    .iter()
                    .fold((f64::MIN, f64::MIN), |m, p| (m.0.max(p.0), m.1.max(p.1)));
                Ring {
                    points,
                    along,
                    min,
                    max,
                }
            })
            .collect();
        Self {
            loops,
            near: width.max(0.2) * 2.0,
        }
    }

    /// The corners to pass through from `a` to `b`, empty when the straight
    /// line crosses no wall or the way round is longer than `max_detour` mm
    /// more than the straight line (0 means any).
    pub fn route(&self, a: (f64, f64), b: (f64, f64), max_detour: f64) -> Vec<(f64, f64)> {
        let mut out = Vec::new();
        let direct = dist(a, b);
        if direct < 1e-6 {
            return out;
        }
        // Every pair of crossings with one ring: in at one, out at the next.
        let mut detours: Vec<(f64, Vec<(f64, f64)>)> = Vec::new();
        for ring in &self.loops {
            if a.0.max(b.0) < ring.min.0
                || a.0.min(b.0) > ring.max.0
                || a.1.max(b.1) < ring.min.1
                || a.1.min(b.1) > ring.max.1
            {
                continue;
            }
            let mut hits: Vec<(f64, usize, f64)> = Vec::new();
            for (k, w) in ring.points.windows(2).enumerate() {
                if let Some((t, u)) = cross(a, b, w[0], w[1]) {
                    hits.push((t, k, u));
                }
            }
            // A wall starts just outside the ring: such an end steps onto
            // the ring at its nearest spot, as if the travel met it there.
            let a_inside = self.inside(a);
            let mut stepped_on = false;
            for (end, t) in [(a, 0.0), (b, 1.0)] {
                if (t == 0.0 && a_inside) || (t == 1.0 && self.inside(b)) {
                    continue;
                }
                if let Some((k, u, d)) = ring.nearest(end)
                    && d <= self.near
                {
                    hits.push((t, k, u));
                    stepped_on |= t == 0.0;
                }
            }
            hits.sort_by(|x, y| x.0.total_cmp(&y.0));
            // From inside, each pair leaves the part and comes back; from
            // outside, the first crossing goes in and pairs start after it.
            let skip = usize::from(!a_inside && !stepped_on);
            let (pairs, _) = hits[skip.min(hits.len())..].as_chunks::<2>();
            for pair in pairs {
                let ((t, k0, u0), (_, k1, u1)) = (pair[0], pair[1]);
                detours.push((t, ring.walk((k0, u0), (k1, u1))));
            }
        }
        if detours.is_empty() {
            return out;
        }
        detours.sort_by(|x, y| x.0.total_cmp(&y.0));
        let mut last_t = -1.0;
        for (t, walk) in detours {
            // Rings nest or touch: a detour inside the last one is dropped.
            if t <= last_t {
                continue;
            }
            last_t = t;
            out.extend(walk);
        }
        let mut length = 0.0;
        let mut at = a;
        for &p in out.iter().chain(std::iter::once(&b)) {
            length += dist(at, p);
            at = p;
        }
        if max_detour > 0.0 && length - direct > max_detour {
            out.clear();
        }
        out
    }
}

impl Walls {
    /// Inside the part: within an odd number of rings.
    fn inside(&self, p: (f64, f64)) -> bool {
        self.loops.iter().filter(|r| r.contains(p)).count() % 2 == 1
    }
}

impl Ring {
    fn contains(&self, p: (f64, f64)) -> bool {
        let mut inside = false;
        for w in self.points.windows(2) {
            let (a, b) = (w[0], w[1]);
            if (a.1 > p.1) != (b.1 > p.1) && p.0 < a.0 + (b.0 - a.0) * (p.1 - a.1) / (b.1 - a.1) {
                inside = !inside;
            }
        }
        inside
    }

    /// Nearest spot of the ring to `p`: edge, share along it, distance.
    fn nearest(&self, p: (f64, f64)) -> Option<(usize, f64, f64)> {
        let mut best: Option<(usize, f64, f64)> = None;
        for (k, w) in self.points.windows(2).enumerate() {
            let (a, b) = (w[0], w[1]);
            let d = (b.0 - a.0, b.1 - a.1);
            let len2 = d.0 * d.0 + d.1 * d.1;
            if len2 < 1e-12 {
                continue;
            }
            let u = (((p.0 - a.0) * d.0 + (p.1 - a.1) * d.1) / len2).clamp(0.0, 0.999_999);
            let dist = dist(p, (a.0 + d.0 * u, a.1 + d.1 * u));
            if best.is_none_or(|(_, _, bd)| dist < bd) {
                best = Some((k, u, dist));
            }
        }
        best
    }

    /// Points along the ring from a spot on edge `from.0` (share `from.1`
    /// along it) to a spot on edge `to.0`, the shorter way, both spots
    /// included.
    fn walk(&self, from: (usize, f64), to: (usize, f64)) -> Vec<(f64, f64)> {
        let spot = |(k, u): (usize, f64)| {
            let (p, q) = (self.points[k], self.points[k + 1]);
            (
                (p.0 + (q.0 - p.0) * u, p.1 + (q.1 - p.1) * u),
                self.along[k] + (self.along[k + 1] - self.along[k]) * u,
            )
        };
        let (start, s0) = spot(from);
        let (end, s1) = spot(to);
        let total = *self.along.last().expect("ring has points");
        let forward = (s1 - s0).rem_euclid(total);
        let n = self.points.len() - 1;
        let ((k0, u0), (k1, u1)) = (from, to);
        let mut out = vec![start];
        if forward <= total - forward {
            let count = match k0 == k1 {
                true if u0 <= u1 => 0,
                true => n,
                false => (k1 + n - k0) % n,
            };
            out.extend((1..=count).map(|i| self.points[(k0 + i) % n]));
        } else {
            let count = match k0 == k1 {
                true if u0 >= u1 => 0,
                true => n,
                false => (k0 + n - k1) % n,
            };
            out.extend((0..count).map(|i| self.points[(k0 + n - i) % n]));
        }
        out.push(end);
        out.dedup();
        out
    }
}

fn dist(a: (f64, f64), b: (f64, f64)) -> f64 {
    (a.0 - b.0).hypot(a.1 - b.1)
}

/// Where segment `a`–`b` crosses `p`–`q`: shares along each.
fn cross(a: (f64, f64), b: (f64, f64), p: (f64, f64), q: (f64, f64)) -> Option<(f64, f64)> {
    let r = (b.0 - a.0, b.1 - a.1);
    let s = (q.0 - p.0, q.1 - p.1);
    let d = r.0 * s.1 - r.1 * s.0;
    if d.abs() < 1e-12 {
        return None;
    }
    let w = (p.0 - a.0, p.1 - a.1);
    let t = (w.0 * s.1 - w.1 * s.0) / d;
    let u = (w.0 * r.1 - w.1 * r.0) / d;
    ((0.0..=1.0).contains(&t) && (0.0..1.0).contains(&u)).then_some((t, u))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wall(points: &[(f64, f64)]) -> Path {
        let mut pts: Vec<geom::Point> = points.iter().map(|&(x, y)| geom::point_mm(x, y)).collect();
        pts.push(pts[0]);
        Path {
            role: Role::OuterWall,
            width: 0.4,
            points: pts,
            overhang: 0,
            widths: Vec::new(),
            object: 0,
            travel_inside: false,
            tool: None,
            region: 0,
            scarf_z: Vec::new(),
            scarf_flow: Vec::new(),
        }
    }

    #[test]
    fn a_travel_across_a_notch_goes_around_it() {
        // A U: the travel from one arm to the other would cross the gap.
        let u = wall(&[
            (0.0, 0.0),
            (30.0, 0.0),
            (30.0, 30.0),
            (20.0, 30.0),
            (20.0, 10.0),
            (10.0, 10.0),
            (10.0, 30.0),
            (0.0, 30.0),
        ]);
        let walls = Walls::new(&[u]);
        let way = walls.route((5.0, 25.0), (25.0, 25.0), 0.0);
        assert!(way.len() >= 4, "{way:?}");
        // It dips below the notch instead of crossing it.
        assert!(way.iter().all(|p| p.1 < 25.5));
        assert!(way.iter().any(|p| p.1 < 10.0));
        for p in &way {
            assert!(p.0 > 0.0 && p.0 < 30.0 && p.1 > 0.0 && p.1 < 30.0);
        }
        // A limit on the detour keeps the straight line.
        assert!(walls.route((5.0, 25.0), (25.0, 25.0), 5.0).is_empty());
    }

    #[test]
    fn a_travel_inside_one_part_stays_straight() {
        let square = wall(&[(0.0, 0.0), (20.0, 0.0), (20.0, 20.0), (0.0, 20.0)]);
        let walls = Walls::new(&[square]);
        assert!(walls.route((2.0, 2.0), (18.0, 17.0), 0.0).is_empty());
    }
}
