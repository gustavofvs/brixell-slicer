//! Shares the inside of a layer between the colours painted on its outline:
//! every spot goes to the colour of the closest outline, so the borders
//! between two colours are clean lines halfway.

use crate::geom::{self, Contour, Point, Shapes, to_units};
use crate::overhang::ShapeIndex;
use std::collections::HashMap;

/// Finest grid the distances are measured on, µm. Borders fall between its
/// nodes, so they come out far more exact than this.
const CELL: i32 = 200;

/// Nodes along the longest side; large parts get a coarser grid.
const NODES: i32 = 300;

/// How far from the outline its colour is read, µm.
const INWARD: f64 = 50.0;

/// Splits `area` between `seeds`, the colour next to each stretch of the
/// outline. Whatever a seed covers stays its own.
pub fn nearest(area: &Shapes, seeds: &[(u8, Shapes)]) -> Vec<(u8, Shapes)> {
    let mut out = seeds.to_vec();
    let taken: Shapes = seeds.iter().flat_map(|(_, s)| s.clone()).collect();
    let mut left = geom::difference(area, &geom::union_all(&taken));
    let Some(grid) = Grid::over(area) else {
        return out;
    };
    let spots = outline_spots(area, seeds, f64::from(grid.cell) / 2.0);
    let near: Vec<Vec<f32>> = spots.iter().map(|s| grid.distances(s)).collect();
    let last = near.len().saturating_sub(1);
    for (k, (_, shapes)) in out.iter_mut().enumerate() {
        if left.is_empty() {
            break;
        }
        // The last one takes the rest: nothing is lost between two borders.
        let own = if k == last {
            std::mem::take(&mut left)
        } else {
            let field: Vec<f32> = (0..grid.len())
                .map(|i| {
                    let others = near.iter().enumerate().filter(|(o, _)| *o != k);
                    near[k][i] - others.map(|(_, d)| d[i]).fold(FAR, f32::min)
                })
                .collect();
            let mine = grid.below_zero(&field);
            let own = geom::intersect(&left, &mine);
            left = geom::difference(&left, &mine);
            own
        };
        if !own.is_empty() {
            // Rounding leaves hairlines along a seed: close them, or each
            // side would get walls of its own.
            shapes.extend(own);
            *shapes = geom::offset(&geom::offset(shapes, SEAL), -SEAL);
        }
    }
    out
}

/// Cracks up to twice this wide (µm) inside one colour are closed.
const SEAL: i32 = 10;

/// Farther than anything on a plate, µm.
const FAR: f32 = 1e9;

/// Points along the outline of `area`, at most `step` µm apart, sorted by the
/// seed they lie on.
fn outline_spots(area: &Shapes, seeds: &[(u8, Shapes)], step: f64) -> Vec<Vec<Point>> {
    let index: Vec<ShapeIndex> = seeds.iter().map(|(_, s)| ShapeIndex::new(s)).collect();
    let mut out = vec![Vec::new(); seeds.len()];
    let mut at = 0;
    for c in area.iter().flatten() {
        for i in 0..c.len() {
            let (a, b) = (c[i], c[(i + 1) % c.len()]);
            let (dx, dy) = (f64::from(b.x - a.x), f64::from(b.y - a.y));
            let len = dx.hypot(dy);
            if len <= 0.0 {
                continue;
            }
            let n = (len / step).ceil().max(1.0) as usize;
            for k in 0..n {
                let t = (k as f64 + 0.5) / n as f64;
                let (x, y) = (f64::from(a.x) + dx * t, f64::from(a.y) + dy * t);
                // The inside is on the left of every loop.
                let inner = Point::new(
                    (x - dy / len * INWARD).round() as i32,
                    (y + dx / len * INWARD).round() as i32,
                );
                // Most spots lie on the same seed as the one before.
                let seed = (0..index.len())
                    .map(|o| (at + o) % index.len())
                    .find(|&o| index[o].contains(inner));
                if let Some(seed) = seed {
                    at = seed;
                    out[seed].push(Point::new(x.round() as i32, y.round() as i32));
                }
            }
        }
    }
    out
}

