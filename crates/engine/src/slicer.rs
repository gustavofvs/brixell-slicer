//! Cuts a mesh into horizontal layers.
//!
//! Each layer is cut at its middle height. A triangle that crosses the cutting
//! plane leaves one short segment; segments are chained into closed loops by
//! the mesh edge they share, which is exact and needs no distance guessing.
//! The loops then become filled shapes with holes.

use crate::config::Config;
use crate::geom::{self, Contour, Point, Shapes};
use brixell_mesh::Mesh;
use rayon::prelude::*;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Layer {
    /// Height of the top of the layer, where the nozzle sits (mm).
    pub print_z: f64,
    /// Thickness of the layer (mm).
    pub height: f64,
    /// Where the model is cut for this layer (mm).
    pub slice_z: f64,
}

/// Layer heights from the bed to the top of the tallest object.
/// Less of the part than this above the last layer gets no layer of its own.
const LAST_LAYER_MIN: f64 = 0.002;

#[cfg(test)]
pub fn plan_layers(cfg: &Config, top: f64) -> Vec<Layer> {
    plan_variable_layers(cfg, top, &[])
}

/// Layer height at `z` on a variable layer height profile: (z, height)
/// points going up, straight lines between them, the end values past them.
pub fn height_at(profile: &[(f64, f64)], z: f64) -> Option<f64> {
    let first = profile.first()?;
    if z <= first.0 {
        return Some(first.1);
    }
    for w in profile.windows(2) {
        let ((z0, h0), (z1, h1)) = (w[0], w[1]);
        if z <= z1 {
            let t = if z1 > z0 { (z - z0) / (z1 - z0) } else { 1.0 };
            return Some(h0 + (h1 - h0) * t);
        }
    }
    profile.last().map(|p| p.1)
}

/// One profile for parts with their own: the finest height asked for at each
/// `z` by the parts that reach it.
pub fn finest(profiles: &[&[(f64, f64)]]) -> Vec<(f64, f64)> {
    if let [one] = profiles {
        return one.to_vec();
    }
    // Just past a part's end only the taller ones count.
    const PAST: f64 = 1e-3;
    let mut zs: Vec<f64> = profiles
        .iter()
        .flat_map(|p| {
            let end = p.last().map(|e| e.0 + PAST);
            p.iter().map(|e| e.0).chain(end)
        })
        .collect();
    zs.sort_by(f64::total_cmp);
    zs.dedup();
    let top = zs.last().map_or(0.0, |z| z - PAST);
    zs.retain(|z| *z <= top);
    zs.into_iter()
        .filter_map(|z| {
            let asked = profiles
                .iter()
                .filter(|p| p.last().is_some_and(|e| e.0 >= z))
                .filter_map(|p| height_at(p, z));
            asked.min_by(f64::total_cmp).map(|h| (z, h))
        })
        .collect()
}

/// [`plan_layers`] with the layer height following `profile` (empty: the
/// process's layer height everywhere). The first layer keeps its height.
pub fn plan_variable_layers(cfg: &Config, top: f64, profile: &[(f64, f64)]) -> Vec<Layer> {
    // `h` below is the plain height; each layer asks the profile for its own.
    let mut layers = Vec::new();
    if top <= 0.0 {
        return layers;
    }
    let first = cfg.first_layer_height;
    let h = cfg.layer_height;
    // A raft takes the first layers (nothing of the part is cut there) and
    // lifts the part by its height plus the contact gap.
    let raft_layers = cfg.raft.as_ref().map_or(0, |r| r.layers);
    for k in 0..raft_layers {
        layers.push(Layer {
            print_z: first + k as f64 * h,
            height: if k == 0 { first } else { h },
            slice_z: -1.0,
        });
    }
    let (lift, mut print_z, first_h) = match (&cfg.raft, layers.last()) {
        (Some(r), Some(last)) => {
            let lift = last.print_z + r.contact;
            (lift, lift + h, h)
        }
        _ => (0.0, first, first),
    };
    layers.push(Layer {
        print_z,
        height: first_h,
        slice_z: first_h / 2.0,
    });
    loop {
        // The height asked for in the middle of the coming layer.
        let h = match height_at(profile, print_z - lift + h / 2.0) {
            Some(v) => v.clamp(cfg.min_layer_height, cfg.max_layer_height),
            None => h,
        };
        print_z += h;
        // Like Orca, a last layer covers what is left of the part even when
        // that is less than half a layer; it is cut just under the top.
        let part_z = print_z - lift;
        if part_z - h >= top - LAST_LAYER_MIN {
            break;
        }
        let slice_z = (part_z - h / 2.0).min(top - LAST_LAYER_MIN / 2.0);
        layers.push(Layer {
            print_z,
            height: h,
            slice_z,
        });
    }
    if cfg.precise_z {
        land_on_top(cfg, &mut layers, (top, lift), raft_layers + 1);
    }
    layers
}

