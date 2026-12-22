//! Sparse infill that has to look at more than its own layer.
//!
//! * Adaptive cubic: the cubic pattern, dense next to the part's surface and
//!   with twice, then four times the pitch deeper inside.
//! * Lightning: nothing but branches that hold the solid layers above. Going
//!   down from a roof, every branch gets shorter and joins its neighbours
//!   until it reaches a wall.
//!
//! The ideas are the ones of Orca's fills; the code is our own.

use crate::config::{Config, Pattern};
use crate::geom::{self, Point, Shape, Shapes, to_units};
use crate::infill;
use crate::overhang::ShapeIndex;
use crate::regions::{LayerRegions, Widths};
use crate::slicer::Layer;
use rayon::prelude::*;

/// Lines for each island of each layer (empty for the other patterns).
pub type Guides = Vec<Vec<Vec<Vec<Point>>>>;

/// How far lines go past where they were cut, so the walls catch them, mm.
const REACH: f64 = 0.05;

pub fn plan(
    (base, cfgs): (&Config, &[Config]),
    layers: &[Layer],
    regions: &[LayerRegions],
    slices: &[Shapes],
    centers: &[Point],
) -> Guides {
    let mut out: Guides = regions
        .iter()
        .map(|r| vec![Vec::new(); r.islands.len()])
        .collect();
    for k in 0..cfgs.len().max(1) {
        // Region 0 prints with the plate's settings.
        let cfg = if k == 0 { base } else { &cfgs[k] };
        if cfg.density <= 0.0 {
            continue;
        }
        let mine = |r: &LayerRegions| -> Vec<usize> {
            (0..r.islands.len())
                .filter(|&i| {
                    usize::from(r.islands[i].region) == k && !r.islands[i].sparse.is_empty()
                })
                .collect()
        };
        match cfg.sparse_pattern {
            Pattern::AdaptiveCubic => out.par_iter_mut().enumerate().for_each(|(i, layer)| {
                let used = mine(&regions[i]);
                if used.is_empty() {
                    return;
                }
                let pitch = line_pitch(cfg, layers[i], i) * 3.0;
                let zones = [
                    deep_inside(slices, layers, i, pitch),
                    deep_inside(slices, layers, i, pitch * 3.0),
                ];
                for n in used {
                    let isl = &regions[i].islands[n];
                    layer[n] = adaptive(
                        cfg,
                        &isl.sparse,
                        &zones,
                        pitch,
                        layers[i].print_z,
                        centers[isl.object],
                    );
                }
            }),
            Pattern::Lightning => {
                let areas: Vec<Shapes> = regions
                    .iter()
                    .map(|r| {
                        mine(r)
                            .iter()
                            .flat_map(|&i| r.islands[i].sparse.iter().cloned())
                            .collect()
                    })
                    .collect();
                let lines = lightning(cfg, layers, &areas);
                for (i, lines) in lines.into_iter().enumerate() {
                    for n in mine(&regions[i]) {
                        out[i][n].clone_from(&lines);
                    }
                }
            }
            _ => {}
        }
    }
    out
}

/// Distance between lines that fills `density` of the area, mm.
fn line_pitch(cfg: &Config, layer: Layer, index: usize) -> f64 {
    Config::spacing(Widths::for_layer(cfg, index).sparse, layer.height) / cfg.density
}

/// Where layer `i` is farther than `reach` mm from every surface of the part,
/// also from the ones above and below.
fn deep_inside(slices: &[Shapes], layers: &[Layer], i: usize, reach: f64) -> Shapes {
    let z = layers[i].print_z;
    let (bottom, top) = (0.0, layers[layers.len() - 1].print_z);
    if z - reach < bottom || z + reach > top {
        return Vec::new();
    }
    let mut deep: Option<Shapes> = None;
    // The ball around each point, in slices.
    for part in [0.0, 0.5, -0.5, 0.85, -0.85, 1.0, -1.0f64] {
        let at = z + part * reach;
        let j = layers
            .partition_point(|l| l.print_z < at - 1e-6)
            .min(layers.len() - 1);
        let r = reach * (1.0 - part * part).max(0.0).sqrt();
        let inner = geom::offset(&slices[j], -to_units(r));
        deep = Some(match deep {
            None => inner,
            Some(d) => geom::intersect(&d, &inner),
        });
        if deep.as_ref().is_some_and(Vec::is_empty) {
            break;
        }
    }
    deep.unwrap_or_default()
}

