//! The middle lines of a thin area, with the width it has along them.
//!
//! The border is sampled and triangulated. Every triangle edge that crosses
//! the area is a chord from one side to the other, so the middles of the
//! chords, joined through the triangles, run down the centre of the area
//! (the "chordal axis"). It follows any shape: strips, rings, crossings,
//! letters and lattices with many holes.

use crate::geom::{self, Point, Shape};
use spade::{ConstrainedDelaunayTriangulation, Point2, Triangulation};
use std::collections::HashMap;

/// A middle line: its points and the local width at each, mm. Closed lines
/// repeat their first point.
pub type Line = (Vec<Point>, Vec<f64>);

/// Distance between border samples, µm.
const STEP: f64 = 250.0;
/// A side branch shorter than this many widths is a corner, not a branch.
const STUB: f64 = 0.8;

#[derive(Clone, Copy)]
struct Node {
    x: f64,
    y: f64,
    /// Local width, µm.
    w: f64,
}

impl Node {
    fn to(self, o: Self) -> f64 {
        (self.x - o.x).hypot(self.y - o.y)
    }
}

/// The border as segments, for the distances and the free ends.
struct Border {
    rings: Vec<Vec<(f64, f64)>>,
}

impl Border {
    fn new(area: &Shape) -> Self {
        let rings = area
            .iter()
            .filter(|c| c.len() >= 3)
            .map(|c| {
                let mut out: Vec<(f64, f64)> = Vec::new();
                for i in 0..c.len() {
                    let (a, b) = (c[i], c[(i + 1) % c.len()]);
                    let len = (geom::dist2(a, b) as f64).sqrt();
                    if len == 0.0 {
                        continue;
                    }
                    let k = (len / STEP).ceil().max(1.0) as usize;
                    for j in 0..k {
                        let t = j as f64 / k as f64;
                        out.push((
                            f64::from(a.x) + f64::from(b.x - a.x) * t,
                            f64::from(a.y) + f64::from(b.y - a.y) * t,
                        ));
                    }
                }
                out
            })
            .filter(|r| r.len() >= 3)
            .collect();
        Self { rings }
    }

    /// Distance from `p` to the border next to sample `i` of ring `r`.
    fn near(&self, (r, i): (u32, u32), p: (f64, f64)) -> f64 {
        let ring = &self.rings[r as usize];
        let (n, i) = (ring.len(), i as usize);
        let here = ring[i];
        to_segment(p, ring[(i + n - 1) % n], here).min(to_segment(p, here, ring[(i + 1) % n]))
    }

    /// How far from `p` the border is, going along `d` (a unit vector).
    fn ahead(&self, p: (f64, f64), d: (f64, f64)) -> Option<f64> {
        let mut best: Option<f64> = None;
        for ring in &self.rings {
            for i in 0..ring.len() {
                let (a, b) = (ring[i], ring[(i + 1) % ring.len()]);
                let (ex, ey) = (b.0 - a.0, b.1 - a.1);
                let det = ex * d.1 - ey * d.0;
                if det.abs() < 1e-9 {
                    continue;
                }
                let (fx, fy) = (a.0 - p.0, a.1 - p.1);
                let t = (ex * fy - ey * fx) / det;
                let u = (d.0 * fy - d.1 * fx) / det;
                if t >= 0.0 && (0.0..=1.0).contains(&u) && best.is_none_or(|b| t < b) {
                    best = Some(t);
                }
            }
        }
        best
    }

    fn contains(&self, p: (f64, f64)) -> bool {
        let mut inside = false;
        for ring in &self.rings {
            for i in 0..ring.len() {
                let (a, b) = (ring[i], ring[(i + 1) % ring.len()]);
                if (a.1 > p.1) != (b.1 > p.1) && p.0 < a.0 + (p.1 - a.1) / (b.1 - a.1) * (b.0 - a.0)
                {
                    inside = !inside;
                }
            }
        }
        inside
    }
}

