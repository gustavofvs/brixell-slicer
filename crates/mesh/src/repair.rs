use crate::geometry::Vec3;
use crate::mesh::Mesh;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairReport {
    pub removed_degenerate: usize,
    pub welded_vertices: usize,
    pub flipped_normals: bool,
    pub removed_duplicate_faces: usize,
    pub filled_holes: usize,
    pub watertight_after: bool,
}

/// Repairs common mesh defects deterministically: welds near-duplicate vertices,
/// drops degenerate and duplicate faces, fixes inverted winding, and fills simple
/// boundary loops with earcut triangulation.
pub fn repair_mesh(mesh: &Mesh) -> (Mesh, RepairReport) {
    let mut report = RepairReport {
        removed_degenerate: 0,
        welded_vertices: 0,
        flipped_normals: false,
        removed_duplicate_faces: 0,
        filled_holes: 0,
        watertight_after: false,
    };

    if mesh.triangles.is_empty() || mesh.vertices.is_empty() {
        return (Mesh::default(), report);
    }

    // 1. Weld near-duplicate vertices on a 1e-4 mm grid.
    let mut vertices: Vec<Vec3> = Vec::with_capacity(mesh.vertices.len());
    let mut remap: Vec<u32> = Vec::with_capacity(mesh.vertices.len());
    let mut grid: HashMap<[i64; 3], u32> = HashMap::with_capacity(mesh.vertices.len());

    for &v in &mesh.vertices {
        if !v.is_finite() {
            remap.push(0);
            continue;
        }
        let key = [
            (v.x * 10_000.0).round() as i64,
            (v.y * 10_000.0).round() as i64,
            (v.z * 10_000.0).round() as i64,
        ];
        if let Some(&idx) = grid.get(&key) {
            remap.push(idx);
            report.welded_vertices += 1;
        } else {
            let idx = u32::try_from(vertices.len()).unwrap_or(u32::MAX);
            vertices.push(v);
            grid.insert(key, idx);
            remap.push(idx);
        }
    }

    // 2. Drop degenerate and duplicate faces.
    let mut triangles: Vec<[u32; 3]> = Vec::with_capacity(mesh.triangles.len());
    let mut seen_faces: HashSet<[u32; 3]> = HashSet::with_capacity(mesh.triangles.len());

    for &tri in &mesh.triangles {
        let a = remap[tri[0] as usize];
        let b = remap[tri[1] as usize];
        let c = remap[tri[2] as usize];
        if a == b || b == c || c == a {
            report.removed_degenerate += 1;
            continue;
        }
        let va = vertices[a as usize];
        let vb = vertices[b as usize];
        let vc = vertices[c as usize];
        if (vb - va).cross(vc - va).length() < 1e-6 {
            report.removed_degenerate += 1;
            continue;
        }
        let mut sorted = [a, b, c];
        sorted.sort_unstable();
        if !seen_faces.insert(sorted) {
            report.removed_duplicate_faces += 1;
            continue;
        }
        triangles.push([a, b, c]);
    }

    let mut repaired = Mesh {
        vertices,
        triangles,
    };

    // 3. Cap open boundary loops before checking signed volume.
    report.filled_holes = fill_boundary_loops(&mut repaired);

    // 4. Flip winding if the repaired shell still points inward.
    if repaired.report().is_inverted {
        for tri in &mut repaired.triangles {
            tri.swap(1, 2);
        }
        report.flipped_normals = true;
    }

    report.watertight_after = repaired.report().is_watertight;
    (repaired, report)
}

