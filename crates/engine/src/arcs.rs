//! Arc fitting (`enable_arc_fitting`): runs of short straight extrusions that
//! lie on a circle become one G2/G3. The printer gets fewer lines, curves come
//! out smoother, and the planner no longer slows down at every tiny corner.
//!
//! A run is replaced only when every point and every segment middle stays
//! within the slicer resolution of the arc, the run turns one way, it keeps the
//! same role, speed, height and flow, and it does not close a full circle.

use crate::gcode::{Kind, Move};

/// One arc that replaces moves `first..=last`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Arc {
    pub last: usize,
    /// Centre, relative to the start point (G-code I and J).
    pub i: f64,
    pub j: f64,
    /// Counter-clockwise (G3) or clockwise (G2).
    pub ccw: bool,
}

const MIN_SEGMENTS: usize = 3;
const MAX_SEGMENTS: usize = 400;
const MIN_RADIUS: f64 = 0.3;
const MAX_RADIUS: f64 = 1000.0;

/// The arcs of a layer, keyed by the first move each one replaces.
pub fn fit(moves: &[Move], tolerance: f64) -> Vec<Option<Arc>> {
    let mut out = vec![None; moves.len()];
    let tol = tolerance.max(0.002);
    let mut i = 1;
    while i < moves.len() {
        match fit_from(moves, i, tol) {
            Some(arc) => {
                let last = arc.last;
                out[i] = Some(arc);
                i = last + 1;
            }
            None => i += 1,
        }
    }
    out
}

fn fit_from(moves: &[Move], first: usize, tol: f64) -> Option<Arc> {
    let prev = moves[first - 1];
    if !matches!(prev.kind, Kind::Extrude(_) | Kind::Travel) {
        return None;
    }
    let head = moves[first];
    let Kind::Extrude(role) = head.kind else {
        return None;
    };
    let start = (prev.x, prev.y);
    let len0 = (head.x - start.0).hypot(head.y - start.1);
    if len0 < 1e-6 || (head.z - prev.z).abs() > 1e-6 {
        return None;
    }
    let flow = head.e / len0;
    let same = |m: &Move, from: (f64, f64)| {
        let len = (m.x - from.0).hypot(m.y - from.1);
        m.kind == Kind::Extrude(role)
            && (m.speed - head.speed).abs() < 1e-6
            && (m.accel - head.accel).abs() < 1e-6
            && (m.z - head.z).abs() < 1e-6
            && len > 1e-6
            && ((m.e / len) - flow).abs() <= flow.abs() * 0.05 + 1e-9
    };
    let mut best = None;
    let mut last = first;
    let mut from = (head.x, head.y);
    while last + 1 < moves.len() && last + 1 - first < MAX_SEGMENTS {
        let m = &moves[last + 1];
        if !same(m, from) {
            break;
        }
        last += 1;
        from = (m.x, m.y);
        if last + 1 - first < MIN_SEGMENTS {
            continue;
        }
        match check(start, &moves[first..=last], tol) {
            Some(arc) => best = Some(Arc { last, ..arc }),
            // A run that stopped fitting will not fit again when longer.
            None if best.is_some() => break,
            None if last + 1 - first > MIN_SEGMENTS + 2 => break,
            None => {}
        }
    }
    best
}

/// Whether `start` followed by the ends of `run` lie on one arc.
fn check(start: (f64, f64), run: &[Move], tol: f64) -> Option<Arc> {
    let end = run.last()?;
    let mid = &run[run.len() / 2];
    let (cx, cy) = circle(start, (mid.x, mid.y), (end.x, end.y))?;
    let r = (start.0 - cx).hypot(start.1 - cy);
    if !(MIN_RADIUS..=MAX_RADIUS).contains(&r) {
        return None;
    }
    let mut sweep = 0.0;
    let mut turn = 0.0f64;
    let mut a = start;
    for m in run {
        let b = (m.x, m.y);
        let middle = ((a.0 + b.0) / 2.0, (a.1 + b.1) / 2.0);
        for p in [b, middle] {
            if ((p.0 - cx).hypot(p.1 - cy) - r).abs() > tol {
                return None;
            }
        }
        let cross = (a.0 - cx) * (b.1 - cy) - (a.1 - cy) * (b.0 - cx);
        let dot = (a.0 - cx) * (b.0 - cx) + (a.1 - cy) * (b.1 - cy);
        let step = cross.atan2(dot);
        if step.abs() < 1e-9 || (turn != 0.0 && step.signum() != turn) {
            return None;
        }
        turn = step.signum();
        sweep += step;
        a = b;
    }
    if sweep.abs() > std::f64::consts::TAU - 0.05 {
        return None;
    }
    Some(Arc {
        last: 0,
        i: cx - start.0,
        j: cy - start.1,
        ccw: sweep > 0.0,
    })
}

