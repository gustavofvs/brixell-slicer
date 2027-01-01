//! Fewer triangles, same shape: quadric error edge collapse (Garland and
//! Heckbert, "Surface Simplification Using Quadric Error Metrics", 1997).
//!
//! Every vertex keeps the sum of the planes of the faces around it as a
//! 4×4 quadric; collapsing an edge costs the squared distance from the new
//! point to those planes. The cheapest edge goes first, until the mesh is
//! down to the asked size. Open edges get a steep plane across them so
//! holes and borders keep their outline, and a collapse that would flip a
//! face is skipped.

use crate::geometry::Vec3;
use crate::mesh::Mesh;
use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap};

/// Symmetric 4×4 matrix kept as its 10 distinct entries.
#[derive(Debug, Clone, Copy, Default)]
struct Quadric([f64; 10]);

impl Quadric {
    /// Quadric of the plane ax + by + cz + d = 0 (a, b, c unit), weighted.
    fn plane(a: f64, b: f64, c: f64, d: f64, w: f64) -> Self {
        Self([
            a * a * w,
            a * b * w,
            a * c * w,
            a * d * w,
            b * b * w,
            b * c * w,
            b * d * w,
            c * c * w,
            c * d * w,
            d * d * w,
        ])
    }

    fn add(&mut self, o: &Self) {
        for (a, b) in self.0.iter_mut().zip(o.0) {
            *a += b;
        }
    }

    fn sum(a: &Self, b: &Self) -> Self {
        let mut q = *a;
        q.add(b);
        q
    }

    fn error(&self, p: [f64; 3]) -> f64 {
        let q = &self.0;
        let [x, y, z] = p;
        q[0] * x * x
            + 2.0 * q[1] * x * y
            + 2.0 * q[2] * x * z
            + 2.0 * q[3] * x
            + q[4] * y * y
            + 2.0 * q[5] * y * z
            + 2.0 * q[6] * y
            + q[7] * z * z
            + 2.0 * q[8] * z
            + q[9]
    }

    /// The point with the least error, when the matrix can be inverted.
    fn optimum(&self) -> Option<[f64; 3]> {
        let q = &self.0;
        let m = [[q[0], q[1], q[2]], [q[1], q[4], q[5]], [q[2], q[5], q[7]]];
        let b = [-q[3], -q[6], -q[8]];
        let det = m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
            - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
            + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
        if det.abs() < 1e-12 {
            return None;
        }
        let solve = |col: usize| {
            let mut n = m;
            for (row, value) in n.iter_mut().zip(b) {
                row[col] = value;
            }
            (n[0][0] * (n[1][1] * n[2][2] - n[1][2] * n[2][1])
                - n[0][1] * (n[1][0] * n[2][2] - n[1][2] * n[2][0])
                + n[0][2] * (n[1][0] * n[2][1] - n[1][1] * n[2][0]))
                / det
        };
        Some([solve(0), solve(1), solve(2)])
    }
}

fn v64(v: Vec3) -> [f64; 3] {
    [f64::from(v.x), f64::from(v.y), f64::from(v.z)]
}

fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn unit(a: [f64; 3]) -> Option<[f64; 3]> {
    let l = dot(a, a).sqrt();
    (l > 1e-12).then(|| [a[0] / l, a[1] / l, a[2] / l])
}

#[derive(Debug, PartialEq)]
struct Candidate {
    cost: f64,
    a: u32,
    b: u32,
    /// Versions of both ends when the cost was worked out; stale otherwise.
    stamp: (u32, u32),
    at: [f64; 3],
}

impl Eq for Candidate {}

impl Ord for Candidate {
    fn cmp(&self, o: &Self) -> Ordering {
        // BinaryHeap is a max-heap: the cheapest collapse must come out first.
        o.cost.total_cmp(&self.cost)
    }
}

impl PartialOrd for Candidate {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}