/// Stretches or squeezes the last few layers (never the first ones) so the
/// last one ends right at the part's top, within the printer's layer limits.
fn land_on_top(cfg: &Config, layers: &mut [Layer], (top, lift): (f64, f64), keep: usize) {
    let target = top + lift;
    let Some(last) = layers.last() else {
        return;
    };
    let diff = target - last.print_z;
    if diff.abs() < 1e-4 {
        return;
    }
    let n = layers.len();
    for k in 1..=4.min(n.saturating_sub(keep)) {
        let from = n - k;
        let share = diff / k as f64;
        if layers[from..]
            .iter()
            .all(|l| (cfg.min_layer_height..=cfg.max_layer_height).contains(&(l.height + share)))
        {
            let mut z = layers[from - 1].print_z;
            for l in &mut layers[from..] {
                l.height += share;
                z += l.height;
                l.print_z = z;
                // Cut in the part's own height, above any raft.
                l.slice_z = (z - lift - l.height / 2.0).min(top - LAST_LAYER_MIN / 2.0);
            }
            return;
        }
    }
}

/// One cut of a triangle: from the edge where the surface goes down through
/// the plane to the edge where it comes back up.
#[derive(Clone, Copy)]
struct Segment {
    from_edge: u64,
    to_edge: u64,
    from: Point,
    to: Point,
}

fn edge_key(a: u32, b: u32) -> u64 {
    let (lo, hi) = if a < b { (a, b) } else { (b, a) };
    (u64::from(lo) << 32) | u64::from(hi)
}

/// Gaps up to this size in a broken mesh are closed (µm).
const MAX_GAP: i64 = 1000;