fn fill_boundary_loops(mesh: &mut Mesh) -> usize {
    let mut directed_edges: HashMap<(u32, u32), usize> = HashMap::new();
    let mut undirected: HashMap<(u32, u32), usize> = HashMap::new();

    for &tri in &mesh.triangles {
        for (u, v) in [(tri[0], tri[1]), (tri[1], tri[2]), (tri[2], tri[0])] {
            *directed_edges.entry((u, v)).or_insert(0) += 1;
            let key = if u < v { (u, v) } else { (v, u) };
            *undirected.entry(key).or_insert(0) += 1;
        }
    }

    // Collect open half-edges; the cap triangle runs in the reverse direction `(v -> u)`.
    let mut next_map: HashMap<u32, Vec<u32>> = HashMap::new();
    for &(u, v) in directed_edges.keys() {
        let key = if u < v { (u, v) } else { (v, u) };
        if undirected.get(&key).copied() == Some(1) {
            next_map.entry(v).or_default().push(u);
        }
    }

    if next_map.is_empty() {
        return 0;
    }

    let mut visited: HashSet<(u32, u32)> = HashSet::new();
    let mut filled = 0usize;

    let starts: Vec<u32> = next_map.keys().copied().collect();
    for start in starts {
        let Some(first_neighbors) = next_map.get(&start) else {
            continue;
        };
        for &next0 in first_neighbors {
            if visited.contains(&(start, next0)) {
                continue;
            }
            let mut loop_verts = vec![start];
            let mut prev = start;
            let mut curr = next0;
            visited.insert((prev, curr));
            let mut closed = false;

            for _ in 0..512 {
                if curr == start {
                    closed = true;
                    break;
                }
                loop_verts.push(curr);
                let Some(nexts) = next_map.get(&curr) else {
                    break;
                };
                let Some(&nxt) = nexts.iter().find(|&&cand| !visited.contains(&(curr, cand)))
                else {
                    break;
                };
                visited.insert((curr, nxt));
                prev = curr;
                curr = nxt;
            }
            let _ = prev;

            if !closed || loop_verts.len() < 3 {
                continue;
            }

            if triangulate_loop(mesh, &loop_verts) {
                filled += 1;
            }
        }
    }

    filled
}

fn triangulate_loop(mesh: &mut Mesh, loop_verts: &[u32]) -> bool {
    if loop_verts.len() == 3 {
        mesh.triangles
            .push([loop_verts[0], loop_verts[1], loop_verts[2]]);
        return true;
    }

    // Newell's method gives the loop's consistent normal direction.
    let mut normal = Vec3::default();
    let n = loop_verts.len();
    for i in 0..n {
        let a = mesh.vertices[loop_verts[i] as usize];
        let b = mesh.vertices[loop_verts[(i + 1) % n] as usize];
        normal.x += (a.y - b.y) * (a.z + b.z);
        normal.y += (a.z - b.z) * (a.x + b.x);
        normal.z += (a.x - b.x) * (a.y + b.y);
    }
    let nlen = normal.length();
    if nlen < 1e-6 {
        return false;
    }
    let n_unit = normal * (1.0 / nlen);
    let ref_vec = if n_unit.z.abs() < 0.9 {
        Vec3::new(0.0, 0.0, 1.0)
    } else {
        Vec3::new(1.0, 0.0, 0.0)
    };
    let u_axis = ref_vec.cross(n_unit);
    let u_len = u_axis.length();
    if u_len < 1e-6 {
        return false;
    }
    let u_unit = u_axis * (1.0 / u_len);
    let v_unit = n_unit.cross(u_unit);
    let origin = mesh.vertices[loop_verts[0] as usize];

    let mut coords = Vec::with_capacity(n * 2);
    for &vi in loop_verts {
        let rel = mesh.vertices[vi as usize] - origin;
        coords.push(f64::from(rel.dot(u_unit)));
        coords.push(f64::from(rel.dot(v_unit)));
    }

    let Ok(indices) = earcutr::earcut(&coords, &[], 2) else {
        return false;
    };
    if indices.len() < 3 {
        return false;
    }

    for chunk in indices.as_chunks::<3>().0 {
        let i0 = loop_verts[chunk[0]];
        let i1 = loop_verts[chunk[1]];
        let i2 = loop_verts[chunk[2]];
        let va = mesh.vertices[i0 as usize];
        let vb = mesh.vertices[i1 as usize];
        let vc = mesh.vertices[i2 as usize];
        let tri_n = (vb - va).cross(vc - va);
        if tri_n.dot(n_unit) >= 0.0 {
            mesh.triangles.push([i0, i1, i2]);
        } else {
            mesh.triangles.push([i0, i2, i1]);
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh::tests::cube;

    #[test]
    fn repairs_inverted_degenerate_duplicate_and_open_hole_cube() {
        let mut broken = cube(10.0);
        // Remove the top face (2 triangles = 1 quad hole).
        broken.triangles.remove(2);
        broken.triangles.remove(2);
        // Flip remaining triangles inside-out.
        for t in &mut broken.triangles {
            t.swap(1, 2);
        }
        // Add a duplicate triangle and a degenerate one.
        broken.triangles.push(broken.triangles[0]);
        broken.triangles.push([0, 0, 1]);

        let (repaired, report) = repair_mesh(&broken);
        assert_eq!(report.removed_degenerate, 1);
        assert_eq!(report.removed_duplicate_faces, 1);
        assert_eq!(report.filled_holes, 1);
        assert!(report.flipped_normals);
        assert!(report.watertight_after);
        assert!(repaired.report().is_watertight);
        assert!(!repaired.report().is_inverted);
    }
}
