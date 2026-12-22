//! Cutting a mesh in two with a horizontal plane, like the cut tool of Orca
//! and Anycubic Slicer Next. Each half gets a flat cap where it was cut, so
//! both stay closed and print as solids.

use std::collections::{HashMap, HashSet};

use serde::Deserialize;

use crate::boolean::{BoolOp, BooleanError, boolean};
use crate::geometry::{Transform, Vec3};
use crate::mesh::{Mesh, MeshBuilder};
use crate::primitives::cylinder;

/// The two halves of a cut. A half is `None` when the plane misses the part
/// on that side.
#[derive(Debug, Clone)]
pub struct CutParts {
    pub below: Option<Mesh>,
    pub above: Option<Mesh>,
}

/// A mesh edge by its two vertex indices, smaller first.
type Edge = (u32, u32);

/// Vertices closer to the plane than this are nudged up, so no triangle
/// touches the plane only at a corner.
const ON_PLANE: f32 = 1e-5;

/// Cuts `mesh` at height `z`. The cap is filled for every closed outline the
/// plane crosses (holes included). Outlines broken by small gaps or by edges
/// that several faces share are joined up; a wide opening stays uncapped.
pub fn cut_at_z(mesh: &Mesh, z: f32) -> CutParts {
    let side: Vec<f32> = mesh
        .vertices
        .iter()
        .map(|v| {
            let d = v.z - z;
            if d.abs() < ON_PLANE { ON_PLANE } else { d }
        })
        .collect();
    let mut below = MeshBuilder::with_capacity(mesh.triangles.len());
    let mut above = MeshBuilder::with_capacity(mesh.triangles.len());
    // Where each crossing edge meets the plane, worked out once per edge so
    // the two triangles sharing it get the very same point.
    let mut crossing: HashMap<Edge, Vec3> = HashMap::new();
    let mut point = |a: u32, b: u32| -> Vec3 {
        let key = (a.min(b), a.max(b));
        *crossing.entry(key).or_insert_with(|| {
            let (p, q) = (mesh.vertices[key.0 as usize], mesh.vertices[key.1 as usize]);
            let (dp, dq) = (side[key.0 as usize], side[key.1 as usize]);
            let t = dp / (dp - dq);
            Vec3::new(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t, z)
        })
    };
    // Cut outline pieces, with the solid on their left seen from above.
    let mut links: Vec<[Vec3; 2]> = Vec::new();

    let add = |half: &mut MeshBuilder, [a, b, c]: [Vec3; 3]| {
        // A corner right by the plane rounds onto it and leaves a triangle
        // folded flat, which closes nothing.
        if a != b && b != c && c != a {
            half.triangle(a, b, c);
        }
    };

    for &[a, b, c] in &mesh.triangles {
        let ids = [a, b, c];
        let up = ids.map(|i| side[i as usize] > 0.0);
        let count = up.iter().filter(|&&u| u).count();
        let v = |i: u32| mesh.vertices[i as usize];
        if count == 3 {
            add(&mut above, [v(a), v(b), v(c)]);
            continue;
        }
        if count == 0 {
            add(&mut below, [v(a), v(b), v(c)]);
            continue;
        }
        // Rotate so the lone vertex (the one on its own side) comes first,
        // keeping the winding.
        let lone_up = count == 1;
        let k = (0..3).find(|&k| up[k] == lone_up).expect("a lone vertex");
        let (l, m, n) = (ids[k], ids[(k + 1) % 3], ids[(k + 2) % 3]);
        let (pm, pn) = (point(l, m), point(l, n));
        let (lone, pair) = if lone_up {
            (&mut above, &mut below)
        } else {
            (&mut below, &mut above)
        };
        add(lone, [v(l), pm, pn]);
        add(pair, [pm, v(m), v(n)]);
        add(pair, [pm, v(n), pn]);
        links.push(if lone_up { [pm, pn] } else { [pn, pm] });
    }

    let loops = outline_loops(&links);
    cap(&mut below, &loops, true);
    cap(&mut above, &loops, false);
    // A part thinner than this is only the cap (the plane touched a flat face).
    let finish = |b: MeshBuilder| {
        Some(b.finish()).filter(|m| m.bounds().is_some_and(|bb| bb.size().z > 1e-3))
    };
    CutParts {
        below: finish(below),
        above: finish(above),
    }
}