fn to_segment(p: (f64, f64), a: (f64, f64), b: (f64, f64)) -> f64 {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let len2 = dx * dx + dy * dy;
    let t = if len2 > 0.0 {
        (((p.0 - a.0) * dx + (p.1 - a.1) * dy) / len2).clamp(0.0, 1.0)
    } else {
        0.0
    };
    (a.0 + dx * t - p.0).hypot(a.1 + dy * t - p.1)
}

/// The middle lines of `area`. Where lines meet, the straightest pair runs
/// through and the others stop at its edge.
pub fn middle_lines(area: &Shape) -> Vec<Line> {
    let border = Border::new(area);
    if border.rings.is_empty() {
        return Vec::new();
    }
    let mut graph = Graph::new(&border);
    graph.join_crossings();
    // Cutting one stub can leave a longer one behind, so look twice.
    for _ in 0..2 {
        if !graph.cut_stubs() {
            break;
        }
        graph.join_crossings();
    }
    graph.lines(&border)
}

#[derive(Default)]
struct Graph {
    nodes: Vec<Node>,
    links: Vec<Vec<usize>>,
}

impl Graph {
    fn new(border: &Border) -> Self {
        let mut mesh = ConstrainedDelaunayTriangulation::<Point2<f64>>::new();
        let mut sample: HashMap<usize, (u32, u32)> = HashMap::new();
        let mut whole = true;
        for (r, ring) in border.rings.iter().enumerate() {
            let mut handles = Vec::with_capacity(ring.len());
            for (i, &(x, y)) in ring.iter().enumerate() {
                let Ok(v) = mesh.insert(Point2::new(x, y)) else {
                    continue;
                };
                sample.entry(v.index()).or_insert((r as u32, i as u32));
                handles.push(v);
            }
            for i in 0..handles.len() {
                let (a, b) = (handles[i], handles[(i + 1) % handles.len()]);
                if a == b {
                    continue;
                }
                if mesh.can_add_constraint(a, b) {
                    mesh.add_constraint(a, b);
                } else {
                    whole = false;
                }
            }
        }

        // Triangles inside the area: each border edge crossed on the way in
        // from outside flips the side. A border that crosses itself can't be
        // followed like that, so then each triangle is looked up.
        let mut inside: Vec<Option<bool>> = vec![None; mesh.num_all_faces()];
        if whole {
            let outer = mesh.outer_face().fix().index();
            inside[outer] = Some(false);
            let mut todo = Vec::new();
            for e in mesh.convex_hull() {
                for e in [e, e.rev()] {
                    if let Some(f) = e.face().as_inner() {
                        let i = f.fix().index();
                        if inside[i].is_none() {
                            inside[i] = Some(e.is_constraint_edge());
                            todo.push(f);
                        }
                    }
                }
            }
            while let Some(f) = todo.pop() {
                let side = inside[f.fix().index()].unwrap_or(false);
                for e in f.adjacent_edges() {
                    if let Some(n) = e.rev().face().as_inner() {
                        let i = n.fix().index();
                        if inside[i].is_none() {
                            inside[i] = Some(side != e.is_constraint_edge());
                            todo.push(n);
                        }
                    }
                }
            }
        }

        let mut graph = Self::default();
        let mut chord_node: HashMap<usize, usize> = HashMap::new();
        for f in mesh.inner_faces() {
            let is_inside = inside[f.fix().index()].unwrap_or_else(|| {
                let c = f.center();
                border.contains((c.x, c.y))
            });
            if !is_inside {
                continue;
            }
            let mut chords = Vec::with_capacity(3);
            for e in f.adjacent_edges() {
                if e.is_constraint_edge() {
                    continue;
                }
                let id = e.as_undirected().fix().index();
                let node = *chord_node.entry(id).or_insert_with(|| {
                    let (a, b) = (e.from(), e.to());
                    let (pa, pb) = (a.position(), b.position());
                    let m = (f64::midpoint(pa.x, pb.x), f64::midpoint(pa.y, pb.y));
                    let w = [a, b]
                        .iter()
                        .map(|v| border.near(sample[&v.fix().index()], m))
                        .sum();
                    graph.add(Node { x: m.0, y: m.1, w })
                });
                chords.push(node);
            }
            match chords[..] {
                [a, b] => graph.link(a, b),
                [a, b, c] => {
                    // The middle of the crossing is as far from all three corners.
                    let (centre, r2) = f.circumcircle();
                    let node = if inside_triangle(f.positions(), centre) {
                        Node {
                            x: centre.x,
                            y: centre.y,
                            w: 2.0 * r2.sqrt(),
                        }
                    } else {
                        // Flat triangle: the longest chord passes by the middle.
                        let widest = [a, b, c]
                            .into_iter()
                            .max_by(|&i, &j| graph.nodes[i].w.total_cmp(&graph.nodes[j].w))
                            .unwrap_or(a);
                        for other in [a, b, c] {
                            if other != widest {
                                graph.link(widest, other);
                            }
                        }
                        continue;
                    };
                    let k = graph.add(node);
                    for chord in [a, b, c] {
                        graph.link(k, chord);
                    }
                }
                _ => {}
            }
        }
        graph
    }