/// Cubic lines, those between the coarse ones only near the surface.
fn adaptive(
    cfg: &Config,
    area: &Shapes,
    deep: &[Shapes; 2],
    pitch: f64,
    z: f64,
    origin: Point,
) -> Vec<Vec<Point>> {
    let slide = z * 0.5f64.sqrt();
    let mut out = Vec::new();
    // Every cube wall of the coarse grid is also one of the finer grids:
    // each grid only adds its odd rows, up to where it stops.
    let near = [
        geom::difference(area, &deep[0]),
        geom::difference(area, &deep[1]),
        area.clone(),
    ];
    for (turn, shift) in [(0.0, slide), (60.0, -slide), (120.0, slide)] {
        let angle = cfg.infill_angle + turn;
        let (sin, cos) = angle.to_radians().sin_cos();
        let from = Point::new(
            origin.x + (-sin * shift * geom::SCALE).round() as i32,
            origin.y + (cos * shift * geom::SCALE).round() as i32,
        );
        for (grid, shapes) in near.iter().enumerate() {
            let p = to_units(pitch) << grid;
            for l in infill::lines_from(shapes, angle, p, to_units(0.5), 0, from) {
                // The coarsest grid has every row, the others the ones between.
                if grid < 2 && l.row.rem_euclid(2) == 0 {
                    continue;
                }
                out.push(vec![past(l.b, l.a), past(l.a, l.b)]);
            }
        }
    }
    out
}

/// `b` moved a little farther from `a`.
fn past(a: Point, b: Point) -> Point {
    let d = (geom::dist2(a, b) as f64).sqrt().max(1.0);
    let k = REACH * geom::SCALE / d;
    Point::new(
        b.x + (f64::from(b.x - a.x) * k).round() as i32,
        b.y + (f64::from(b.y - a.y) * k).round() as i32,
    )
}

type P = (f64, f64);

fn dist(a: P, b: P) -> f64 {
    (a.0 - b.0).hypot(a.1 - b.1)
}

fn unit(p: P) -> Point {
    Point::new(p.0.round() as i32, p.1.round() as i32)
}

fn nearest_on(a: P, b: P, p: P) -> P {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let len2 = dx * dx + dy * dy;
    let t = if len2 > 0.0 {
        (((p.0 - a.0) * dx + (p.1 - a.1) * dy) / len2).clamp(0.0, 1.0)
    } else {
        0.0
    };
    (a.0 + dx * t, a.1 + dy * t)
}

/// The nearest point of the outlines of `shapes`.
fn nearest_wall(shapes: &[Shape], p: P) -> Option<P> {
    let mut best: Option<(f64, P)> = None;
    for c in shapes.iter().flatten() {
        for i in 0..c.len() {
            let (a, b) = (c[i], c[(i + 1) % c.len()]);
            let q = nearest_on(
                (f64::from(a.x), f64::from(a.y)),
                (f64::from(b.x), f64::from(b.y)),
                p,
            );
            let d = dist(p, q);
            if best.is_none_or(|(e, _)| d < e) {
                best = Some((d, q));
            }
        }
    }
    best.map(|(_, q)| q)
}

/// Branches of one layer: every node knows the one it hangs from. Nodes
/// without one stand on a wall.
#[derive(Default, Clone)]
struct Forest {
    at: Vec<P>,
    from: Vec<Option<usize>>,
}

impl Forest {
    fn add(&mut self, p: P, from: Option<usize>) -> usize {
        self.at.push(p);
        self.from.push(from);
        self.at.len() - 1
    }

    fn children(&self) -> Vec<u32> {
        let mut n = vec![0; self.at.len()];
        for f in self.from.iter().flatten() {
            n[*f] += 1;
        }
        n
    }