/// Simplifies `mesh` down to about `target` triangles (never below 4).
/// The mesh should be welded (shared vertices); a triangle soup does not
/// shrink.
pub fn simplify(mesh: &Mesh, target: usize) -> Mesh {
    let target = target.max(4);
    if mesh.triangles.len() <= target {
        return mesh.clone();
    }
    let mut pos: Vec<[f64; 3]> = mesh.vertices.iter().map(|&v| v64(v)).collect();
    let mut tris: Vec<[u32; 3]> = mesh.triangles.clone();
    let mut alive = vec![true; tris.len()];
    let mut live = tris.len();

    // Faces around each vertex.
    let mut faces: Vec<Vec<u32>> = vec![Vec::new(); pos.len()];
    for (i, t) in tris.iter().enumerate() {
        for &v in t {
            faces[v as usize].push(i as u32);
        }
    }

    // Quadrics: the planes of the faces around each vertex, by area.
    let mut quad = vec![Quadric::default(); pos.len()];
    let mut edge_faces: HashMap<(u32, u32), u32> = HashMap::new();
    for t in &tris {
        let (p0, p1, p2) = (pos[t[0] as usize], pos[t[1] as usize], pos[t[2] as usize]);
        let n = cross(sub(p1, p0), sub(p2, p0));
        let area = dot(n, n).sqrt() / 2.0;
        if let Some(n) = unit(n) {
            let q = Quadric::plane(n[0], n[1], n[2], -dot(n, p0), area);
            for &v in t {
                quad[v as usize].add(&q);
            }
        }
        for k in 0..3 {
            let (a, b) = (t[k], t[(k + 1) % 3]);
            *edge_faces.entry((a.min(b), a.max(b))).or_default() += 1;
        }
    }
    // Open edges: a heavy plane standing on the edge keeps the border in place.
    for t in &tris {
        let (p0, p1, p2) = (pos[t[0] as usize], pos[t[1] as usize], pos[t[2] as usize]);
        let Some(n) = unit(cross(sub(p1, p0), sub(p2, p0))) else {
            continue;
        };
        for k in 0..3 {
            let (a, b) = (t[k], t[(k + 1) % 3]);
            if edge_faces[&(a.min(b), a.max(b))] != 1 {
                continue;
            }
            let (pa, pb) = (pos[a as usize], pos[b as usize]);
            let along = sub(pb, pa);
            if let Some(side) = unit(cross(along, n)) {
                let w = dot(along, along) * 1000.0;
                let q = Quadric::plane(side[0], side[1], side[2], -dot(side, pa), w);
                quad[a as usize].add(&q);
                quad[b as usize].add(&q);
            }
        }
    }

    let mut version = vec![0u32; pos.len()];
    let candidate = |a: u32, b: u32, pos: &[[f64; 3]], quad: &[Quadric], version: &[u32]| {
        let q = Quadric::sum(&quad[a as usize], &quad[b as usize]);
        let (pa, pb) = (pos[a as usize], pos[b as usize]);
        let mid = [
            (pa[0] + pb[0]) / 2.0,
            (pa[1] + pb[1]) / 2.0,
            (pa[2] + pb[2]) / 2.0,
        ];
        // The optimum can fly off on nearly flat areas: keep it near the edge.
        let len = dot(sub(pb, pa), sub(pb, pa)).sqrt();
        let at = q
            .optimum()
            .filter(|o| dot(sub(*o, mid), sub(*o, mid)).sqrt() <= len)
            .unwrap_or_else(|| {
                [pa, pb, mid]
                    .into_iter()
                    .min_by(|x, y| q.error(*x).total_cmp(&q.error(*y)))
                    .expect("three points")
            });
        Candidate {
            cost: q.error(at).max(0.0),
            a,
            b,
            stamp: (version[a as usize], version[b as usize]),
            at,
        }
    };

    let mut heap = BinaryHeap::with_capacity(edge_faces.len());
    for &(a, b) in edge_faces.keys() {
        heap.push(candidate(a, b, &pos, &quad, &version));
    }

    while live > target {
        let Some(c) = heap.pop() else { break };
        let (a, b) = (c.a as usize, c.b as usize);
        if c.stamp != (version[a], version[b]) {
            continue;
        }
        // Faces that would turn over after the move are a no.
        let flips = |v: usize, other: u32| {
            faces[v].iter().any(|&f| {
                let f = f as usize;
                if !alive[f] || tris[f].contains(&other) {
                    return false;
                }
                let t = tris[f];
                let p = |i: u32| {
                    if i as usize == v {
                        c.at
                    } else {
                        pos[i as usize]
                    }
                };
                let before = cross(
                    sub(pos[t[1] as usize], pos[t[0] as usize]),
                    sub(pos[t[2] as usize], pos[t[0] as usize]),
                );
                let after = cross(sub(p(t[1]), p(t[0])), sub(p(t[2]), p(t[0])));
                dot(before, after) <= 0.0
            })
        };
        if flips(a, c.b) || flips(b, c.a) {
            continue;
        }

        // Move a to the new point and hand it b's faces.
        pos[a] = c.at;
        let qb = quad[b];
        quad[a].add(&qb);
        let moved = std::mem::take(&mut faces[b]);
        for f in moved {
            let fi = f as usize;
            if !alive[fi] {
                continue;
            }
            if tris[fi].contains(&c.a) {
                alive[fi] = false;
                live -= 1;
                continue;
            }
            for v in &mut tris[fi] {
                if *v == c.b {
                    *v = c.a;
                }
            }
            faces[a].push(f);
        }
        faces[a].retain(|&f| alive[f as usize]);
        version[a] += 1;
        version[b] += 1;

        // New costs for the edges around a.
        let mut around: Vec<u32> = faces[a]
            .iter()
            .flat_map(|&f| tris[f as usize])
            .filter(|&v| v != c.a)
            .collect();
        around.sort_unstable();
        around.dedup();
        for v in around {
            version[v as usize] += 1;
        }
        for &f in &faces[a] {
            let t = tris[f as usize];
            for k in 0..3 {
                let (x, y) = (t[k], t[(k + 1) % 3]);
                if x == c.a || y == c.a {
                    heap.push(candidate(x.min(y), x.max(y), &pos, &quad, &version));
                }
            }
        }
        // Edges between the neighbours changed version too: refresh them.
        for &f in &faces[a] {
            let t = tris[f as usize];
            for k in 0..3 {
                let (x, y) = (t[k], t[(k + 1) % 3]);
                if x != c.a && y != c.a {
                    heap.push(candidate(x.min(y), x.max(y), &pos, &quad, &version));
                }
            }
        }
    }

    // Keep only the vertices still in use.
    let mut remap = vec![u32::MAX; pos.len()];
    let mut out = Mesh::default();
    for (t, _) in tris.iter().zip(&alive).filter(|(_, a)| **a) {
        let mut tri = [0u32; 3];
        for (slot, &v) in tri.iter_mut().zip(t) {
            if remap[v as usize] == u32::MAX {
                remap[v as usize] = out.vertices.len() as u32;
                let p = pos[v as usize];
                out.vertices
                    .push(Vec3::new(p[0] as f32, p[1] as f32, p[2] as f32));
            }
            *slot = remap[v as usize];
        }
        out.triangles.push(tri);
    }
    out
}

