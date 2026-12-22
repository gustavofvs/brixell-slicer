//! Normals for the screen: curved surfaces come out smooth and real edges
//! stay sharp, as in Orca. Printing never uses this.

use crate::{Mesh, Vec3};
use rayon::prelude::*;

/// A mesh ready to draw: the same triangles in the same order, with a vertex
/// repeated where an edge needs a normal for each side.
#[derive(Debug, Clone, Default)]
pub struct Shaded {
    pub vertices: Vec<Vec3>,
    /// Unit normal × 127 (the fourth number only pads).
    pub normals: Vec<[i8; 4]>,
    pub triangles: Vec<[u32; 3]>,
}

/// Around a vertex shared by more triangles than this (the tip of a cone),
/// they are gathered by the first similar one instead of compared in pairs.
const FAN: usize = 24;

/// The normals made for a run of vertices (with the vertex of each), and which
/// of them each of their corners takes.
type Block = (Vec<(u32, [i8; 4])>, Vec<u32>);

/// Shades `mesh`, keeping as edges the bends sharper than `crease` degrees.
pub fn shade(mesh: &Mesh, crease: f32) -> Shaded {
    let limit = crease.to_radians().cos();
    let n = mesh.vertices.len();
    let faces: Vec<[f32; 3]> = mesh
        .triangles
        .par_iter()
        .map(|t| {
            let [a, b, c] = t.map(|i| point(mesh.vertices[i as usize]));
            unit(cross(sub(b, a), sub(c, a)))
        })
        .collect();

    // The corners (triangle × 3 + which) of each vertex, one list after the other.
    let mut first = vec![0u32; n + 1];
    for &v in mesh.triangles.iter().flatten() {
        first[v as usize + 1] += 1;
    }
    for i in 0..n {
        first[i + 1] += first[i];
    }
    let mut next = first.clone();
    let mut corners = vec![0u32; mesh.triangles.len() * 3];
    for (corner, &v) in mesh.triangles.iter().flatten().enumerate() {
        let at = &mut next[v as usize];
        corners[*at as usize] = corner as u32;
        *at += 1;
    }

    const BLOCK: usize = 8192;
    let blocks: Vec<Block> = (0..n.div_ceil(BLOCK))
        .into_par_iter()
        .map(|b| {
            let mut made: Vec<(u32, [i8; 4])> = Vec::with_capacity(BLOCK + BLOCK / 4);
            let mut taken = Vec::with_capacity(BLOCK * 6);
            let mut around: Vec<([f32; 3], f32)> = Vec::new();
            for v in b * BLOCK..((b + 1) * BLOCK).min(n) {
                let mine = &corners[first[v] as usize..first[v + 1] as usize];
                around.clear();
                around.extend(mine.iter().map(|&c| {
                    let t = mesh.triangles[c as usize / 3];
                    let k = c as usize % 3;
                    let at = |k: usize| point(mesh.vertices[t[k % 3] as usize]);
                    (faces[c as usize / 3], angle(at(k), at(k + 1), at(k + 2)))
                }));
                normals_at(&around, limit, |normal| {
                    let packed = pack(normal);
                    let own = made.iter().rev().take_while(|m| m.0 == v as u32);
                    let back = own.clone().position(|m| m.1 == packed);
                    taken.push(match back {
                        Some(back) => made.len() - 1 - back,
                        None => {
                            made.push((v as u32, packed));
                            made.len() - 1
                        }
                    } as u32);
                });
            }
            (made, taken)
        })
        .collect();

    let total = blocks.iter().map(|b| b.0.len()).sum();
    let mut out = Shaded {
        vertices: Vec::with_capacity(total),
        normals: Vec::with_capacity(total),
        triangles: vec![[0; 3]; mesh.triangles.len()],
    };
    let mut corner = corners.iter();
    for (made, taken) in blocks {
        let base = out.vertices.len() as u32;
        for (at, &c) in taken.into_iter().zip(corner.by_ref()) {
            out.triangles[c as usize / 3][c as usize % 3] = base + at;
        }
        for (v, normal) in made {
            out.vertices.push(mesh.vertices[v as usize]);
            out.normals.push(normal);
        }
    }
    out
}

