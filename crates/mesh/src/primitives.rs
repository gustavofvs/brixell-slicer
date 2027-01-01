//! Ready-made shapes the user can add to the plate (cube, cylinder, sphere, the mascot…),
//! like the "add primitive" menu of other slicers. Every shape is closed,
//! faces outward and rests on Z = 0, centered on X = Y = 0.

use crate::geometry::Vec3;
use crate::mesh::Mesh;
use serde::{Deserialize, Serialize};
use std::f32::consts::TAU;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Primitive {
    Cube,
    Cylinder,
    Sphere,
    Cone,
    Torus,
    /// The app's mascot, drawn to print in one colour without support.
    Brix,
    /// The same for several filaments: the screen is a loose plate, printed
    /// lying down in front of him, which saves a hundred filament changes.
    BrixColors,
}

/// Built by scripts/build-brix-print.py.
const BRIX: &[u8] = include_bytes!("../data/brix.3mf");
/// Its triangles come sorted by colour; the app has how many there are of each.
const BRIX_COLORS: &[u8] = include_bytes!("../data/brix-colors.3mf");

impl Primitive {
    pub const ALL: [Self; 7] = [
        Self::Cube,
        Self::Cylinder,
        Self::Sphere,
        Self::Cone,
        Self::Torus,
        Self::Brix,
        Self::BrixColors,
    ];

    /// The shape at `size` mm across (its largest width).
    pub fn mesh(self, size: f32) -> Mesh {
        let r = size / 2.0;
        match self {
            Self::Cube => cube(size),
            Self::Cylinder => lathe(&[(0.0, 0.0), (r, 0.0), (r, size), (0.0, size)], 96),
            Self::Cone => lathe(&[(0.0, 0.0), (r, 0.0), (0.0, size)], 96),
            Self::Sphere => {
                let rings = 48;
                let profile: Vec<(f32, f32)> = (0..=rings)
                    .map(|k| {
                        let a = std::f32::consts::PI * k as f32 / rings as f32;
                        (r * a.sin(), r - r * a.cos())
                    })
                    .collect();
                lathe(&profile, 96)
            }
            Self::Torus => {
                // Tube radius is a quarter of the outer radius.
                let tube = r / 4.0;
                let major = r - tube;
                let steps = 32;
                let profile: Vec<(f32, f32)> = (0..steps)
                    .map(|k| {
                        let a = TAU * k as f32 / steps as f32;
                        (major + tube * a.cos(), tube + tube * a.sin())
                    })
                    .collect();
                lathe_closed(&profile, 96)
            }
            Self::Brix => brix(BRIX, size),
            Self::BrixColors => brix(BRIX_COLORS, size),
        }
    }

    /// Display name used for the object on the plate.
    pub fn name(self) -> &'static str {
        match self {
            Self::Cube => "Cubo",
            Self::Cylinder => "Cilindro",
            Self::Sphere => "Esfera",
            Self::Cone => "Cone",
            Self::Torus => "Rosca",
            Self::Brix | Self::BrixColors => "Brix",
        }
    }
}

fn cube(size: f32) -> Mesh {
    let h = size / 2.0;
    let vertices = vec![
        Vec3::new(-h, -h, 0.0),
        Vec3::new(h, -h, 0.0),
        Vec3::new(h, h, 0.0),
        Vec3::new(-h, h, 0.0),
        Vec3::new(-h, -h, size),
        Vec3::new(h, -h, size),
        Vec3::new(h, h, size),
        Vec3::new(-h, h, size),
    ];
    let triangles = vec![
        [0, 2, 1],
        [0, 3, 2],
        [4, 5, 6],
        [4, 6, 7],
        [0, 1, 5],
        [0, 5, 4],
        [1, 2, 6],
        [1, 6, 5],
        [2, 3, 7],
        [2, 7, 6],
        [3, 0, 4],
        [3, 4, 7],
    ];
    Mesh {
        vertices,
        triangles,
    }
}

/// Spins an open profile (radius, height) around Z. The first and last points
/// must sit on the axis (radius 0); they become single pole vertices.
/// A closed cylinder of radius `r` from Z = 0 to `h`, on the Z axis (cut connectors).
pub(crate) fn cylinder(r: f32, h: f32, segments: u32) -> Mesh {
    lathe(&[(0.0, 0.0), (r, 0.0), (r, h), (0.0, h)], segments)
}

pub(crate) fn lathe(profile: &[(f32, f32)], segments: u32) -> Mesh {
    let mut vertices = Vec::new();
    // Index of the vertex for profile point `p` at segment `s`.
    let mut rows: Vec<Vec<u32>> = Vec::with_capacity(profile.len());
    for &(radius, z) in profile {
        let start = vertices.len() as u32;
        if radius <= f32::EPSILON {
            vertices.push(Vec3::new(0.0, 0.0, z));
            rows.push(vec![start; segments as usize]);
        } else {
            for s in 0..segments {
                let a = TAU * s as f32 / segments as f32;
                vertices.push(Vec3::new(radius * a.cos(), radius * a.sin(), z));
            }
            rows.push((start..start + segments).collect());
        }
    }
    let mut triangles = Vec::new();
    for p in 0..profile.len() - 1 {
        band(&rows[p], &rows[p + 1], &mut triangles);
    }
    Mesh {
        vertices,
        triangles,
    }
}