    /// Takes `cut` µm off every tip.
    fn shorten(&mut self, cut: f64) {
        let mut children = self.children();
        // What is still to take off below each node: the least of its branches.
        let mut left = vec![f64::MAX; self.at.len()];
        let mut gone = vec![false; self.at.len()];
        let mut tips: Vec<usize> = (0..self.at.len()).filter(|&i| children[i] == 0).collect();
        for &t in &tips {
            left[t] = cut;
        }
        while let Some(t) = tips.pop() {
            let Some(f) = self.from[t] else {
                gone[t] = true;
                continue;
            };
            let len = dist(self.at[t], self.at[f]);
            if len > left[t] {
                let k = left[t] / len;
                let (a, b) = (self.at[t], self.at[f]);
                self.at[t] = (a.0 + (b.0 - a.0) * k, a.1 + (b.1 - a.1) * k);
                left[f] = 0.0;
            } else {
                gone[t] = true;
                left[f] = left[f].min(left[t] - len);
            }
            children[f] -= 1;
            // A node something still hangs from stays.
            if children[f] == 0 && left[f] > 0.0 {
                tips.push(f);
            }
        }
        self.drop_nodes(&gone);
    }

    fn drop_nodes(&mut self, gone: &[bool]) {
        let mut new = vec![usize::MAX; self.at.len()];
        let mut out = Self::default();
        for i in 0..self.at.len() {
            if !gone[i] {
                new[i] = out.add(self.at[i], self.from[i]);
            }
        }
        for f in &mut out.from {
            *f = f.filter(|&i| !gone[i]).map(|i| new[i]);
        }
        *self = out;
    }

    /// Pulls every bend towards a straight line, at most `by` µm.
    fn straighten(&mut self, by: f64) {
        let children = self.children();
        let mut child = vec![usize::MAX; self.at.len()];
        for (i, f) in self.from.iter().enumerate() {
            if let Some(f) = *f {
                child[f] = i;
            }
        }
        let old = self.at.clone();
        for i in 0..old.len() {
            let (Some(f), 1) = (self.from[i], children[i]) else {
                continue;
            };
            let to = nearest_on(old[f], old[child[i]], old[i]);
            let d = dist(old[i], to);
            if d > 1.0 {
                let k = (by / d).min(1.0);
                self.at[i] = (
                    old[i].0 + (to.0 - old[i].0) * k,
                    old[i].1 + (to.1 - old[i].1) * k,
                );
            }
        }
    }

    /// Drops what is inside the walls now and roots what lost its wall.
    fn settle(&mut self, area: &Shapes) {
        let index = ShapeIndex::new(area);
        let gone: Vec<bool> = self.at.iter().map(|&p| !index.contains(unit(p))).collect();
        self.drop_nodes(&gone);
        for i in 0..self.at.len() {
            if self.from[i].is_none()
                && let Some(w) = nearest_wall(area, self.at[i])
            {
                let root = self.add(w, None);
                self.from[i] = Some(root);
            }
        }
    }

    /// Hangs every point of `need` without a branch within `reach` µm.
    fn hold(&mut self, need: &Shapes, area: &Shapes, reach: f64) {
        let Some((lo, hi)) = geom::bounds(need) else {
            return;
        };
        let index = ShapeIndex::new(need);
        let step = reach.max(1.0);
        let mut points: Vec<(f64, P, P)> = Vec::new();
        // Always the same grid, so the tips stay over each other.
        let first = |v: i32| (f64::from(v) / step).ceil() as i64;
        for iy in first(lo.y)..=(f64::from(hi.y) / step) as i64 {
            for ix in first(lo.x)..=(f64::from(hi.x) / step) as i64 {
                let p = (ix as f64 * step, iy as f64 * step);
                if index.contains(unit(p))
                    && let Some(w) = nearest_wall(area, p)
                {
                    let d = dist(p, w);
                    if d > reach {
                        points.push((d, p, w));
                    }
                }
            }
        }
        // From the walls inwards, so the branches grow out of each other.
        points.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut cells = Cells::new(self, reach);
        for (d, p, wall) in points {
            // The nearest branch, unless the wall is nearer.
            let near = cells.nearest(self, p, d);
            match near {
                Some((e, _, _)) if e <= reach => {}
                Some((_, i, q)) => {
                    let f = self.from[i].map_or(i, |f| {
                        // Joins the middle of that branch.
                        let mid = self.add(q, Some(f));
                        self.from[i] = Some(mid);
                        mid
                    });
                    let tip = self.add(p, Some(f));
                    cells.insert(self, tip);
                    if f != i {
                        cells.insert(self, f);
                    }
                }
                None => {
                    let root = self.add(wall, None);
                    let tip = self.add(p, Some(root));
                    cells.insert(self, tip);
                }
            }
        }
    }

