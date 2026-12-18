//! Splits a mesh into its loose parts: groups of triangles that share no
//! vertex with the rest (several pieces exported in one STL, for example).
//! A cavity (an inward-facing shell inside another) stays with its outer part.

use crate::mesh::Mesh;

/// The loose parts, biggest first. A mesh in one piece gives one part.
pub fn split_parts(mesh: &Mesh) -> Vec<Mesh> {
    let n = mesh.vertices.len();
    let mut parent: Vec<u32> = (0..n as u32).collect();
    fn find(parent: &mut [u32], mut x: u32) -> u32 {
        while parent[x as usize] != x {
            parent[x as usize] = parent[parent[x as usize] as usize];
            x = parent[x as usize];
        }
        x
    }
    for t in &mesh.triangles {
        for &v in &t[1..] {
            let (a, b) = (find(&mut parent, t[0]), find(&mut parent, v));
            if a != b {
                parent[a.max(b) as usize] = a.min(b);
            }
        }
    }

    // Triangles by component, in first-seen order.
    let mut slot = vec![u32::MAX; n];
    let mut groups: Vec<Vec<[u32; 3]>> = Vec::new();
    for t in &mesh.triangles {
        let root = find(&mut parent, t[0]) as usize;
        if slot[root] == u32::MAX {
            slot[root] = groups.len() as u32;
            groups.push(Vec::new());
        }
        groups[slot[root] as usize].push(*t);
    }

    let mut parts: Vec<Mesh> = groups
        .into_iter()
        .map(|tris| compact(mesh, &tris))
        .filter(|m| m.report().surface_area_mm2 > 1e-9)
        .collect();

    // Put each cavity back into the smallest outward part that holds it.
    let signed = |m: &Mesh| {
        let r = m.report();
        if r.is_inverted {
            -r.volume_mm3
        } else {
            r.volume_mm3
        }
    };
    let (mut cavities, mut solids): (Vec<Mesh>, Vec<Mesh>) =
        parts.drain(..).partition(|m| signed(m) < 0.0);
    solids.sort_by(|a, b| signed(b).total_cmp(&signed(a)));
    for cavity in cavities.drain(..) {
        let cb = cavity.bounds().expect("non-empty");
        let holder = solids.iter_mut().rev().find(|s| {
            s.bounds().is_some_and(|sb| {
                sb.min.x <= cb.min.x
                    && sb.min.y <= cb.min.y
                    && sb.min.z <= cb.min.z
                    && sb.max.x >= cb.max.x
                    && sb.max.y >= cb.max.y
                    && sb.max.z >= cb.max.z
            })
        });
        match holder {
            Some(s) => s.append(&cavity),
            None => solids.push(cavity),
        }
    }
    solids
}

/// A mesh with only `tris` and the vertices they use.
fn compact(mesh: &Mesh, tris: &[[u32; 3]]) -> Mesh {
    let mut map = std::collections::HashMap::new();
    let mut out = Mesh::default();
    for t in tris {
        let mut nt = [0u32; 3];
        for (k, &v) in t.iter().enumerate() {
            nt[k] = *map.entry(v).or_insert_with(|| {
                out.vertices.push(mesh.vertices[v as usize]);
                (out.vertices.len() - 1) as u32
            });
        }
        out.triangles.push(nt);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geometry::Transform;
    use crate::mesh::tests::cube;

    fn shift(x: f32, y: f32, z: f32) -> Transform {
        Transform {
            m: [[1.0, 0.0, 0.0, x], [0.0, 1.0, 0.0, y], [0.0, 0.0, 1.0, z]],
        }
    }

    fn moved(m: &Mesh, x: f32) -> Mesh {
        m.transformed(&shift(x, 0.0, 0.0))
    }

    #[test]
    fn two_cubes_become_two_parts_biggest_first() {
        let mut both = cube(10.0);
        both.append(&moved(&cube(20.0), 30.0));
        let parts = split_parts(&both);
        assert_eq!(parts.len(), 2);
        assert!((parts[0].report().volume_mm3 - 8000.0).abs() < 1e-2);
        assert!((parts[1].report().volume_mm3 - 1000.0).abs() < 1e-2);
        assert!(parts.iter().all(|p| p.report().is_watertight));
    }

    #[test]
    fn one_piece_stays_whole() {
        assert_eq!(split_parts(&cube(10.0)).len(), 1);
    }

    #[test]
    fn a_cavity_stays_inside_its_part() {
        // 20 mm box with a 10 mm hollow in the middle (inner shell faces inward).
        let mut hollow = cube(20.0);
        let inner = cube(10.0).transformed(&shift(5.0, 5.0, 5.0));
        let flipped = Mesh {
            vertices: inner.vertices.clone(),
            triangles: inner.triangles.iter().map(|&[a, b, c]| [a, c, b]).collect(),
        };
        hollow.append(&flipped);
        let parts = split_parts(&hollow);
        assert_eq!(parts.len(), 1);
        assert!((parts[0].report().volume_mm3 - 7000.0).abs() < 1e-2);
    }
}