    fn add(&mut self, n: Node) -> usize {
        self.nodes.push(n);
        self.links.push(Vec::new());
        self.nodes.len() - 1
    }

    fn link(&mut self, a: usize, b: usize) {
        self.links[a].push(b);
        self.links[b].push(a);
    }

    fn unlink(&mut self, a: usize, b: usize) {
        self.links[a].retain(|&n| n != b);
        self.links[b].retain(|&n| n != a);
    }

    /// One crossing can span several triangles, each with its own middle:
    /// makes those one node.
    fn join_crossings(&mut self) {
        for a in 0..self.nodes.len() {
            while self.links[a].len() > 2 {
                let near = self.links[a].iter().find_map(|&n| {
                    let path = self.walk(a, n);
                    let b = path[path.len() - 1];
                    let reach = 0.4 * self.nodes[a].w.min(self.nodes[b].w);
                    (b != a && self.links[b].len() > 2 && self.length(&path) < reach)
                        .then_some(path)
                });
                let Some(path) = near else { break };
                for p in path.windows(2) {
                    self.unlink(p[0], p[1]);
                }
                let b = path[path.len() - 1];
                for n in std::mem::take(&mut self.links[b]) {
                    self.links[n].retain(|&m| m != b);
                    if n != a && !self.links[a].contains(&n) {
                        self.link(a, n);
                    }
                }
            }
        }
    }

    /// The nodes from `from` through `next` up to the next end or crossing.
    fn walk(&self, from: usize, next: usize) -> Vec<usize> {
        let mut path = vec![from, next];
        loop {
            let at = path[path.len() - 1];
            if self.links[at].len() != 2 || at == from {
                return path;
            }
            let prev = path[path.len() - 2];
            let l = &self.links[at];
            path.push(if l[0] == prev { l[1] } else { l[0] });
        }
    }

    fn length(&self, path: &[usize]) -> f64 {
        path.windows(2)
            .map(|p| self.nodes[p[0]].to(self.nodes[p[1]]))
            .sum()
    }

    /// Takes off the short branches that only point into corners.
    fn cut_stubs(&mut self) -> bool {
        let mut cut = Vec::new();
        for n in 0..self.nodes.len() {
            if self.links[n].len() != 1 {
                continue;
            }
            let path = self.walk(n, self.links[n][0]);
            let end = path[path.len() - 1];
            if self.links[end].len() > 2 && self.length(&path) < STUB * self.nodes[end].w {
                cut.push(path);
            }
        }
        let any = !cut.is_empty();
        for path in cut {
            for p in path.windows(2) {
                self.unlink(p[0], p[1]);
            }
        }
        any
    }