/// Gives `take` the normal of each corner around a vertex, from the normal of
/// its triangle and its angle there.
fn normals_at(around: &[([f32; 3], f32)], limit: f32, mut take: impl FnMut([f32; 3])) {
    let sum = |faces: &mut dyn Iterator<Item = &([f32; 3], f32)>| {
        faces.fold([0.0; 3], |s, (n, weight)| add(s, scale(*n, *weight)))
    };
    let all = unit(sum(&mut around.iter()));
    // Most vertices sit on a smooth surface, where every pair is close enough.
    let half = ((1.0 + limit) * 0.5).max(0.0).sqrt();
    if around.iter().all(|(n, _)| dot(*n, all) >= half) {
        around.iter().for_each(|_| take(all));
        return;
    }
    if around.len() <= FAN {
        for (own, _) in around {
            let near = sum(&mut around.iter().filter(|(n, _)| dot(*n, *own) >= limit));
            // A triangle without area has no side of its own.
            take(if dot(near, near) > 0.0 {
                unit(near)
            } else {
                all
            });
        }
        return;
    }
    let mut groups: Vec<([f32; 3], [f32; 3])> = Vec::new();
    let mut taken = Vec::with_capacity(around.len());
    for (n, weight) in around {
        let at = groups
            .iter()
            .position(|(like, _)| dot(*like, *n) >= limit)
            .unwrap_or_else(|| {
                groups.push((*n, [0.0; 3]));
                groups.len() - 1
            });
        groups[at].1 = add(groups[at].1, scale(*n, *weight));
        taken.push(at);
    }
    for at in taken {
        take(unit(groups[at].1));
    }
}

fn pack(n: [f32; 3]) -> [i8; 4] {
    let [x, y, z] = n.map(|v| (v * 127.0).round() as i8);
    [x, y, z, 0]
}

fn point(v: Vec3) -> [f32; 3] {
    [v.x, v.y, v.z]
}

fn add(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    std::array::from_fn(|i| a[i] + b[i])
}

fn sub(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    std::array::from_fn(|i| a[i] - b[i])
}

fn scale(a: [f32; 3], by: f32) -> [f32; 3] {
    a.map(|v| v * by)
}

fn dot(a: [f32; 3], b: [f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

/// Length one, or zero when it has no direction.
fn unit(a: [f32; 3]) -> [f32; 3] {
    let len = dot(a, a).sqrt();
    if len > 0.0 {
        scale(a, 1.0 / len)
    } else {
        [0.0; 3]
    }
}

/// The angle at `p` between `a` and `b`: weighing by it makes the normal the
/// same however the surface was cut into triangles.
fn angle(p: [f32; 3], a: [f32; 3], b: [f32; 3]) -> f32 {
    dot(unit(sub(a, p)), unit(sub(b, p)))
        .clamp(-1.0, 1.0)
        .acos()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Primitive;

    fn normal(s: &Shaded, corner: u32) -> [f32; 3] {
        let [x, y, z, _] = s.normals[corner as usize];
        [x, y, z].map(|v| f32::from(v) / 127.0)
    }

    #[test]
    fn a_cube_keeps_its_edges() {
        let cube = Primitive::Cube.mesh(10.0);
        let s = shade(&cube, 35.0);
        assert_eq!(s.vertices.len(), 24);
        for (t, before) in s.triangles.iter().zip(&cube.triangles) {
            assert_eq!(
                t.map(|i| s.vertices[i as usize]),
                before.map(|i| cube.vertices[i as usize]),
                "same triangles in the same order"
            );
            let n = normal(&s, t[0]);
            assert!(n.iter().filter(|v| v.abs() > 0.99).count() == 1);
            assert!(t.iter().all(|&i| normal(&s, i) == n));
        }
    }

    #[test]
    fn a_sphere_is_smooth_all_around() {
        let sphere = Primitive::Sphere.mesh(20.0);
        let s = shade(&sphere, 35.0);
        assert_eq!(s.vertices.len(), sphere.vertices.len());
        let b = sphere.bounds().unwrap().center();
        for (v, n) in s.vertices.iter().zip(&s.normals) {
            let out = unit(sub(point(*v), point(b)));
            let n = [n[0], n[1], n[2]].map(|v| f32::from(v) / 127.0);
            assert!(dot(out, n) > 0.98);
        }
    }

    #[test]
    fn a_cylinder_is_round_with_sharp_rims() {
        let s = shade(&Primitive::Cylinder.mesh(20.0), 35.0);
        for t in &s.triangles {
            let n = t.map(|i| normal(&s, i));
            let flat = n.iter().filter(|n| n[2].abs() > 0.99).count();
            let side = n.iter().filter(|n| n[2].abs() < 0.01).count();
            assert!(flat == 3 || side == 3, "{n:?}");
        }
    }
}