/// Slices `mesh` at every layer using parallel Z-band bucketing so dense meshes
/// avoid sorting and redundant per-chunk triangle scans.
pub fn slice_mesh(mesh: &Mesh, layers: &[Layer], tolerance: i32) -> Vec<Shapes> {
    if layers.is_empty() || mesh.triangles.is_empty() {
        return vec![Vec::new(); layers.len()];
    }
    let layer_zs: Vec<f32> = layers.iter().map(|l| l.slice_z as f32).collect();
    let monotonic = layer_zs.windows(2).all(|w| w[0] <= w[1]);

    if !monotonic {
        // Fallback for non-monotonic layer lists.
        return layers
            .par_iter()
            .map(|l| {
                let p = l.slice_z as f32;
                let tris = mesh.triangles.iter().enumerate().filter_map(|(i, t)| {
                    let z = t.map(|v| mesh.vertices[v as usize].z);
                    let lo = z[0].min(z[1]).min(z[2]);
                    let hi = z[0].max(z[1]).max(z[2]);
                    (lo < p && hi >= p).then_some(i as u32)
                });
                slice_plane(mesh, tris, 0, p, tolerance)
            })
            .collect();
    }

    // Detect uniform layer spacing (after layer 0) for O(1) Z-index mapping instead of 2× binary search.
    let uniform_step: Option<(f32, f32, usize)> = if layer_zs.len() >= 3 {
        let base = layer_zs[1];
        let step = layer_zs[2] - layer_zs[1];
        let tol = (step * 1e-3).max(1e-5);
        let is_uniform = step > 1e-5
            && layer_zs
                .iter()
                .enumerate()
                .skip(1)
                .all(|(i, &z)| ((base + (i - 1) as f32 * step) - z).abs() <= tol);
        is_uniform.then_some((base, 1.0 / step, layer_zs.len()))
    } else {
        None
    };

    let find_first_above = |z: f32| -> usize {
        if let Some((base, inv_step, len)) = uniform_step {
            if z < layer_zs[0] {
                return 0;
            }
            if z < base {
                return 1;
            }
            let est = 1 + ((z - base) * inv_step).floor().max(0.0) as usize;
            let mut idx = est.min(len);
            while idx > 1 && layer_zs[idx - 1] > z {
                idx -= 1;
            }
            while idx < len && layer_zs[idx] <= z {
                idx += 1;
            }
            idx
        } else {
            layer_zs.partition_point(|&pz| pz <= z)
        }
    };

    // 1. Compute each crossing triangle's exact [start, end) layer range in parallel.
    let ranges: Vec<(u32, u32)> = mesh
        .triangles
        .par_iter()
        .map(|t| {
            let z = t.map(|v| mesh.vertices[v as usize].z);
            let lo = z[0].min(z[1]).min(z[2]);
            let hi = z[0].max(z[1]).max(z[2]);
            let start = find_first_above(lo) as u32;
            let end = if hi == lo {
                start
            } else {
                find_first_above(hi) as u32
            };
            (start, end)
        })
        .collect();

    // 2. Two-pass bucket fill: exact allocation, zero reallocations, O(total crossings).
    let n_layers = layers.len();
    let counts: Vec<usize> = if ranges.len() >= 100_000 {
        ranges
            .par_chunks(32_768)
            .fold(
                || vec![0usize; n_layers],
                |mut acc, chunk| {
                    for &(start, end) in chunk {
                        for c in &mut acc[start as usize..end as usize] {
                            *c += 1;
                        }
                    }
                    acc
                },
            )
            .reduce(
                || vec![0usize; n_layers],
                |mut a, b| {
                    for (x, y) in a.iter_mut().zip(b) {
                        *x += y;
                    }
                    a
                },
            )
    } else {
        let mut counts = vec![0usize; n_layers];
        for &(start, end) in &ranges {
            for c in &mut counts[start as usize..end as usize] {
                *c += 1;
            }
        }
        counts
    };
    let mut buckets: Vec<Vec<u32>> = counts.into_iter().map(Vec::with_capacity).collect();
    for (ti, &(start, end)) in ranges.iter().enumerate() {
        for b in &mut buckets[start as usize..end as usize] {
            b.push(ti as u32);
        }
    }

    // 3. Slice every layer independently across all CPU cores.
    buckets
        .par_iter()
        .zip(layer_zs.par_iter())
        .map(|(tris, &z)| {
            if tris.is_empty() {
                Vec::new()
            } else {
                slice_plane(mesh, tris.iter().copied(), tris.len(), z, tolerance)
            }
        })
        .collect()
}

fn slice_plane(
    mesh: &Mesh,
    triangles: impl Iterator<Item = u32>,
    hint_len: usize,
    z: f32,
    tolerance: i32,
) -> Shapes {
    let mut segments: Vec<Segment> = Vec::with_capacity(hint_len);
    for t in triangles {
        let idx = mesh.triangles[t as usize];
        let v = idx.map(|i| mesh.vertices[i as usize]);
        // A point exactly on the plane counts as above it, so every crossing
        // triangle has exactly two crossing edges.
        let above = v.map(|p| p.z >= z);
        if above[0] == above[1] && above[1] == above[2] {
            continue;
        }
        let mut down = None;
        let mut up = None;
        for k in 0..3 {
            let (a, b) = (k, (k + 1) % 3);
            if above[a] == above[b] {
                continue;
            }
            let (pa, pb) = (v[a], v[b]);
            let t = f64::from(z - pa.z) / f64::from(pb.z - pa.z);
            let x = f64::from(pa.x) + t * f64::from(pb.x - pa.x);
            let y = f64::from(pa.y) + t * f64::from(pb.y - pa.y);
            let hit = (edge_key(idx[a], idx[b]), geom::point_mm(x, y));
            if above[a] {
                down = Some(hit);
            } else {
                up = Some(hit);
            }
        }
        if let (Some(d), Some(u)) = (down, up) {
            segments.push(Segment {
                from_edge: d.0,
                to_edge: u.0,
                from: d.1,
                to: u.1,
            });
        }
    }
    let loops = chain(segments, tolerance);
    geom::shapes_from_loops(loops)
}

