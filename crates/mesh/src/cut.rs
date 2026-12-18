//! Cutting a mesh in two with a horizontal plane, like the cut tool of Orca
//! and Anycubic Slicer Next. Each half gets a flat cap where it was cut, so
//! both stay closed and print as solids.

use std::collections::HashMap;

use crate::geometry::Vec3;
use crate::mesh::{Mesh, MeshBuilder};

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
/// plane crosses (holes included); an open mesh still splits, with open caps
/// where its outline doesn't close.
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
    // Cut outline pieces, as the edges they cross.
    let mut links: Vec<(Edge, Edge)> = Vec::new();
    let edge = |a: u32, b: u32| (a.min(b), a.max(b));

    for &[a, b, c] in &mesh.triangles {
        let ids = [a, b, c];
        let up = ids.map(|i| side[i as usize] > 0.0);
        let count = up.iter().filter(|&&u| u).count();
        let v = |i: u32| mesh.vertices[i as usize];
        if count == 3 {
            above.triangle(v(a), v(b), v(c));
            continue;
        }
        if count == 0 {
            below.triangle(v(a), v(b), v(c));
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
        lone.triangle(v(l), pm, pn);
        pair.triangle(pm, v(m), v(n));
        pair.triangle(pm, v(n), pn);
        links.push((edge(l, m), edge(l, n)));
    }

    let loops = outline_loops(&links, |e| crossing[&e]);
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

/// Chains the outline pieces into closed loops of points. Pieces that don't
/// close (an open mesh) are left out.
fn outline_loops(links: &[(Edge, Edge)], at: impl Fn(Edge) -> Vec3) -> Vec<Vec<Vec3>> {
    let mut next: HashMap<Edge, Vec<Edge>> = HashMap::new();
    for &(p, q) in links {
        next.entry(p).or_default().push(q);
        next.entry(q).or_default().push(p);
    }
    let mut loops = Vec::new();
    let mut used: HashMap<Edge, bool> = HashMap::new();
    for &(start, _) in links {
        if used.get(&start).copied().unwrap_or(false) {
            continue;
        }
        let mut chain = vec![start];
        used.insert(start, true);
        let mut prev = start;
        let mut current = next[&start][0];
        let closed = loop {
            if current == start {
                break true;
            }
            if used.get(&current).copied().unwrap_or(false) {
                break false;
            }
            used.insert(current, true);
            chain.push(current);
            let Some(&following) = next[&current].iter().find(|&&e| e != prev) else {
                break false;
            };
            prev = current;
            current = following;
        };
        if closed && chain.len() >= 3 {
            loops.push(chain.into_iter().map(&at).collect());
        }
    }
    loops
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

/// Fills the cut outlines: loops inside an even number of others are solid,
/// the ones directly inside them are their holes. The cap faces up on the
/// part below and down on the part above.
fn cap(builder: &mut MeshBuilder, loops: &[Vec<Vec3>], facing_up: bool) {
    let depth: Vec<usize> = loops
        .iter()
        .enumerate()
        .map(|(i, l)| {
            loops
                .iter()
                .enumerate()
                .filter(|&(j, o)| j != i && contains(o, l[0]))
                .count()
        })
        .collect();
    for (i, outer) in loops.iter().enumerate() {
        if depth[i] % 2 == 1 {
            continue;
        }
        let holes: Vec<&Vec<Vec3>> = loops
            .iter()
            .enumerate()
            .filter(|&(j, h)| depth[j] == depth[i] + 1 && contains(outer, h[0]))
            .map(|(_, h)| h)
            .collect();
        let mut points: Vec<Vec3> = outer.clone();
        let mut hole_starts = Vec::with_capacity(holes.len());
        for h in &holes {
            hole_starts.push(points.len());
            points.extend_from_slice(h);
        }
        let flat: Vec<f64> = points
            .iter()
            .flat_map(|p| [f64::from(p.x), f64::from(p.y)])
            .collect();
        let Ok(tris) = earcutr::earcut(&flat, &hole_starts, 2) else {
            continue;
        };
        for t in tris.chunks_exact(3) {
            let [a, b, c] = [points[t[0]], points[t[1]], points[t[2]]];
            let up = area(&[a, b, c]) > 0.0;
            if up == facing_up {
                builder.triangle(a, b, c);
            } else {
                builder.triangle(a, c, b);
            }
        }
    }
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