    /// At each crossing, joins the two branches that go straightest on.
    /// Returns, for a branch by its first two nodes, the branch it joins.
    fn through(&self) -> HashMap<(usize, usize), usize> {
        let mut pairs = HashMap::new();
        for (k, links) in self.links.iter().enumerate() {
            if links.len() < 3 {
                continue;
            }
            // Look a little down each branch: right at the crossing they bend.
            let way: Vec<(f64, f64)> = links
                .iter()
                .map(|&n| {
                    let path = self.walk(k, n);
                    let c = self.nodes[k];
                    let far = path
                        .iter()
                        .map(|&i| self.nodes[i])
                        .find(|p| p.to(c) >= c.w)
                        .unwrap_or(self.nodes[path[path.len() - 1]]);
                    let d = far.to(c).max(1.0);
                    ((far.x - c.x) / d, (far.y - c.y) / d)
                })
                .collect();
            let mut left: Vec<usize> = (0..links.len()).collect();
            // Two pairs run through a crossing of four.
            while left.len() >= 2 {
                let mut best = (0, 1, f64::MAX);
                for i in 0..left.len() {
                    for j in i + 1..left.len() {
                        let (a, b) = (way[left[i]], way[left[j]]);
                        let dot = a.0 * b.0 + a.1 * b.1;
                        if dot < best.2 {
                            best = (i, j, dot);
                        }
                    }
                }
                let b = left.remove(best.1);
                let a = left.remove(best.0);
                // Sharper than a right angle is a corner best printed apart.
                if best.2 > 0.1 {
                    break;
                }
                pairs.insert((k, links[a]), links[b]);
                pairs.insert((k, links[b]), links[a]);
            }
        }
        pairs
    }

    fn lines(&self, border: &Border) -> Vec<Line> {
        let through = self.through();
        let mut used: std::collections::HashSet<(usize, usize)> = Default::default();
        let key = |a: usize, b: usize| (a.min(b), a.max(b));
        let mut out = Vec::new();
        // From the free ends and the branches that stop at a crossing first,
        // then what is left are closed loops.
        let ends = (0..self.nodes.len()).flat_map(|n| {
            let stops = self.links[n].len() != 2;
            let through = &through;
            self.links[n]
                .iter()
                .filter(move |&&m| stops && !through.contains_key(&(n, m)))
                .map(move |&m| (n, m))
        });
        let loops = (0..self.nodes.len()).flat_map(|n| self.links[n].iter().map(move |&m| (n, m)));
        for (start, next) in ends.chain(loops) {
            if used.contains(&key(start, next)) {
                continue;
            }
            let mut path = vec![start, next];
            used.insert(key(start, next));
            loop {
                let (prev, at) = (path[path.len() - 2], path[path.len() - 1]);
                let l = &self.links[at];
                let go = if l.len() == 2 {
                    Some(if l[0] == prev { l[1] } else { l[0] })
                } else {
                    through.get(&(at, prev)).copied()
                };
                match go {
                    Some(n) if used.insert(key(at, n)) => path.push(n),
                    _ => break,
                }
            }
            if let Some(line) = self.finish(&path, border) {
                out.push(line);
            }
        }
        out
    }

    fn finish(&self, path: &[usize], border: &Border) -> Option<Line> {
        let closed = path.len() > 3 && path[0] == path[path.len() - 1];
        let mut line: Vec<Node> = path.iter().map(|&n| self.nodes[n]).collect();
        if !closed {
            for end in [path[path.len() - 1], path[0]] {
                // A crossing's line is already there: stop at its edge.
                let stop = (self.links[end].len() > 2).then(|| self.nodes[end].w / 2.0);
                end_at(&mut line, stop, border);
                if line.len() < 2 {
                    return None;
                }
                line.reverse();
            }
        }
        let points = line
            .iter()
            .map(|n| Point::new(n.x.round() as i32, n.y.round() as i32))
            .collect();
        Some((points, line.iter().map(|n| n.w / geom::SCALE).collect()))
    }
}

