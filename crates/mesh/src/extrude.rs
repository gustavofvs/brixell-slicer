//! Flat shapes made solid: an outline (with holes) pushed up into a closed
//! part. Used by SVG import and 3D text.

use crate::geometry::Vec3;
use crate::mesh::Mesh;

/// One flat shape: the outer border first, then its holes. Points in mm.
pub type Outline = Vec<Vec<[f64; 2]>>;

fn signed_area(c: &[[f64; 2]]) -> f64 {
    let mut a = 0.0;
    for i in 0..c.len() {
        let p = c[i];
        let q = c[(i + 1) % c.len()];
        a += p[0] * q[1] - q[0] * p[1];
    }
    a / 2.0
}

/// Pushes each shape up from z = 0 to `height`, giving one closed mesh with
/// outward faces. Borders may run either way round; holes are made to run
/// against their outer border.
pub fn extrude(shapes: &[Outline], height: f64) -> Mesh {
    let mut mesh = Mesh::default();
    let h = height as f32;
    for shape in shapes {
        let Some(outer) = shape.first() else { continue };
        if outer.len() < 3 {
            continue;
        }
        // Outer counter-clockwise, holes clockwise.
        let mut loops: Vec<Vec<[f64; 2]>> = Vec::with_capacity(shape.len());
        for (i, c) in shape.iter().enumerate() {
            if c.len() < 3 {
                continue;
            }
            let ccw = signed_area(c) > 0.0;
            let mut c = c.clone();
            if (i == 0) != ccw {
                c.reverse();
            }
            loops.push(c);
        }
        if loops.is_empty() {
            continue;
        }
        let mut flat: Vec<f64> = Vec::new();
        let mut holes: Vec<usize> = Vec::new();
        for (i, c) in loops.iter().enumerate() {
            if i > 0 {
                holes.push(flat.len() / 2);
            }
            for p in c {
                flat.extend_from_slice(p);
            }
        }
        let Ok(tris) = earcutr::earcut(&flat, &holes, 2) else {
            continue;
        };
        let base = mesh.vertices.len() as u32;
        let n = (flat.len() / 2) as u32;
        for p in flat.as_chunks::<2>().0 {
            mesh.vertices.push(Vec3::new(p[0] as f32, p[1] as f32, 0.0));
        }
        for p in flat.as_chunks::<2>().0 {
            mesh.vertices.push(Vec3::new(p[0] as f32, p[1] as f32, h));
        }
        // All triangles run the same way round. Asking each one would get the
        // slivers wrong, whose area is zero.
        let corner = |i: usize| [flat[2 * i], flat[2 * i + 1]];
        let total: f64 = tris
            .as_chunks::<3>()
            .0
            .iter()
            .map(|t| signed_area(&t.map(corner)))
            .sum();
        for t in tris.as_chunks::<3>().0 {
            let (a, b, c) = (t[0] as u32, t[1] as u32, t[2] as u32);
            let (b, c) = if total > 0.0 { (b, c) } else { (c, b) };
            // Top faces up, bottom faces down.
            mesh.triangles
                .push([base + n + a, base + n + b, base + n + c]);
            mesh.triangles.push([base + a, base + c, base + b]);
        }
        // Walls: an outer loop runs counter-clockwise, so (a, b, b') faces out.
        let mut start = 0u32;
        for c in &loops {
            let len = c.len() as u32;
            for i in 0..len {
                let a = base + start + i;
                let b = base + start + (i + 1) % len;
                mesh.triangles.push([a, b, b + n]);
                mesh.triangles.push([a, b + n, a + n]);
            }
            start += len;
        }
    }
    mesh
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_square_with_a_hole_is_a_closed_ring() {
        let outer = vec![[0.0, 0.0], [10.0, 0.0], [10.0, 10.0], [0.0, 10.0]];
        // Same direction as the outer one: extrude turns it round.
        let hole = vec![[3.0, 3.0], [7.0, 3.0], [7.0, 7.0], [3.0, 7.0]];
        let m = extrude(&[vec![outer, hole]], 2.0);
        let r = m.report();
        assert!(r.is_watertight);
        assert!(!r.is_inverted);
        assert!(
            (r.volume_mm3 - (100.0 - 16.0) * 2.0).abs() < 1e-3,
            "{}",
            r.volume_mm3
        );
    }

    #[test]
    fn clockwise_outlines_still_face_out() {
        let outer = vec![[0.0, 0.0], [0.0, 5.0], [5.0, 5.0], [5.0, 0.0]];
        let r = extrude(&[vec![outer]], 1.0).report();
        assert!(r.is_watertight && !r.is_inverted);
        assert!((r.volume_mm3 - 25.0).abs() < 1e-3);
    }
}