/// Fast O(T) display-LOD simplifier using uniform 3D grid quadric vertex clustering.
///
/// Designed for multi-million-triangle meshes where heap-based QEM edge collapse
/// would stall interactive loading. Preserves overall silhouette and sharp creases
/// via clamped per-cell quadric optima (falling back to the vertex centroid), and
/// drops degenerate and duplicate triangles. The two faces of a wall thinner than a
/// cell stay apart, otherwise a thin shell would look pitted.
pub fn simplify_fast_lod(mesh: &Mesh, target: usize) -> Mesh {
    let target = target.max(4);
    if mesh.triangles.len() <= target || mesh.vertices.is_empty() {
        return mesh.clone();
    }
    let out = cluster(mesh, target, true);
    // Loose triangles share no edges, so nothing would merge: there only the cell counts.
    if out.triangles.len() > target.saturating_mul(4) {
        return cluster(mesh, target, false);
    }
    out
}

/// The vertex that stands for the group `v` belongs to.
fn root(parent: &mut [u32], mut v: u32) -> u32 {
    while parent[v as usize] != v {
        let up = parent[parent[v as usize] as usize];
        parent[v as usize] = up;
        v = up;
    }
    v
}

/// Merges the vertices of each grid cell. With `joined`, only those the surface
/// links inside the cell.
fn cluster(mesh: &Mesh, target: usize, joined: bool) -> Mesh {
    let tri_count = mesh.triangles.len();
    let Some(bounds) = mesh.bounds() else {
        return mesh.clone();
    };
    let size = bounds.size();
    let max_dim = size.x.max(size.y).max(size.z);
    if !max_dim.is_finite() || max_dim <= 1e-6 {
        return mesh.clone();
    }

    // Surface clustering scales as ~target^(1/2) cells per axis; compute cell size
    // scaled by bounding box extent and nudge slightly for dense organic meshes.
    let area_est = f64::from(size.x * size.y + size.y * size.z + size.x * size.z) * 2.0;
    let cell_size = if area_est > 1e-6 {
        (area_est / (target as f64 * 0.55)).sqrt() as f32
    } else {
        max_dim / (target as f32).sqrt()
    }
    .max(max_dim / 512.0);

    let inv_cell = 1.0 / cell_size;
    let min_x = bounds.min.x;
    let min_y = bounds.min.y;
    let min_z = bounds.min.z;

    let pack_key = |v: Vec3| -> u64 {
        let cx = ((v.x - min_x) * inv_cell).floor().clamp(0.0, 2097151.0) as u64;
        let cy = ((v.y - min_y) * inv_cell).floor().clamp(0.0, 2097151.0) as u64;
        let cz = ((v.z - min_z) * inv_cell).floor().clamp(0.0, 2097151.0) as u64;
        (cx << 42) | (cy << 21) | cz
    };

    #[derive(Default)]
    struct Cell {
        quad: Quadric,
        sum: [f64; 3],
        count: u32,
        lo: [f64; 3],
        hi: [f64; 3],
        has_bounds: bool,
    }

    let keys: Vec<u64> = mesh.vertices.iter().map(|&v| pack_key(v)).collect();
    let mut parent: Vec<u32> = (0..mesh.vertices.len() as u32).collect();
    if joined {
        for t in &mesh.triangles {
            for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                if keys[a as usize] == keys[b as usize] {
                    let (a, b) = (root(&mut parent, a), root(&mut parent, b));
                    parent[a.max(b) as usize] = a.min(b);
                }
            }
        }
    }

    let mut vert_cell = vec![0u32; mesh.vertices.len()];
    let mut cell_map: HashMap<u64, u32> = HashMap::with_capacity(target.min(mesh.vertices.len()));
    let mut cells: Vec<Cell> = Vec::with_capacity(target.min(mesh.vertices.len()));

    for (vi, &v) in mesh.vertices.iter().enumerate() {
        let key = if joined {
            u64::from(root(&mut parent, vi as u32))
        } else {
            keys[vi]
        };
        let cid = *cell_map.entry(key).or_insert_with(|| {
            let id = cells.len() as u32;
            cells.push(Cell::default());
            id
        });
        vert_cell[vi] = cid;
        let c = &mut cells[cid as usize];
        let p = v64(v);
        c.sum[0] += p[0];
        c.sum[1] += p[1];
        c.sum[2] += p[2];
        c.count += 1;
        if !c.has_bounds {
            c.lo = p;
            c.hi = p;
            c.has_bounds = true;
        } else {
            for ((&v, lo), hi) in p.iter().zip(&mut c.lo).zip(&mut c.hi) {
                *lo = lo.min(v);
                *hi = hi.max(v);
            }
        }
    }

    // Accumulate area-weighted face plane quadrics into the three cells touched by each triangle.
    for t in &mesh.triangles {
        let c0 = vert_cell[t[0] as usize];
        let c1 = vert_cell[t[1] as usize];
        let c2 = vert_cell[t[2] as usize];
        if c0 == c1 || c1 == c2 || c2 == c0 {
            continue;
        }
        let p0 = v64(mesh.vertices[t[0] as usize]);
        let p1 = v64(mesh.vertices[t[1] as usize]);
        let p2 = v64(mesh.vertices[t[2] as usize]);
        let n = cross(sub(p1, p0), sub(p2, p0));
        let area = dot(n, n).sqrt() * 0.5;
        if let Some(unit_n) = unit(n) {
            let q = Quadric::plane(unit_n[0], unit_n[1], unit_n[2], -dot(unit_n, p0), area);
            cells[c0 as usize].quad.add(&q);
            cells[c1 as usize].quad.add(&q);
            cells[c2 as usize].quad.add(&q);
        }
    }

    // Choose representative position per cell: clamped quadric optimum, else centroid.
    let mut out = Mesh {
        vertices: Vec::with_capacity(cells.len()),
        triangles: Vec::with_capacity(tri_count.min(target * 2)),
    };
    let margin = f64::from(cell_size) * 0.25;
    for c in &cells {
        let inv = 1.0 / f64::from(c.count.max(1));
        let centroid = [c.sum[0] * inv, c.sum[1] * inv, c.sum[2] * inv];
        let chosen = c
            .quad
            .optimum()
            .filter(|p| {
                p.iter().all(|v| v.is_finite())
                    && (0..3).all(|k| p[k] >= c.lo[k] - margin && p[k] <= c.hi[k] + margin)
            })
            .unwrap_or(centroid);
        out.vertices.push(Vec3::new(
            chosen[0] as f32,
            chosen[1] as f32,
            chosen[2] as f32,
        ));
    }

    // Remap and deduplicate triangles across cells.
    let mut seen: std::collections::HashSet<(u32, u32, u32)> =
        std::collections::HashSet::with_capacity(target);
    for t in &mesh.triangles {
        let a = vert_cell[t[0] as usize];
        let b = vert_cell[t[1] as usize];
        let c = vert_cell[t[2] as usize];
        if a == b || b == c || c == a {
            continue;
        }
        // Canonical rotation preserving winding order.
        let key = if a < b && a < c {
            (a, b, c)
        } else if b < c {
            (b, c, a)
        } else {
            (c, a, b)
        };
        if seen.insert(key) {
            out.triangles.push([a, b, c]);
        }
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::primitives::Primitive;

    #[test]
    fn halves_a_sphere_and_keeps_its_size() {
        let sphere = Primitive::Sphere.mesh(20.0);
        let before = sphere.triangles.len();
        let out = simplify(&sphere, before / 4);
        assert!(
            out.triangles.len() <= before / 4 + 2,
            "{}",
            out.triangles.len()
        );
        let (a, b) = (sphere.bounds().unwrap(), out.bounds().unwrap());
        for (x, y) in [(a.min.x, b.min.x), (a.max.z, b.max.z), (a.max.y, b.max.y)] {
            assert!((x - y).abs() < 1.0, "{x} vs {y}");
        }
        let r = out.report();
        assert!(r.is_watertight, "still closed");
        // Volume within 5%.
        let (va, vb) = (sphere.report().volume_mm3, r.volume_mm3);
        assert!((va - vb).abs() / va < 0.05, "{va} vs {vb}");
    }

    #[test]
    fn flat_caps_keep_the_height_of_a_cylinder() {
        // The caps are fans of thin triangles: they go first, the height stays.
        let cyl = Primitive::Cylinder.mesh(20.0);
        let out = simplify(&cyl, cyl.triangles.len() / 2);
        let (a, b) = (cyl.bounds().unwrap(), out.bounds().unwrap());
        assert!((a.max.z - b.max.z).abs() < 1e-3 && (a.min.z - b.min.z).abs() < 1e-3);
        let (va, vb) = (cyl.report().volume_mm3, out.report().volume_mm3);
        assert!((va - vb).abs() / va < 0.02, "{va} vs {vb}");
    }

    #[test]
    fn small_meshes_come_back_unchanged() {
        let cube = crate::mesh::tests::cube(10.0);
        assert_eq!(simplify(&cube, 100).triangles, cube.triangles);
    }

    #[test]
    fn fast_lod_shrinks_dense_sphere_and_keeps_bounds() {
        let segs = 120usize;
        let mut mesh = Mesh::default();
        let r = 25.0f32;
        for i in 0..=segs {
            let theta = std::f32::consts::PI * (i as f32 / segs as f32);
            let (st, ct) = theta.sin_cos();
            for j in 0..segs {
                let phi = 2.0 * std::f32::consts::PI * (j as f32 / segs as f32);
                let (sp, cp) = phi.sin_cos();
                mesh.vertices
                    .push(Vec3::new(r * st * cp, r * st * sp, r * ct));
            }
        }
        for i in 0..segs {
            for j in 0..segs {
                let j2 = (j + 1) % segs;
                let a = (i * segs + j) as u32;
                let b = ((i + 1) * segs + j) as u32;
                let c = ((i + 1) * segs + j2) as u32;
                let d = (i * segs + j2) as u32;
                mesh.triangles.push([a, b, c]);
                mesh.triangles.push([a, c, d]);
            }
        }
        let before = mesh.triangles.len();
        let target = 4_000;
        let lod = simplify_fast_lod(&mesh, target);
        assert!(
            lod.triangles.len() < before / 2,
            "got {} from {before}",
            lod.triangles.len()
        );
        assert!(lod.triangles.len() > 200);
        let ba = mesh.bounds().unwrap();
        let bb = lod.bounds().unwrap();
        assert!((ba.min.x - bb.min.x).abs() < 2.0);
        assert!((ba.max.x - bb.max.x).abs() < 2.0);
        assert!((ba.min.z - bb.min.z).abs() < 2.0);
        assert!((ba.max.z - bb.max.z).abs() < 2.0);
    }

    /// A wavy sheet `thick` mm thick, `n` squares to a side.
    fn sheet(n: u32, thick: f32) -> Mesh {
        let mut mesh = Mesh::default();
        for z in [0.0, thick] {
            for i in 0..=n {
                for j in 0..=n {
                    let (x, y) = (i as f32 * 0.25, j as f32 * 0.25);
                    let wave = (x * 0.15).sin() * 3.0;
                    mesh.vertices.push(Vec3::new(x, y, z + wave));
                }
            }
        }
        let side = n + 1;
        let top = side * side;
        for i in 0..n {
            for j in 0..n {
                let (a, b) = (i * side + j, (i + 1) * side + j);
                mesh.triangles.push([a, b + 1, b]);
                mesh.triangles.push([a, a + 1, b + 1]);
                mesh.triangles.push([top + a, top + b, top + b + 1]);
                mesh.triangles.push([top + a, top + b + 1, top + a + 1]);
            }
        }
        mesh
    }

    #[test]
    fn fast_lod_keeps_the_faces_of_a_thin_wall_apart() {
        let wall = sheet(160, 0.6);
        let lod = simplify_fast_lod(&wall, 3_000);
        assert!(lod.triangles.len() < wall.triangles.len() / 4);
        // Merged faces land halfway, in the middle of the wall: those are the dents.
        for v in &lod.vertices {
            let over = v.z - (v.x * 0.15).sin() * 3.0;
            assert!(over.abs().min((over - 0.6).abs()) < 0.15, "{over} at {v:?}");
        }
    }

    #[test]
    fn fast_lod_still_shrinks_loose_triangles() {
        let wall = sheet(160, 0.6);
        let mut loose = Mesh::default();
        for t in &wall.triangles {
            let at = loose.vertices.len() as u32;
            loose
                .vertices
                .extend(t.iter().map(|&v| wall.vertices[v as usize]));
            loose.triangles.push([at, at + 1, at + 2]);
        }
        let lod = simplify_fast_lod(&loose, 3_000);
        assert!(lod.triangles.len() < loose.triangles.len() / 4);
    }
}