    /// One line from every tip down to a branch already drawn or its wall.
    fn lines(&self) -> Vec<Vec<Point>> {
        let children = self.children();
        let mut drawn = vec![false; self.at.len()];
        let mut out = Vec::new();
        for tip in (0..self.at.len()).filter(|&i| children[i] == 0) {
            let mut line = vec![self.at[tip]];
            let mut at = tip;
            while !drawn[at]
                && let Some(f) = self.from[at]
            {
                drawn[at] = true;
                line.push(self.at[f]);
                at = f;
            }
            if line.len() < 2 {
                continue;
            }
            let mut points: Vec<Point> = line.into_iter().map(unit).collect();
            let n = points.len();
            if self.from[at].is_none() {
                points[n - 1] = past(points[n - 2], points[n - 1]);
            }
            points.dedup();
            if points.len() > 1 {
                out.push(points);
            }
        }
        out
    }
}

/// Branches (the piece from each node to the one it hangs from) by place.
struct Cells {
    size: f64,
    map: std::collections::HashMap<(i64, i64), Vec<u32>>,
}

impl Cells {
    fn new(forest: &Forest, reach: f64) -> Self {
        let mut cells = Self {
            size: (reach * 2.0).max(1.0),
            map: Default::default(),
        };
        for i in 0..forest.at.len() {
            cells.insert(forest, i);
        }
        cells
    }

    fn cell(&self, p: P) -> (i64, i64) {
        (
            (p.0 / self.size).floor() as i64,
            (p.1 / self.size).floor() as i64,
        )
    }

    fn insert(&mut self, forest: &Forest, i: usize) {
        let a = forest.at[i];
        let b = forest.from[i].map_or(a, |f| forest.at[f]);
        let (c0, c1) = (
            self.cell((a.0.min(b.0), a.1.min(b.1))),
            self.cell((a.0.max(b.0), a.1.max(b.1))),
        );
        for x in c0.0..=c1.0 {
            for y in c0.1..=c1.1 {
                self.map.entry((x, y)).or_default().push(i as u32);
            }
        }
    }

    /// The branch nearest to `p` and closer than `within`: its distance, its
    /// node and the spot on it.
    fn nearest(&self, forest: &Forest, p: P, within: f64) -> Option<(f64, usize, P)> {
        let c = self.cell(p);
        let mut best: Option<(f64, usize, P)> = None;
        let rings = (within / self.size).ceil() as i64 + 1;
        for ring in 0..=rings {
            if best.is_some_and(|b| b.0 <= (ring - 1).max(0) as f64 * self.size) {
                break;
            }
            for x in c.0 - ring..=c.0 + ring {
                for y in c.1 - ring..=c.1 + ring {
                    if (x - c.0).abs() != ring && (y - c.1).abs() != ring {
                        continue;
                    }
                    for &i in self.map.get(&(x, y)).into_iter().flatten() {
                        let i = i as usize;
                        let a = forest.at[i];
                        let b = forest.from[i].map_or(a, |f| forest.at[f]);
                        let q = nearest_on(a, b, p);
                        let d = dist(p, q);
                        if d < within && best.is_none_or(|e| d < e.0) {
                            best = Some((d, i, q));
                        }
                    }
                }
            }
        }
        best
    }
}