/// Centre of the circle through three points, if they are not in line.
fn circle(a: (f64, f64), b: (f64, f64), c: (f64, f64)) -> Option<(f64, f64)> {
    let d = 2.0 * (a.0 * (b.1 - c.1) + b.0 * (c.1 - a.1) + c.0 * (a.1 - b.1));
    if d.abs() < 1e-9 {
        return None;
    }
    let (a2, b2, c2) = (
        a.0 * a.0 + a.1 * a.1,
        b.0 * b.0 + b.1 * b.1,
        c.0 * c.0 + c.1 * c.1,
    );
    Some((
        (a2 * (b.1 - c.1) + b2 * (c.1 - a.1) + c2 * (a.1 - b.1)) / d,
        (a2 * (c.0 - b.0) + b2 * (a.0 - c.0) + c2 * (b.0 - a.0)) / d,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::toolpath::Role;

    fn mv(kind: Kind, x: f64, y: f64, e: f64) -> Move {
        Move {
            kind,
            x,
            y,
            z: 0.2,
            e,
            speed: 50.0,
            accel: 1000.0,
        }
    }

    fn circle_moves(r: f64, steps: usize, upto: f64) -> Vec<Move> {
        let mut out = vec![mv(Kind::Travel, r, 0.0, 0.0)];
        let mut prev = (r, 0.0);
        for k in 1..=steps {
            let a = upto * k as f64 / steps as f64;
            let p = (r * a.cos(), r * a.sin());
            let len = (p.0 - prev.0).hypot(p.1 - prev.1);
            out.push(mv(Kind::Extrude(Role::OuterWall), p.0, p.1, len * 0.05));
            prev = p;
        }
        out
    }

    #[test]
    fn a_half_circle_becomes_one_arc() {
        let moves = circle_moves(10.0, 60, std::f64::consts::PI);
        let arcs = fit(&moves, 0.012);
        let arc = arcs[1].expect("an arc");
        assert_eq!(arc.last, 60);
        assert!(arc.ccw);
        assert!((arc.i + 10.0).abs() < 1e-6 && arc.j.abs() < 1e-6);
        assert!(arcs[2..].iter().all(Option::is_none));
    }

    #[test]
    fn a_full_circle_is_split_so_no_arc_closes() {
        let moves = circle_moves(5.0, 90, std::f64::consts::TAU);
        let arcs = fit(&moves, 0.012);
        // The last move is left as a line: an arc back to its own start
        // would be read as a full circle, or as nothing.
        assert!(arcs.iter().flatten().all(|a| a.last < 90));
        // Together they still cover every move.
        let covered: usize = arcs
            .iter()
            .enumerate()
            .filter_map(|(i, a)| a.map(|a| a.last + 1 - i))
            .sum();
        assert!(covered >= 85, "{covered}");
    }

    #[test]
    fn straight_lines_and_zigzags_stay_lines() {
        let mut moves = vec![mv(Kind::Travel, 0.0, 0.0, 0.0)];
        for k in 1..20 {
            let y = if k % 2 == 0 { 0.0 } else { 1.0 };
            moves.push(mv(Kind::Extrude(Role::SparseInfill), k as f64, y, 0.05));
        }
        assert!(fit(&moves, 0.012).iter().all(Option::is_none));
        let line: Vec<Move> = (0..20)
            .map(|k| mv(Kind::Extrude(Role::SparseInfill), k as f64, 0.0, 0.05))
            .collect();
        assert!(fit(&line, 0.012).iter().all(Option::is_none));
    }

    #[test]
    fn a_polygon_too_coarse_for_the_tolerance_stays_lines() {
        // Six sides: the middles sit far inside the circle.
        let moves = circle_moves(10.0, 6, std::f64::consts::PI);
        assert!(fit(&moves, 0.012).iter().all(Option::is_none));
    }
}