/// Makes the last point sit where the line's round end just reaches the
/// border, or `cut` µm before where it is now.
fn end_at(line: &mut Vec<Node>, cut: Option<f64>, border: &Border) {
    let n = line.len();
    let last = line[n - 1];
    // The direction a little before the end: the very last bit bends into a corner.
    let from = line
        .iter()
        .rev()
        .find(|p| p.to(last) >= last.w.max(1.0))
        .copied()
        .unwrap_or(line[0]);
    let len = from.to(last);
    if len < 1.0 {
        return;
    }
    let d = ((last.x - from.x) / len, (last.y - from.y) / len);
    let mut cut = match cut {
        Some(c) => c,
        None => match border.ahead((last.x, last.y), d) {
            Some(room) => last.w / 2.0 - room,
            None => 0.0,
        },
    };
    if cut <= 0.0 {
        if cut < -1.0 {
            line.push(Node {
                x: last.x - d.0 * cut,
                y: last.y - d.1 * cut,
                w: last.w,
            });
        }
        return;
    }
    while line.len() >= 2 {
        let (a, b) = (line[line.len() - 2], line[line.len() - 1]);
        let seg = a.to(b);
        if seg > cut {
            let t = 1.0 - cut / seg;
            let k = line.len() - 1;
            line[k] = Node {
                x: a.x + (b.x - a.x) * t,
                y: a.y + (b.y - a.y) * t,
                w: a.w + (b.w - a.w) * t,
            };
            return;
        }
        cut -= seg;
        line.pop();
    }
}

fn inside_triangle(t: [Point2<f64>; 3], p: Point2<f64>) -> bool {
    let side =
        |a: Point2<f64>, b: Point2<f64>| (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    let s = [side(t[0], t[1]), side(t[1], t[2]), side(t[2], t[0])];
    s.iter().all(|v| *v >= 0.0) || s.iter().all(|v| *v <= 0.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::rect;

    fn total(lines: &[Line]) -> f64 {
        lines
            .iter()
            .flat_map(|(p, _)| p.windows(2))
            .map(|w| (geom::dist2(w[0], w[1]) as f64).sqrt() / geom::SCALE)
            .sum()
    }

    fn area_covered(lines: &[Line]) -> f64 {
        lines
            .iter()
            .flat_map(|(p, w)| p.windows(2).zip(w.windows(2)))
            .map(|(p, w)| {
                (geom::dist2(p[0], p[1]) as f64).sqrt() / geom::SCALE * f64::midpoint(w[0], w[1])
            })
            .sum()
    }

    #[test]
    fn a_strip_has_one_line_ending_half_a_width_from_its_ends() {
        let lines = middle_lines(&rect(0.0, 0.0, 10.0, 0.4));
        assert_eq!(lines.len(), 1);
        assert!((total(&lines) - 9.6).abs() < 0.05, "{}", total(&lines));
        assert!(lines[0].1.iter().all(|w| (w - 0.4).abs() < 0.02));
        assert!(
            lines[0]
                .0
                .iter()
                .all(|p| (geom::to_mm(p.y) - 0.2).abs() < 0.02)
        );
    }

    #[test]
    fn a_cross_gets_both_bars() {
        let cross = geom::union(
            &[rect(-10.0, -0.2, 10.0, 0.2)],
            &[rect(-0.2, -10.0, 0.2, 10.0)],
        );
        let lines = middle_lines(&cross[0]);
        assert_eq!(lines.len(), 2);
        assert!((total(&lines) - 39.2).abs() < 0.3, "{}", total(&lines));
    }

    #[test]
    fn a_letter_keeps_every_stroke() {
        let bars = [
            rect(0.0, 0.0, 0.5, 20.0),
            rect(0.0, 0.0, 12.0, 0.5),
            rect(0.0, 9.75, 10.0, 10.25),
            rect(0.0, 19.5, 12.0, 20.0),
        ];
        let e = geom::union_all(&bars);
        assert_eq!(e.len(), 1);
        let covered = area_covered(&middle_lines(&e[0]));
        let area = geom::shape_area_mm2(&e[0]);
        assert!((covered / area - 1.0).abs() < 0.05, "{covered} of {area}");
    }

    #[test]
    fn a_lattice_with_many_holes_is_covered() {
        let bars: Vec<Shape> = (0..5)
            .flat_map(|k| {
                let c = f64::from(k) * 5.0;
                [
                    rect(c - 0.25, -0.25, c + 0.25, 20.25),
                    rect(-0.25, c - 0.25, 20.25, c + 0.25),
                ]
            })
            .collect();
        let grid = geom::union_all(&bars);
        assert_eq!(grid[0].len(), 17);
        let covered = area_covered(&middle_lines(&grid[0]));
        let area = geom::shape_area_mm2(&grid[0]);
        assert!((covered / area - 1.0).abs() < 0.06, "{covered} of {area}");
    }
}