/// How to cut, as the cut tool sets it.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CutOptions {
    /// Height of the plane where it crosses the part's middle, in mm.
    pub z: f32,
    /// Tilt of the plane around X and then Y, in degrees (0, 0 = horizontal).
    #[serde(default)]
    pub tilt_x: f32,
    #[serde(default)]
    pub tilt_y: f32,
    /// Turn the top half so its cut face rests on the bed.
    #[serde(default)]
    pub upper_on_cut: bool,
    /// Turn the bottom half over so its cut face rests on the bed.
    #[serde(default)]
    pub lower_on_cut: bool,
    #[serde(default)]
    pub connectors: Option<Connectors>,
}

/// Pins that line the two halves up when they are glued back (Orca's cut connectors).
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Connectors {
    pub kind: ConnectorKind,
    pub count: u32,
    pub diameter: f32,
    /// How far a pin goes into each half, in mm.
    pub depth: f32,
    /// Extra room in the holes, in mm, so the pins slide in.
    pub tolerance: f32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ConnectorKind {
    /// A pin on the bottom half and a hole in the top one.
    Plug,
    /// Holes in both halves and loose pins printed apart.
    Dowel,
}

/// The halves after a cut, and the loose pins for dowel connectors.
#[derive(Debug, Clone)]
pub struct CutResult {
    pub below: Mesh,
    pub above: Mesh,
    pub dowels: Vec<Mesh>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CutError {
    #[error("the plane misses the part")]
    Missed,
    #[error("the connectors don't fit on the cut face")]
    ConnectorsDontFit,
    #[error(transparent)]
    Boolean(#[from] BooleanError),
}

/// Rotation that takes +Z to the plane's normal: around X by `tx`, then around Y by `ty`.
fn tilt(tx: f32, ty: f32) -> [[f32; 3]; 3] {
    let (sx, cx) = tx.to_radians().sin_cos();
    let (sy, cy) = ty.to_radians().sin_cos();
    // Ry · Rx
    [
        [cy, sy * sx, sy * cx],
        [0.0, cx, -sx],
        [-sy, cy * sx, cy * cx],
    ]
}

/// Cuts a mesh (in plate coordinates) with a plane, maybe tilted, through the
/// middle of the part at height `z`, and adds connectors to the cut faces.
pub fn cut_with(mesh: &Mesh, opts: &CutOptions) -> Result<CutResult, CutError> {
    let bounds = mesh.bounds().ok_or(CutError::Missed)?;
    let c = bounds.center();
    let r = tilt(opts.tilt_x, opts.tilt_y);
    // Plate → cut frame: the plane becomes Z = 0 (rotate by Rᵀ around the plane's center).
    let origin = Vec3::new(c.x, c.y, opts.z);
    let row = |i: usize| {
        let (a, b, c) = (r[0][i], r[1][i], r[2][i]);
        [a, b, c, -(a * origin.x + b * origin.y + c * origin.z)]
    };
    let to_frame = Transform {
        m: [row(0), row(1), row(2)],
    };
    let from_frame = to_frame.inverse().ok_or(CutError::Missed)?;
    let framed = mesh.transformed(&to_frame);
    let parts = cut_at_z(&framed, 0.0);
    let (Some(mut below), Some(mut above)) = (parts.below, parts.above) else {
        return Err(CutError::Missed);
    };
    let mut dowels = Vec::new();
    if let Some(k) = opts.connectors.filter(|k| k.count > 0) {
        let radius = k.diameter / 2.0;
        let spots = connector_spots(&framed, k.count as usize, radius + k.tolerance);
        if spots.len() < k.count as usize {
            return Err(CutError::ConnectorsDontFit);
        }
        let hole_r = radius + k.tolerance;
        let hole_d = k.depth + k.tolerance;
        // Cylinders poke 0.5 mm past the cut face so the boolean never meets a face exactly.
        let at = |m: Mesh, x: f32, y: f32, z: f32| {
            m.transformed(&Transform {
                m: [[1.0, 0.0, 0.0, x], [0.0, 1.0, 0.0, y], [0.0, 0.0, 1.0, z]],
            })
        };
        for &(x, y) in &spots {
            let up_hole = at(cylinder(hole_r, hole_d + 0.5, 48), x, y, -0.5);
            above = boolean(&above, &up_hole, BoolOp::Subtract)?;
            match k.kind {
                ConnectorKind::Plug => {
                    let pin = at(cylinder(radius, k.depth + 0.5, 48), x, y, -0.5);
                    below = boolean(&below, &pin, BoolOp::Union)?;
                }
                ConnectorKind::Dowel => {
                    let down_hole = at(cylinder(hole_r, hole_d + 0.5, 48), x, y, -hole_d);
                    below = boolean(&below, &down_hole, BoolOp::Subtract)?;
                    dowels.push(cylinder(radius, 2.0 * k.depth, 48));
                }
            }
        }
    }
    // Half a turn around X: the face that pointed up now points down.
    let flip = Transform {
        m: [
            [1.0, 0.0, 0.0, 0.0],
            [0.0, -1.0, 0.0, 0.0],
            [0.0, 0.0, -1.0, 0.0],
        ],
    };
    let below = if opts.lower_on_cut {
        below.transformed(&flip)
    } else {
        below.transformed(&from_frame)
    };
    // In the cut frame the top half already sits on its cut face.
    let above = if opts.upper_on_cut {
        above
    } else {
        above.transformed(&from_frame)
    };
    Ok(CutResult {
        below,
        above,
        dowels,
    })
}

/// Where connectors of radius `r` go on the cut face (the mesh's section at
/// Z = 0): the point deepest inside the face first, then each next one as far
/// from the others as it can be. A spot keeps a wall of at least `r` around it.
fn connector_spots(mesh: &Mesh, count: usize, r: f32) -> Vec<(f32, f32)> {
    // The section as segments.
    let mut segs: Vec<[(f32, f32); 2]> = Vec::new();
    for t in &mesh.triangles {
        let p = t.map(|i| mesh.vertices[i as usize]);
        let mut pts = Vec::with_capacity(2);
        for k in 0..3 {
            let (a, b) = (p[k], p[(k + 1) % 3]);
            if (a.z > 0.0) != (b.z > 0.0) {
                let s = a.z / (a.z - b.z);
                pts.push((a.x + (b.x - a.x) * s, a.y + (b.y - a.y) * s));
            }
        }
        if pts.len() == 2 {
            segs.push([pts[0], pts[1]]);
        }
    }
    if segs.is_empty() {
        return Vec::new();
    }
    let (mut x0, mut y0, mut x1, mut y1) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
    for &[a, b] in &segs {
        for (x, y) in [a, b] {
            (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x), y1.max(y));
        }
    }
    let inside = |x: f32, y: f32| {
        segs.iter()
            .filter(|[a, b]| {
                (a.1 > y) != (b.1 > y) && x < (b.0 - a.0) * (y - a.1) / (b.1 - a.1) + a.0
            })
            .count()
            % 2
            == 1
    };
    let edge_dist = |x: f32, y: f32| {
        segs.iter()
            .map(|&[a, b]| {
                let (dx, dy) = (b.0 - a.0, b.1 - a.1);
                let len2 = dx * dx + dy * dy;
                let t = if len2 > 0.0 {
                    (((x - a.0) * dx + (y - a.1) * dy) / len2).clamp(0.0, 1.0)
                } else {
                    0.0
                };
                ((x - a.0 - t * dx).powi(2) + (y - a.1 - t * dy).powi(2)).sqrt()
            })
            .fold(f32::MAX, f32::min)
    };
    let step = ((x1 - x0).max(y1 - y0) / 60.0).max(0.2);
    let wall = 2.0 * r;
    let mut candidates: Vec<(f32, f32, f32)> = Vec::new();
    let mut y = y0 + step / 2.0;
    while y < y1 {
        let mut x = x0 + step / 2.0;
        while x < x1 {
            if inside(x, y) {
                let d = edge_dist(x, y);
                if d >= wall {
                    candidates.push((x, y, d));
                }
            }
            x += step;
        }
        y += step;
    }
    let mut chosen: Vec<(f32, f32)> = Vec::new();
    let Some(first) = candidates
        .iter()
        .copied()
        .max_by(|a, b| a.2.total_cmp(&b.2))
    else {
        return chosen;
    };
    chosen.push((first.0, first.1));
    while chosen.len() < count {
        let far = |c: &(f32, f32, f32)| {
            chosen
                .iter()
                .map(|&(x, y)| ((c.0 - x).powi(2) + (c.1 - y).powi(2)).sqrt())
                .fold(f32::MAX, f32::min)
        };
        let Some(next) = candidates.iter().max_by(|a, b| far(a).total_cmp(&far(b))) else {
            break;
        };
        // Two holes need a wall between them too.
        if far(next) < 2.0 * r + wall {
            break;
        }
        chosen.push((next.0, next.1));
    }
    chosen
}

/// Widest break in an outline that is joined with a straight line, in mm.
const MAX_GAP: f32 = 2.0;

/// Chains the outline pieces into closed loops of points, following their
/// direction. Where several loops touch, each one comes out on its own.
/// Loose ends (a damaged mesh) are joined to the nearest one.
fn outline_loops(links: &[[Vec3; 2]]) -> Vec<Vec<Vec3>> {
    let mut points: Vec<Vec3> = Vec::new();
    let mut index: HashMap<[u32; 2], usize> = HashMap::new();
    let mut outs: Vec<Vec<usize>> = Vec::new();
    let mut balance: Vec<i32> = Vec::new();
    for link in links {
        let [from, to] = link.map(|v| {
            // Adding 0.0 turns -0.0 into 0.0, so both are one point.
            *index
                .entry([(v.x + 0.0).to_bits(), (v.y + 0.0).to_bits()])
                .or_insert_with(|| {
                    points.push(v);
                    outs.push(Vec::new());
                    balance.push(0);
                    points.len() - 1
                })
        });
        if from != to {
            outs[from].push(to);
            balance[from] += 1;
            balance[to] -= 1;
        }
    }
    let mut loops: Vec<Vec<usize>> = Vec::new();
    let mut open: Vec<Vec<usize>> = Vec::new();
    // Where the current walk has each point.
    let mut at: Vec<Option<usize>> = vec![None; points.len()];
    let loose = (0..points.len()).filter(|&i| balance[i] > 0);
    for start in loose.chain(0..points.len()).collect::<Vec<_>>() {
        while !outs[start].is_empty() {
            let mut path = vec![start];
            at[start] = Some(0);
            let mut current = start;
            while let Some(next) = outs[current].pop() {
                if let Some(i) = at[next] {
                    let closed = path.split_off(i + 1);
                    for &p in &closed {
                        at[p] = None;
                    }
                    if closed.len() >= 2 {
                        loops.push(std::iter::once(next).chain(closed).collect());
                    }
                } else {
                    at[next] = Some(path.len());
                    path.push(next);
                }
                current = next;
            }
            for &p in &path {
                at[p] = None;
            }
            if path.len() > 1 {
                open.push(path);
            }
        }
    }
    while let Some(mut chain) = open.pop() {
        loop {
            let end = points[chain[chain.len() - 1]];
            let gap = |start: usize| {
                let p = points[start];
                (p.x - end.x).hypot(p.y - end.y)
            };
            let own = gap(chain[0]);
            let near = (0..open.len())
                .map(|i| (i, gap(open[i][0])))
                .min_by(|a, b| a.1.total_cmp(&b.1))
                .filter(|&(_, d)| d < own && d <= MAX_GAP);
            if let Some((i, _)) = near {
                chain.extend(open.swap_remove(i));
                continue;
            }
            if own <= MAX_GAP && chain.len() >= 3 {
                loops.push(chain);
            }
            break;
        }
    }
    loops
        .into_iter()
        .map(|l| l.into_iter().map(|i| points[i]).collect())
        .collect()
}

/// Signed area in XY (positive = counter-clockwise from above).
fn area(points: &[Vec3]) -> f64 {
    let n = points.len();
    (0..n)
        .map(|i| {
            let (a, b) = (points[i], points[(i + 1) % n]);
            f64::from(a.x) * f64::from(b.y) - f64::from(b.x) * f64::from(a.y)
        })
        .sum::<f64>()
        / 2.0
}

fn contains(poly: &[Vec3], p: Vec3) -> bool {
    let mut inside = false;
    let n = poly.len();
    for i in 0..n {
        let (a, b) = (poly[i], poly[(i + n - 1) % n]);
        if (a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x {
            inside = !inside;
        }
    }
    inside
}

/// Whether most of `inner` lies inside `outer`, so touching at a corner
/// doesn't decide it.
fn holds(outer: &[Vec3], inner: &[Vec3]) -> bool {
    let step = (inner.len() / 7).max(1);
    let (mut total, mut within) = (0, 0);
    for i in (0..inner.len()).step_by(step) {
        let (a, b) = (inner[i], inner[(i + 1) % inner.len()]);
        total += 1;
        within += usize::from(contains(outer, (a + b) * 0.5));
    }
    within * 2 > total
}

/// Fills the cut outlines. Counter-clockwise loops are solid and clockwise
/// ones are holes in the smallest loop around them, so shells that sit inside
/// one another each get their own cap. The cap faces up on the part below and
/// down on the part above.
fn cap(builder: &mut MeshBuilder, loops: &[Vec<Vec3>], facing_up: bool) {
    let areas: Vec<f64> = loops.iter().map(|l| area(l)).collect();
    let mut holes: Vec<Vec<usize>> = vec![Vec::new(); loops.len()];
    let mut own: Vec<usize> = Vec::new();
    for (i, l) in loops.iter().enumerate() {
        let parent = (0..loops.len())
            .filter(|&j| areas[i] < 0.0 && areas[j] > -areas[i] && holds(&loops[j], l))
            .min_by(|&a, &b| areas[a].total_cmp(&areas[b]));
        match parent {
            Some(j) => holes[j].push(i),
            None => own.push(i),
        }
    }
    for i in own {
        let mut points = loops[i].clone();
        let mut hole_starts = Vec::with_capacity(holes[i].len());
        for &h in &holes[i] {
            hole_starts.push(points.len());
            points.extend_from_slice(&loops[h]);
        }
        // A clockwise loop with nothing around it is a shell turned inside out.
        let up = facing_up == (areas[i] > 0.0);
        for [a, b, c] in fill(&points, &hole_starts) {
            let (a, b, c) = (points[a], points[b], points[c]);
            if up {
                builder.triangle(a, b, c);
            } else {
                builder.triangle(a, c, b);
            }
        }
    }
}

/// Counter-clockwise triangles over an outline (and its holes) that use every
/// one of its points, so the cap meets the sides with no crack.
fn fill(points: &[Vec3], hole_starts: &[usize]) -> Vec<[usize; 3]> {
    let flat: Vec<f64> = points
        .iter()
        .flat_map(|p| [f64::from(p.x), f64::from(p.y)])
        .collect();
    let Ok(ids) = earcutr::earcut(&flat, hole_starts, 2) else {
        return Vec::new();
    };
    let mut tris: Vec<[usize; 3]> = ids.as_chunks::<3>().0.to_vec();
    let turn: f64 = tris.iter().map(|t| area(&t.map(|i| points[i]))).sum();
    if turn < 0.0 {
        for t in &mut tris {
            t.swap(1, 2);
        }
    }
    // Earcut leaves out points in the middle of a straight run. Find the
    // edges that jump over them and split their triangles there.
    let mut ring_next: Vec<usize> = (1..=points.len()).collect();
    let mut ring_prev: Vec<usize> = (0..points.len()).map(|i| i.wrapping_sub(1)).collect();
    let mut from = 0;
    for &to in hole_starts.iter().chain(std::iter::once(&points.len())) {
        ring_next[to - 1] = from;
        ring_prev[from] = to - 1;
        from = to;
    }
    // The filled side is on the left of every ring, or of none.
    let outer = &points[..hole_starts.first().copied().unwrap_or(points.len())];
    let next = if area(outer) > 0.0 {
        ring_next
    } else {
        ring_prev
    };
    let sides: HashSet<(usize, usize)> = tris
        .iter()
        .flat_map(|&[a, b, c]| [(a, b), (b, c), (c, a)])
        .collect();
    let jumps = |a: usize, b: usize| next[a] != b && !sides.contains(&(b, a));
    let mut done = Vec::with_capacity(tris.len());
    let mut edges_done: HashSet<(usize, usize)> = HashSet::new();
    while let Some(t) = tris.pop() {
        let jump = (0..3)
            .map(|k| [t[k], t[(k + 1) % 3], t[(k + 2) % 3]])
            .find(|&[a, b, _]| {
                sides.contains(&(a, b)) && jumps(a, b) && !edges_done.contains(&(a, b))
            });
        let Some([a, b, c]) = jump else {
            done.push(t);
            continue;
        };
        edges_done.insert((a, b));
        let mut run = vec![a];
        let mut at = next[a];
        while at != b && run.len() <= points.len() && on_segment(points[a], points[b], points[at]) {
            run.push(at);
            at = next[at];
        }
        if at != b {
            done.push(t);
            continue;
        }
        run.push(b);
        tris.extend(run.windows(2).map(|w| [w[0], w[1], c]));
    }
    patch(&mut done, &next);
    done
}

/// Adds the slivers earcut drops now and then next to a hole: every ring
/// edge, and every edge inside, ends up with a triangle on its side.
fn patch(tris: &mut Vec<[usize; 3]>, next: &[usize]) {
    let sides: HashSet<(usize, usize)> = tris
        .iter()
        .flat_map(|&[a, b, c]| [(a, b), (b, c), (c, a)])
        .collect();
    // Edges a triangle is still missing on, by where they start.
    let mut wanted: HashMap<usize, Vec<usize>> = HashMap::new();
    for &(a, b) in &sides {
        if next[a] != b && !sides.contains(&(b, a)) {
            wanted.entry(b).or_default().push(a);
        }
    }
    if wanted.is_empty() {
        return;
    }
    for (a, &b) in next.iter().enumerate() {
        if !sides.contains(&(a, b)) {
            wanted.entry(a).or_default().push(b);
        }
    }
    let mut starts: Vec<usize> = wanted.keys().copied().collect();
    starts.sort_unstable();
    for start in starts {
        while let Some(mut at) = wanted.get_mut(&start).and_then(Vec::pop) {
            let mut before = at;
            while let Some(to) = wanted.get_mut(&at).and_then(Vec::pop) {
                if before != at {
                    tris.push([start, before, at]);
                }
                if to == start {
                    break;
                }
                before = at;
                at = to;
            }
        }
    }
}

/// Whether `p` sits on the way from `a` to `b`, within a hair.
fn on_segment(a: Vec3, b: Vec3, p: Vec3) -> bool {
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    let len = dx.hypot(dy);
    if len == 0.0 {
        return (p.x - a.x).hypot(p.y - a.y) < 1e-3;
    }
    let along = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len;
    let off = ((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
    off.abs() < 1e-3 && along > -1e-3 && along < len + 1e-3
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geometry::Transform;
    use crate::mesh::tests::cube;
    use approx::assert_relative_eq;

    #[test]
    fn cuts_a_cube_into_two_closed_boxes() {
        let cube = cube(10.0);
        let parts = cut_at_z(&cube, 4.0);
        let below = parts.below.unwrap().report();
        let above = parts.above.unwrap().report();
        assert!(below.is_watertight, "{below:?}");
        assert!(above.is_watertight, "{above:?}");
        assert!(!below.is_inverted && !above.is_inverted);
        assert_relative_eq!(below.volume_mm3, 400.0, epsilon = 1e-3);
        assert_relative_eq!(above.volume_mm3, 600.0, epsilon = 1e-3);
        assert_relative_eq!(below.bounds.max.z, 4.0);
        assert_relative_eq!(above.bounds.min.z, 4.0);
    }

    fn opts(z: f32) -> CutOptions {
        CutOptions {
            z,
            tilt_x: 0.0,
            tilt_y: 0.0,
            upper_on_cut: false,
            lower_on_cut: false,
            connectors: None,
        }
    }

    #[test]
    fn a_tilted_cut_keeps_the_volume() {
        let cube = cube(20.0);
        let parts = cut_with(
            &cube,
            &CutOptions {
                tilt_x: 30.0,
                ..opts(10.0)
            },
        )
        .unwrap();
        let (b, a) = (parts.below.report(), parts.above.report());
        assert!(b.is_watertight && a.is_watertight);
        assert_relative_eq!(b.volume_mm3 + a.volume_mm3, 8000.0, epsilon = 1.0);
        // Through the middle, so the halves are the same size.
        assert_relative_eq!(b.volume_mm3, 4000.0, epsilon = 1.0);
        // On its cut face, the top half rests flat: its lowest face is the cap.
        let laid = cut_with(
            &cube,
            &CutOptions {
                tilt_x: 30.0,
                upper_on_cut: true,
                ..opts(10.0)
            },
        )
        .unwrap();
        assert_relative_eq!(laid.above.report().bounds.min.z, 0.0, epsilon = 1e-3);
    }

    #[test]
    fn plug_connectors_move_material_from_top_to_bottom() {
        let cube = cube(30.0);
        let k = Connectors {
            kind: ConnectorKind::Plug,
            count: 2,
            diameter: 5.0,
            depth: 4.0,
            tolerance: 0.2,
        };
        let parts = cut_with(
            &cube,
            &CutOptions {
                connectors: Some(k),
                ..opts(15.0)
            },
        )
        .unwrap();
        let pin = std::f64::consts::PI * 2.5 * 2.5 * 4.0;
        let (b, a) = (parts.below.report(), parts.above.report());
        assert!(b.is_watertight && a.is_watertight, "{b:?} {a:?}");
        assert!(
            (b.volume_mm3 - (13500.0 + 2.0 * pin)).abs() < 5.0,
            "{}",
            b.volume_mm3
        );
        assert!(a.volume_mm3 < 13500.0 - 2.0 * pin, "{}", a.volume_mm3);
        assert!(parts.dowels.is_empty());
    }

    #[test]
    fn dowel_connectors_come_as_loose_pins() {
        let cube = cube(30.0);
        let k = Connectors {
            kind: ConnectorKind::Dowel,
            count: 3,
            diameter: 4.0,
            depth: 5.0,
            tolerance: 0.2,
        };
        let parts = cut_with(
            &cube,
            &CutOptions {
                connectors: Some(k),
                ..opts(15.0)
            },
        )
        .unwrap();
        assert_eq!(parts.dowels.len(), 3);
        assert!(parts.below.report().volume_mm3 < 13500.0);
        let too_many = Connectors { count: 400, ..k };
        assert_eq!(
            cut_with(
                &cube,
                &CutOptions {
                    connectors: Some(too_many),
                    ..opts(15.0)
                }
            )
            .err(),
            Some(CutError::ConnectorsDontFit)
        );
    }

    #[test]
    fn keeps_holes_in_the_cap() {
        // A 20 mm cube with a 10 mm cube hollow inside (inner faces point in).
        let mut hollow = cube(20.0);
        let mut inner = cube(10.0).transformed(&Transform {
            m: [
                [1.0, 0.0, 0.0, 5.0],
                [0.0, 1.0, 0.0, 5.0],
                [0.0, 0.0, 1.0, 5.0],
            ],
        });
        for t in &mut inner.triangles {
            t.swap(1, 2);
        }
        hollow.append(&inner);
        let parts = cut_at_z(&hollow, 10.0);
        let below = parts.below.unwrap().report();
        assert!(below.is_watertight, "{below:?}");
        assert_relative_eq!(
            below.volume_mm3,
            20.0 * 20.0 * 10.0 - 10.0 * 10.0 * 5.0,
            epsilon = 1e-2
        );
    }

    #[test]
    fn shells_that_overlap_each_get_a_cap() {
        // A small block sunk into a big one, both solid.
        let mut both = cube(20.0);
        both.append(&cube(5.0).transformed(&Transform {
            m: [
                [1.0, 0.0, 0.0, 5.0],
                [0.0, 1.0, 0.0, 5.0],
                [0.0, 0.0, 1.0, 5.0],
            ],
        }));
        let parts = cut_at_z(&both, 7.0);
        for half in [parts.below.unwrap(), parts.above.unwrap()] {
            assert!(half.report().is_watertight, "{:?}", half.report());
        }
    }

    #[test]
    fn blocks_that_share_an_edge_are_capped() {
        let mut both = cube(10.0);
        both.append(&cube(10.0).transformed(&Transform {
            m: [
                [1.0, 0.0, 0.0, 10.0],
                [0.0, 1.0, 0.0, 10.0],
                [0.0, 0.0, 1.0, 0.0],
            ],
        }));
        // One shared edge, so four faces meet on it.
        let mut b = MeshBuilder::with_capacity(24);
        for t in &both.triangles {
            let [p, q, r] = t.map(|i| both.vertices[i as usize]);
            b.triangle(p, q, r);
        }
        let parts = cut_at_z(&b.finish(), 4.0);
        let (below, above) = (parts.below.unwrap().report(), parts.above.unwrap().report());
        assert_eq!((below.open_edges, above.open_edges), (0, 0));
        assert_relative_eq!(below.volume_mm3, 800.0, epsilon = 1e-2);
        assert_relative_eq!(above.volume_mm3, 1200.0, epsilon = 1e-2);
    }

    #[test]
    fn a_missing_face_does_not_lose_the_cap() {
        let mut torn = crate::primitives::Primitive::Cylinder.mesh(20.0);
        let mid = |m: &Mesh, t: &[u32; 3]| {
            let z = t.map(|i| m.vertices[i as usize].z);
            z.iter().any(|&v| v > 8.0) && z.iter().any(|&v| v < 7.0)
        };
        let gone = torn.triangles.iter().position(|t| mid(&torn, t)).unwrap();
        torn.triangles.remove(gone);
        let whole = torn.report().volume_mm3;
        let parts = cut_at_z(&torn, 7.5);
        let (below, above) = (parts.below.unwrap().report(), parts.above.unwrap().report());
        assert!(
            below.open_edges <= 4 && above.open_edges <= 4,
            "{below:?} {above:?}"
        );
        assert_relative_eq!(
            below.volume_mm3 + above.volume_mm3,
            whole,
            max_relative = 0.02
        );
    }

    #[test]
    fn a_plane_that_misses_leaves_one_part() {
        let cube = cube(10.0);
        let parts = cut_at_z(&cube, 15.0);
        assert!(parts.above.is_none());
        assert_eq!(parts.below.unwrap().triangle_count(), cube.triangle_count());
    }

    #[test]
    fn cuts_every_ready_made_shape_into_closed_parts() {
        use crate::primitives::Primitive;
        for kind in [
            Primitive::Cylinder,
            Primitive::Sphere,
            Primitive::Cone,
            Primitive::Torus,
        ] {
            let mesh = kind.mesh(20.0);
            let b = mesh.bounds().unwrap();
            let parts = cut_at_z(&mesh, b.min.z + b.size().z * 0.37);
            let (below, above) = (parts.below.unwrap().report(), parts.above.unwrap().report());
            assert!(
                below.is_watertight && above.is_watertight,
                "{kind:?}: {below:?} {above:?}"
            );
            assert_relative_eq!(
                below.volume_mm3 + above.volume_mm3,
                mesh.report().volume_mm3,
                max_relative = 1e-3
            );
        }
    }

    #[test]
    fn a_plane_on_the_top_face_leaves_no_sliver() {
        let parts = cut_at_z(&cube(10.0), 10.0);
        assert!(parts.above.is_none());
        assert!(parts.below.unwrap().report().is_watertight);
    }
}