/// Square nodes over a layer, a few beyond it on every side.
struct Grid {
    x: i32,
    y: i32,
    cell: i32,
    w: usize,
    h: usize,
}

impl Grid {
    fn over(area: &Shapes) -> Option<Self> {
        let (lo, hi) = geom::bounds(area)?;
        let cell = ((hi.x - lo.x).max(hi.y - lo.y) / NODES).max(CELL);
        Some(Self {
            x: lo.x - 2 * cell,
            y: lo.y - 2 * cell,
            cell,
            w: ((hi.x - lo.x) / cell) as usize + 6,
            h: ((hi.y - lo.y) / cell) as usize + 6,
        })
    }

    fn len(&self) -> usize {
        self.w * self.h
    }

    fn node(&self, i: usize) -> (f64, f64) {
        let (x, y) = ((i % self.w) as i32, (i / self.w) as i32);
        (
            f64::from(self.x + x * self.cell),
            f64::from(self.y + y * self.cell),
        )
    }

    /// Distance from every node to the closest of `spots`: each node hands
    /// the spot it found to its neighbours, down the grid and back up.
    fn distances(&self, spots: &[Point]) -> Vec<f32> {
        const NONE: u32 = u32::MAX;
        let (w, h) = (self.w, self.h);
        let mut spot = vec![NONE; self.len()];
        let mut best = vec![f64::MAX; self.len()];
        let offer = |i: usize, s: u32, spot: &mut [u32], best: &mut [f64]| {
            if s == NONE || s == spot[i] {
                return;
            }
            let (x, y) = self.node(i);
            let p = spots[s as usize];
            let d = (f64::from(p.x) - x).powi(2) + (f64::from(p.y) - y).powi(2);
            if d < best[i] {
                (best[i], spot[i]) = (d, s);
            }
        };
        for (s, p) in spots.iter().enumerate() {
            let cx = ((p.x - self.x) / self.cell) as usize;
            let cy = ((p.y - self.y) / self.cell) as usize;
            for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                let i = (cy + dy) * w + cx + dx;
                offer(i, s as u32, &mut spot, &mut best);
            }
        }
        let mut sweep = |rows: &mut dyn Iterator<Item = usize>, from: isize| {
            for y in rows {
                let before = y as isize + from;
                if (0..h as isize).contains(&before) {
                    let before = before as usize * w;
                    for x in 0..w {
                        for px in x.saturating_sub(1)..=(x + 1).min(w - 1) {
                            offer(y * w + x, spot[before + px], &mut spot, &mut best);
                        }
                    }
                }
                for x in 1..w {
                    offer(y * w + x, spot[y * w + x - 1], &mut spot, &mut best);
                }
                for x in (0..w - 1).rev() {
                    offer(y * w + x, spot[y * w + x + 1], &mut spot, &mut best);
                }
            }
        };
        sweep(&mut (0..h), -1);
        sweep(&mut (0..h).rev(), 1);
        best.iter()
            .map(|d| if *d == f64::MAX { FAR } else { d.sqrt() as f32 })
            .collect()
    }

    /// Outline of where `field` is below zero, crossing the grid where the
    /// values on the nodes say (marching squares).
    fn below_zero(&self, field: &[f32]) -> Shapes {
        let (w, h) = (self.w, self.h);
        let value = |x: usize, y: usize| {
            if x == 0 || y == 0 || x + 1 == w || y + 1 == h {
                1.0
            } else {
                field[y * w + x]
            }
        };
        // Grid edges by number: right of node i is 2i, above it 2i + 1.
        let mut next: HashMap<usize, usize> = HashMap::new();
        for y in 0..h - 1 {
            for x in 0..w - 1 {
                // Round the cell, starting at its lower left corner.
                let v = [
                    value(x, y),
                    value(x + 1, y),
                    value(x + 1, y + 1),
                    value(x, y + 1),
                ];
                let inside = v.map(|v| v < 0.0);
                if inside == [false; 4] || inside == [true; 4] {
                    continue;
                }
                let i = y * w + x;
                let edges = [2 * i, 2 * (i + 1) + 1, 2 * (i + w), 2 * i + 1];
                let joined = v.iter().sum::<f32>() < 0.0;
                for k in 0..4 {
                    // The border leaves through an edge from inside to out
                    // and came in through one the other way.
                    if !inside[k] || inside[(k + 1) % 4] {
                        continue;
                    }
                    let entries = |n: usize| !inside[(k + n) % 4] && inside[(k + n + 1) % 4];
                    let saddle = entries(1) && entries(3);
                    let n = if saddle && !joined {
                        3
                    } else {
                        (1..4).find(|&n| entries(n)).unwrap_or(1)
                    };
                    next.insert(edges[k], edges[(k + n) % 4]);
                }
            }
        }
        let cross = |edge: usize| {
            let i = edge / 2;
            let (x, y) = (i % w, i / w);
            let (nx, ny) = if edge.is_multiple_of(2) {
                (x + 1, y)
            } else {
                (x, y + 1)
            };
            let (a, b) = (f64::from(value(x, y)), f64::from(value(nx, ny)));
            let t = (a / (a - b)).clamp(0.0, 1.0) * f64::from(self.cell);
            let (px, py) = self.node(i);
            if edge.is_multiple_of(2) {
                Point::new((px + t).round() as i32, py as i32)
            } else {
                Point::new(px as i32, (py + t).round() as i32)
            }
        };
        let mut starts: Vec<usize> = next.keys().copied().collect();
        starts.sort_unstable();
        let mut loops: Vec<Contour> = Vec::new();
        for start in starts {
            let mut at = start;
            let mut c = Contour::new();
            while let Some(to) = next.remove(&at) {
                c.push(cross(at));
                at = to;
            }
            if c.len() >= 3 {
                loops.push(geom::simplify_loop(&c, to_units(0.03)));
            }
        }
        geom::shapes_even_odd(loops)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_square_is_shared_along_its_diagonals() {
        let area = vec![geom::rect(0.0, 0.0, 20.0, 20.0)];
        let low = vec![geom::rect(0.0, 0.0, 20.0, 0.6)];
        let rest = geom::difference(&[geom::rect(0.0, 0.0, 20.0, 20.0)], &low);
        let rest = geom::difference(&rest, &[geom::rect(0.6, 0.6, 19.4, 19.4)]);
        let out = nearest(&area, &[(2, low), (1, rest)]);
        let (two, one) = (geom::area_mm2(&out[0].1), geom::area_mm2(&out[1].1));
        // A quarter each side: the triangle down to the middle.
        assert!((two - 100.0).abs() < 1.5, "{two}");
        assert!((one + two - 400.0).abs() < 0.1, "{one} {two}");
        assert_eq!((out[0].1.len(), out[1].1.len()), (1, 1));
        assert!(out.iter().all(|(_, s)| s[0].len() == 1), "no holes");
    }

    #[test]
    fn a_disc_painted_in_slices_stays_in_slices() {
        let disc: Contour = (0..96)
            .map(|k| {
                let a = f64::from(k) / 96.0 * std::f64::consts::TAU;
                geom::point_mm(30.0 + 20.0 * a.cos(), 30.0 + 20.0 * a.sin())
            })
            .collect();
        let area = vec![vec![disc]];
        let rim = geom::difference(&area, &geom::offset(&area, -600));
        // Quarters of the rim, by turns.
        let quarters = vec![
            geom::rect(0.0, 0.0, 30.0, 30.0),
            geom::rect(30.0, 30.0, 60.0, 60.0),
        ];
        let one = geom::intersect(&rim, &quarters);
        let two = geom::difference(&rim, &quarters);
        let out = nearest(&area, &[(1, one), (2, two)]);
        let whole = geom::area_mm2(&area);
        for (_, s) in &out {
            assert!((geom::area_mm2(s) - whole / 2.0).abs() < whole * 0.02);
            assert!(s.len() <= 2, "{} pieces", s.len());
        }
    }
}