/// Spins a closed loop profile (like the torus tube) around Z.
pub(crate) fn lathe_closed(profile: &[(f32, f32)], segments: u32) -> Mesh {
    let mut vertices = Vec::new();
    let mut rows: Vec<Vec<u32>> = Vec::with_capacity(profile.len());
    for &(radius, z) in profile {
        let start = vertices.len() as u32;
        for s in 0..segments {
            let a = TAU * s as f32 / segments as f32;
            vertices.push(Vec3::new(radius * a.cos(), radius * a.sin(), z));
        }
        rows.push((start..start + segments).collect());
    }
    let mut triangles = Vec::new();
    for p in 0..profile.len() {
        band(&rows[p], &rows[(p + 1) % profile.len()], &mut triangles);
    }
    Mesh {
        vertices,
        triangles,
    }
}

/// Joins two rings of the lathe. Profiles go outward/upward counter-clockwise
/// in the (radius, z) plane, which makes these triangles face outward.
/// Triangles that collapse at a pole are skipped.
fn band(lower: &[u32], upper: &[u32], out: &mut Vec<[u32; 3]>) {
    let n = lower.len();
    for s in 0..n {
        let t = (s + 1) % n;
        let (a, b, c, d) = (lower[s], lower[t], upper[t], upper[s]);
        for tri in [[a, c, d], [a, b, c]] {
            if tri[0] != tri[1] && tri[1] != tri[2] && tri[0] != tri[2] {
                out.push(tri);
            }
        }
    }
}

/// `size` goes from hand to hand; he is about 0.8 times as tall.
fn brix(file: &[u8], size: f32) -> Mesh {
    let mut mesh = crate::threemf::parse(std::io::Cursor::new(file), "Brix")
        .expect("the built-in Brix is a valid 3MF")
        .remove(0)
        .mesh;
    let b = mesh.bounds().expect("the built-in Brix has points");
    let (centre, scale) = (b.center(), size / (b.max.x - b.min.x));
    for v in &mut mesh.vertices {
        *v = Vec3::new(v.x - centre.x, v.y - centre.y, v.z - b.min.z) * scale;
    }
    mesh
}

#[cfg(test)]
mod tests {
    use super::*;
    use approx::assert_relative_eq;

    #[test]
    fn every_shape_is_closed_and_faces_outward() {
        for shape in Primitive::ALL {
            let mesh = shape.mesh(20.0);
            let report = mesh.report();
            assert!(report.is_watertight, "{shape:?} has holes");
            assert!(!report.is_inverted, "{shape:?} faces inward");
            assert_eq!(report.degenerate_triangles, 0, "{shape:?}");
            let b = mesh.bounds().unwrap();
            assert_relative_eq!(b.min.z, 0.0, epsilon = 1e-4);
            assert!((b.max.x - b.min.x - 20.0).abs() < 0.1, "{shape:?} width");
        }
    }

    #[test]
    fn brix_stands_on_a_wide_flat_base_in_one_piece() {
        let mesh = Primitive::Brix.mesh(63.0);
        let b = mesh.bounds().unwrap();
        assert!((49.0..51.0).contains(&b.max.z), "{} mm tall", b.max.z);
        assert_eq!(crate::split_parts(&mesh).len(), 1);
        let floor: f32 = mesh
            .triangles
            .iter()
            .map(|t| t.map(|i| mesh.vertices[i as usize]))
            .filter(|t| t.iter().all(|v| v.z < 1e-3))
            .map(|[a, b, c]| (b - a).cross(c - a).length() / 2.0)
            .sum();
        assert!(floor > 1000.0, "{floor} mm² on the plate");
    }

    #[test]
    fn colourful_brix_comes_with_a_loose_face() {
        let mesh = Primitive::BrixColors.mesh(62.8);
        let parts = crate::split_parts(&mesh);
        assert_eq!(parts.len(), 2);
        let face = parts[1].bounds().unwrap();
        assert!(
            face.max.z < 2.5 && face.min.z < 1e-3,
            "it lies on the plate"
        );
        // Colours are counts of triangles, so none may be lost on the way.
        let counts = include_str!("../../../apps/desktop/src/features/slicer/brixColors.json");
        let total: usize = counts
            .split(|c: char| !c.is_ascii_digit())
            .filter_map(|n| n.parse::<usize>().ok())
            .sum();
        assert_eq!(mesh.triangles.len(), total);
    }

    #[test]
    fn volumes_match_the_formulas() {
        let pi = std::f32::consts::PI;
        let vol = |s: Primitive| s.mesh(20.0).report().volume_mm3 as f32;
        assert_relative_eq!(vol(Primitive::Cube), 8000.0, max_relative = 1e-4);
        assert_relative_eq!(
            vol(Primitive::Cylinder),
            pi * 100.0 * 20.0,
            max_relative = 0.01
        );
        assert_relative_eq!(
            vol(Primitive::Sphere),
            4.0 / 3.0 * pi * 1000.0,
            max_relative = 0.01
        );
        assert_relative_eq!(
            vol(Primitive::Cone),
            pi * 100.0 * 20.0 / 3.0,
            max_relative = 0.01
        );
    }
}