/// Joins segments into closed loops, following the shared mesh edges.
fn chain(mut segments: Vec<Segment>, tolerance: i32) -> Vec<Contour> {
    segments.sort_unstable_by_key(|s| s.from_edge);
    let find = |segs: &[Segment], key: u64| -> Option<usize> {
        let i = segs.partition_point(|s| s.from_edge < key);
        (i < segs.len() && segs[i].from_edge == key).then_some(i)
    };
    let mut used = vec![false; segments.len()];
    let mut loops = Vec::new();
    let mut open: Vec<Contour> = Vec::new();
    for start in 0..segments.len() {
        if used[start] {
            continue;
        }
        let mut points = vec![segments[start].from];
        let mut cur = start;
        let closed = loop {
            used[cur] = true;
            points.push(segments[cur].to);
            match find(&segments, segments[cur].to_edge) {
                Some(n) if n == start => break true,
                Some(n) if !used[n] => cur = n,
                _ => break false,
            }
        };
        if closed {
            points.pop(); // The last point repeats the first.
            push_loop(&mut loops, &points, tolerance);
        } else {
            open.push(points);
        }
    }
    close_gaps(open, &mut loops, tolerance);
    loops
}

fn push_loop(loops: &mut Vec<Contour>, points: &[Point], tolerance: i32) {
    let simple = geom::simplify_loop(points, tolerance);
    if simple.len() >= 3 && geom::signed_area2(&simple) != 0 {
        loops.push(simple);
    }
}

/// Holes in the mesh leave open chains. Joins each chain's end to the nearest
/// chain start, if it is close, until the loops close.
fn close_gaps(mut open: Vec<Contour>, loops: &mut Vec<Contour>, tolerance: i32) {
    while let Some(mut current) = open.pop() {
        loop {
            let end = *current.last().expect("chains are never empty");
            let own = geom::dist2(end, current[0]);
            let best = open
                .iter()
                .enumerate()
                .map(|(i, c)| (i, geom::dist2(end, c[0])))
                .min_by_key(|&(_, d)| d);
            match best {
                Some((i, d)) if d < own && d <= MAX_GAP * MAX_GAP => {
                    let next = open.swap_remove(i);
                    current.extend(next);
                }
                _ => {
                    if own <= MAX_GAP * MAX_GAP {
                        push_loop(loops, &current, tolerance);
                    }
                    break;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::cube;

    fn layers(n: usize) -> Vec<Layer> {
        (0..n)
            .map(|i| Layer {
                print_z: 0.2 * (i + 1) as f64,
                height: 0.2,
                slice_z: 0.2 * i as f64 + 0.1,
            })
            .collect()
    }

    #[test]
    fn slices_a_cube_into_squares() {
        let mesh = cube(10.0, 20.0, 20.0, 10.0);
        let out = slice_mesh(&mesh, &layers(60), 12);
        assert_eq!(out.len(), 60);
        for shapes in &out[..50] {
            assert_eq!(shapes.len(), 1);
            assert!((geom::area_mm2(shapes) - 400.0).abs() < 0.01);
        }
        // Above the top there is nothing.
        assert!(out[50..].iter().all(Vec::is_empty));
    }

    #[test]
    fn cuts_exactly_through_vertices() {
        // A plane through the top corners: they count as above, so the side
        // walls still cross it and the loop closes as a full square.
        let mesh = cube(0.0, 0.0, 10.0, 10.0);
        let l = [Layer {
            print_z: 10.0,
            height: 0.2,
            slice_z: 10.0,
        }];
        let s = slice_mesh(&mesh, &l, 12);
        assert!((geom::area_mm2(&s[0]) - 100.0).abs() < 0.01);
    }

    #[test]
    fn closes_small_holes_in_the_mesh() {
        let mut mesh = cube(0.0, 0.0, 10.0, 10.0);
        mesh.triangles.remove(6); // One side triangle missing.
        let s = slice_mesh(&mesh, &layers(50), 12);
        // Near the top the gap left by the missing triangle is short and
        // gets closed; lower down it is too wide to guess and is dropped.
        let full = s
            .iter()
            .filter(|l| (geom::area_mm2(l) - 100.0).abs() < 0.5)
            .count();
        assert!(full >= 1);
    }

    #[test]
    fn plans_layers_like_orca() {
        let cfg = crate::testing::config();
        let l = plan_layers(&cfg, 20.0);
        assert_eq!(l.len(), 100);
        assert!((l[99].print_z - 20.0).abs() < 1e-9);
        assert!((l[0].slice_z - 0.1).abs() < 1e-9);
    }
}
