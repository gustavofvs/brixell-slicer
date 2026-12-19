//! Union, subtraction and intersection of closed meshes (Orca's "Boolean
//! operations"), done by the boolmesh crate. The result is a new closed mesh;
//! cut faces get new triangles where the two surfaces meet.

use boolmesh::prelude::{Manifold, OpType, compute_boolean};

use crate::geometry::Vec3;
use crate::mesh::Mesh;
use crate::repair::repair_mesh;

/// Which boolean to run: `a ∪ b`, `a − b` or `a ∩ b`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BoolOp {
    Union,
    Subtract,
    Intersect,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum BooleanError {
    /// A mesh has holes or loose faces even after repair: booleans need a closed solid.
    #[error("the mesh is not a closed solid: {0}")]
    NotClosed(String),
    #[error("the boolean failed: {0}")]
    Failed(String),
    /// Nothing is left (say, an intersection of parts that don't touch).
    #[error("nothing is left after the boolean")]
    Empty,
}

fn manifold(mesh: &Mesh) -> Result<Manifold, BooleanError> {
    // Welds an STL soup and closes small holes, so most real files qualify.
    let (fixed, _) = repair_mesh(mesh);
    let pos: Vec<f64> = fixed
        .vertices
        .iter()
        .flat_map(|v| [v.x as f64, v.y as f64, v.z as f64])
        .collect();
    let idx: Vec<usize> = fixed
        .triangles
        .iter()
        .flat_map(|t| t.map(|i| i as usize))
        .collect();
    Manifold::new(&pos, &idx).map_err(BooleanError::NotClosed)
}

/// `a op b`, both in the same coordinates.
pub fn boolean(a: &Mesh, b: &Mesh, op: BoolOp) -> Result<Mesh, BooleanError> {
    let op = match op {
        BoolOp::Union => OpType::Add,
        BoolOp::Subtract => OpType::Subtract,
        BoolOp::Intersect => OpType::Intersect,
    };
    let out = compute_boolean(&manifold(a)?, &manifold(b)?, op).map_err(|e| {
        // boolmesh refuses to build an empty result.
        if e.contains("empty") {
            BooleanError::Empty
        } else {
            BooleanError::Failed(e)
        }
    })?;
    let mesh = Mesh {
        vertices: out
            .ps
            .iter()
            .map(|p| Vec3::new(p.x as f32, p.y as f32, p.z as f32))
            .collect(),
        triangles: out
            .hs
            .chunks(3)
            .map(|h| [h[0].tail as u32, h[1].tail as u32, h[2].tail as u32])
            .collect(),
    };
    if mesh.triangles.is_empty() {
        return Err(BooleanError::Empty);
    }
    Ok(mesh)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Primitive;
    use crate::geometry::Transform;

    fn volume(m: &Mesh) -> f32 {
        m.triangles
            .iter()
            .map(|t| {
                let [a, b, c] = t.map(|i| m.vertices[i as usize]);
                a.dot(b.cross(c)) / 6.0
            })
            .sum()
    }

    fn cube_at(x: f32) -> Mesh {
        Primitive::Cube.mesh(10.0).transformed(&Transform {
            m: [
                [1.0, 0.0, 0.0, x],
                [0.0, 1.0, 0.0, 0.0],
                [0.0, 0.0, 1.0, 0.0],
            ],
        })
    }

    #[test]
    fn union_subtract_and_intersect_two_cubes() {
        // Two 10 mm cubes overlapping by half: 1000 each, 500 shared.
        let (a, b) = (cube_at(0.0), cube_at(5.0));
        let near = |v: f32, want: f32| (v - want).abs() < 1.0;
        assert!(near(
            volume(&boolean(&a, &b, BoolOp::Union).unwrap()),
            1500.0
        ));
        assert!(near(
            volume(&boolean(&a, &b, BoolOp::Subtract).unwrap()),
            500.0
        ));
        assert!(near(
            volume(&boolean(&a, &b, BoolOp::Intersect).unwrap()),
            500.0
        ));
    }

    #[test]
    fn apart_parts_have_no_intersection() {
        let r = boolean(&cube_at(0.0), &cube_at(50.0), BoolOp::Intersect);
        assert!(
            matches!(r, Err(BooleanError::Empty)),
            "{:?}",
            r.map(|m| m.triangles.len())
        );
    }
}