/// The branches of every layer, from the top one down.
fn lightning(cfg: &Config, layers: &[Layer], areas: &[Shapes]) -> Vec<Vec<Vec<Point>>> {
    let nothing: Shapes = Vec::new();
    // What the layer above prints over the sparse area of this one.
    let needs: Vec<Shapes> = areas
        .par_iter()
        .enumerate()
        .map(|(i, area)| {
            if area.is_empty() {
                return Vec::new();
            }
            geom::difference(area, areas.get(i + 1).unwrap_or(&nothing))
        })
        .collect();
    let mut out = vec![Vec::new(); areas.len()];
    let mut forest = Forest::default();
    for i in (0..areas.len()).rev() {
        if areas[i].is_empty() {
            forest = Forest::default();
            continue;
        }
        // A tip may hang over the layer below by its own height (45°).
        let step = layers[i].height * geom::SCALE;
        forest.shorten(step);
        forest.straighten(step / 2.0);
        forest.settle(&areas[i]);
        let reach = line_pitch(cfg, layers[i], i) * geom::SCALE / 2.0;
        forest.hold(&needs[i], &areas[i], reach);
        out[i] = forest.lines();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::rect;

    fn layers(n: usize) -> Vec<Layer> {
        let cfg = crate::testing::config();
        crate::slicer::plan_layers(&cfg, n as f64 * cfg.layer_height)
    }

    /// Distance from `p` to the nearest line, µm.
    fn away(lines: &[Vec<Point>], p: P) -> f64 {
        let f = |q: Point| (f64::from(q.x), f64::from(q.y));
        lines
            .iter()
            .flat_map(|l| l.windows(2))
            .map(|w| dist(p, nearest_on(f(w[0]), f(w[1]), p)))
            .fold(f64::MAX, f64::min)
    }

    #[test]
    fn lightning_holds_the_roof_and_every_branch_stands_on_something() {
        let mut cfg = crate::testing::config();
        cfg.density = 0.15;
        let layers = layers(60);
        let areas = vec![vec![rect(0.0, 0.0, 30.0, 30.0)]; 60];
        let lines = lightning(&cfg, &layers, &areas);
        let reach = line_pitch(&cfg, layers[59], 59) * geom::SCALE;
        for x in 1..30 {
            for y in 1..30 {
                let p = (f64::from(x) * 1000.0, f64::from(y) * 1000.0);
                let wall = p.0.min(p.1).min(30_000.0 - p.0).min(30_000.0 - p.1);
                assert!(
                    away(&lines[59], p).min(wall) <= reach,
                    "nothing under {p:?}"
                );
            }
        }
        // Each point of a line lies over a line or wall of the layer below.
        for i in 1..60 {
            for p in lines[i].iter().flatten() {
                let p = (f64::from(p.x), f64::from(p.y));
                let wall = p.0.min(p.1).min(30_000.0 - p.0).min(30_000.0 - p.1);
                let room = layers[i].height * geom::SCALE * 1.6 + 5.0;
                assert!(
                    away(&lines[i - 1], p).min(wall) <= room,
                    "layer {i} in the air"
                );
            }
        }
        let length = |l: &[Vec<Point>]| -> f64 {
            l.iter()
                .flat_map(|l| l.windows(2))
                .map(|w| (geom::dist2(w[0], w[1]) as f64).sqrt())
                .sum()
        };
        assert!(length(&lines[0]) < length(&lines[59]) / 2.0);
    }

    #[test]
    fn adaptive_cubic_is_dense_only_near_the_surface() {
        let mut cfg = crate::testing::config();
        cfg.density = 0.2;
        cfg.sparse_pattern = Pattern::AdaptiveCubic;
        let layers = layers(400);
        let slices = vec![vec![rect(0.0, 0.0, 80.0, 80.0)]; layers.len()];
        let centre = geom::point_mm(40.0, 40.0);
        let pitch = line_pitch(&cfg, layers[200], 200) * 3.0;
        let at = |i: usize| {
            let zones = [
                deep_inside(&slices, &layers, i, pitch),
                deep_inside(&slices, &layers, i, pitch * 3.0),
            ];
            adaptive(&cfg, &slices[i], &zones, pitch, layers[i].print_z, centre)
        };
        let near = |lines: &[Vec<Point>], lo: f64, hi: f64| -> f64 {
            let shape = vec![rect(lo, lo, hi, hi)];
            crate::curves::clip(lines, &shape, 0.0, 0, true)
                .lines
                .iter()
                .map(|l| (geom::dist2(l.a, l.b) as f64).sqrt())
                .sum::<f64>()
                / (hi - lo).powi(2)
        };
        let middle = at(200);
        assert!(near(&middle, 30.0, 50.0) < 0.75 * near(&middle, 0.0, 80.0));
        // Under the top it is dense everywhere.
        let top = at(395);
        assert!(near(&top, 30.0, 50.0) > 1.5 * near(&middle, 30.0, 50.0));
    }
}
