use crate::geometry::{Aabb, Transform, Vec3};
use rayon::prelude::*;
use serde::Serialize;
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

/// Indexed triangle mesh in millimetres. Triangles wind counter-clockwise
/// when seen from outside (right-hand rule gives the outward normal).
#[derive(Debug, Clone, Default)]
pub struct Mesh {
    pub vertices: Vec<Vec3>,
    pub triangles: Vec<[u32; 3]>,
}

/// What we know about a mesh before slicing: size and anything that would
/// make the print fail or the slice come out wrong.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeshReport {
    pub triangle_count: usize,
    pub vertex_count: usize,
    pub bounds: Aabb,
    /// Enclosed volume in mm³. Only meaningful when `is_watertight`.
    pub volume_mm3: f64,
    pub surface_area_mm2: f64,
    /// Edges used by only one triangle: holes in the surface.
    pub open_edges: usize,
    /// Edges shared by more than two triangles: surfaces glued together.
    pub non_manifold_edges: usize,
    /// Edges whose faces don't pair up, one each way: holes, flaps and faces
    /// turned the wrong way. The outline of a layer breaks there.
    pub unpaired_edges: usize,
    /// Triangles with (almost) zero area.
    pub degenerate_triangles: usize,
    /// Every face has its neighbour: the slicer can tell inside from outside.
    /// Surfaces that only touch along an edge are closed too.
    pub is_watertight: bool,
    /// The surface points inward (negative volume). Usually fixed by flipping.
    pub is_inverted: bool,
}

impl Mesh {
    pub fn triangle_count(&self) -> usize {
        self.triangles.len()
    }

    pub fn triangle(&self, i: usize) -> [Vec3; 3] {
        let [a, b, c] = self.triangles[i];
        [
            self.vertices[a as usize],
            self.vertices[b as usize],
            self.vertices[c as usize],
        ]
    }

    pub fn bounds(&self) -> Option<Aabb> {
        let first = *self.vertices.first()?;
        let (min, max) = self
            .vertices
            .iter()
            .fold((first, first), |(lo, hi), &v| (lo.min(v), hi.max(v)));
        Some(Aabb { min, max })
    }

    /// Returns a copy with `t` applied. Mirroring transforms also flip the
    /// winding so the surface keeps pointing outward.
    pub fn transformed(&self, t: &Transform) -> Self {
        let flip = t.is_mirroring();
        Self {
            vertices: self.vertices.iter().map(|&v| t.apply(v)).collect(),
            triangles: self
                .triangles
                .iter()
                .map(|&[a, b, c]| if flip { [a, c, b] } else { [a, b, c] })
                .collect(),
        }
    }

    /// Appends another mesh, keeping its triangles separate.
    pub fn append(&mut self, other: &Mesh) {
        let offset = u32::try_from(self.vertices.len()).expect("mesh too large");
        self.vertices.extend_from_slice(&other.vertices);
        self.triangles.extend(
            other
                .triangles
                .iter()
                .map(|t| [t[0] + offset, t[1] + offset, t[2] + offset]),
        );
    }

    /// Measures the mesh and checks it for slicing problems.
    pub fn report(&self) -> MeshReport {
        let mut volume6 = 0.0f64;
        let mut area2 = 0.0f64;
        let mut degenerate = 0;
        // How often each edge is used tells holes and non-manifold edges.
        let mut edges: Vec<u64> = Vec::with_capacity(self.triangles.len() * 3);

        for (i, tri) in self.triangles.iter().enumerate() {
            let [a, b, c] = self.triangle(i);
            let cross = (b - a).cross(c - a);
            let twice_area = f64::from(cross.length());
            area2 += twice_area;
            if twice_area < 1e-10 {
                degenerate += 1;
            }
            volume6 += f64::from(a.dot(b.cross(c)));

            // A triangle that collapsed to a line has no sides: nothing is open
            // or glued together because of it.
            if tri[0] == tri[1] || tri[1] == tri[2] || tri[2] == tri[0] {
                continue;
            }
            for (u, v) in [(tri[0], tri[1]), (tri[1], tri[2]), (tri[2], tri[0])] {
                // The last bit tells which way the triangle walks the edge.
                let edge = u64::from(u.min(v)) << 33 | u64::from(u.max(v)) << 1;
                edges.push(edge | u64::from(u > v));
            }
        }

        // Sorting puts equal edges side by side; on millions of them it beats
        // a hash map and uses every core.
        edges.par_sort_unstable();
        let (mut open_edges, mut non_manifold_edges, mut unpaired_edges) = (0, 0, 0);
        for same in edges.chunk_by(|a, b| a >> 1 == b >> 1) {
            let back = same.iter().filter(|e| **e & 1 == 1).count();
            if back * 2 != same.len() {
                unpaired_edges += 1;
            }
            match same.len() {
                1 => open_edges += 1,
                2 => {}
                _ => non_manifold_edges += 1,
            }
        }
        let volume = volume6 / 6.0;
        let empty = Aabb {
            min: Vec3::default(),
            max: Vec3::default(),
        };

        MeshReport {
            triangle_count: self.triangles.len(),
            vertex_count: self.vertices.len(),
            bounds: self.bounds().unwrap_or(empty),
            volume_mm3: volume.abs(),
            surface_area_mm2: area2 / 2.0,
            open_edges,
            non_manifold_edges,
            unpaired_edges,
            degenerate_triangles: degenerate,
            is_watertight: !self.triangles.is_empty() && unpaired_edges == 0,
            is_inverted: volume < 0.0,
        }
    }
}

/// Hashes vertex positions. The default hasher resists crafted keys, which a
/// mesh file doesn't need, and costs most of the time of reading a big STL.
#[derive(Default)]
pub(crate) struct PointHasher(u64);

impl Hasher for PointHasher {
    fn write(&mut self, bytes: &[u8]) {
        for chunk in bytes.chunks(4) {
            let mut word = [0u8; 4];
            word[..chunk.len()].copy_from_slice(chunk);
            self.write_u32(u32::from_ne_bytes(word));
        }
    }

    fn write_u32(&mut self, v: u32) {
        self.0 = (self.0.rotate_left(23) ^ u64::from(v)).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    }

    fn write_usize(&mut self, _: usize) {
        // Only the length of the fixed-size key: nothing to tell apart.
    }

    fn finish(&self) -> u64 {
        // Coordinates often end in zero bits: bring the high bits down.
        self.0 ^ (self.0 >> 32)
    }
}

/// Builds an indexed mesh from loose triangles (as in STL), merging vertices
/// that sit at exactly the same position so edges can be matched up.
#[derive(Default)]
pub(crate) struct MeshBuilder {
    mesh: Mesh,
    index: HashMap<[u32; 3], u32, BuildHasherDefault<PointHasher>>,
}

impl MeshBuilder {
    pub fn with_capacity(triangles: usize) -> Self {
        Self {
            mesh: Mesh {
                vertices: Vec::with_capacity(triangles / 2),
                triangles: Vec::with_capacity(triangles),
            },
            index: HashMap::with_capacity_and_hasher(triangles / 2, Default::default()),
        }
    }

    fn vertex(&mut self, v: Vec3) -> u32 {
        // Treat -0.0 and 0.0 as the same point.
        let norm = |f: f32| if f == 0.0 { 0.0f32 } else { f };
        let key = [
            norm(v.x).to_bits(),
            norm(v.y).to_bits(),
            norm(v.z).to_bits(),
        ];
        let next = u32::try_from(self.mesh.vertices.len()).expect("mesh too large");
        *self.index.entry(key).or_insert_with(|| {
            self.mesh.vertices.push(v);
            next
        })
    }

    pub fn triangle(&mut self, a: Vec3, b: Vec3, c: Vec3) {
        let tri = [self.vertex(a), self.vertex(b), self.vertex(c)];
        self.mesh.triangles.push(tri);
    }

    pub fn finish(self) -> Mesh {
        self.mesh
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use approx::assert_relative_eq;

    /// Closed 10 mm cube with outward-facing triangles.
    pub fn cube(size: f32) -> Mesh {
        let s = size;
        let v = [
            Vec3::new(0.0, 0.0, 0.0),
            Vec3::new(s, 0.0, 0.0),
            Vec3::new(s, s, 0.0),
            Vec3::new(0.0, s, 0.0),
            Vec3::new(0.0, 0.0, s),
            Vec3::new(s, 0.0, s),
            Vec3::new(s, s, s),
            Vec3::new(0.0, s, s),
        ];
        Mesh {
            vertices: v.to_vec(),
            triangles: vec![
                [0, 2, 1],
                [0, 3, 2], // bottom
                [4, 5, 6],
                [4, 6, 7], // top
                [0, 1, 5],
                [0, 5, 4], // front
                [1, 2, 6],
                [1, 6, 5], // right
                [2, 3, 7],
                [2, 7, 6], // back
                [3, 0, 4],
                [3, 4, 7], // left
            ],
        }
    }

    #[test]
    fn measures_a_cube() {
        let r = cube(10.0).report();
        assert_relative_eq!(r.volume_mm3, 1000.0, epsilon = 1e-6);
        assert_relative_eq!(r.surface_area_mm2, 600.0, epsilon = 1e-6);
        assert_eq!(r.bounds.size(), Vec3::new(10.0, 10.0, 10.0));
        assert!(r.is_watertight);
        assert!(!r.is_inverted);
        assert_eq!(r.open_edges, 0);
    }

    #[test]
    fn finds_holes() {
        let mut m = cube(10.0);
        m.triangles.pop();
        let r = m.report();
        assert!(!r.is_watertight);
        assert_eq!(r.open_edges, 3);
    }

    #[test]
    fn harmless_faces_do_not_count_as_damage() {
        // Faces collapsed to a line, as most exporters leave them.
        let mut m = cube(10.0);
        m.triangles.extend([[0, 0, 1], [2, 3, 3], [5, 5, 5]]);
        let r = m.report();
        assert!(r.is_watertight, "{r:?}");
        assert_eq!((r.open_edges, r.non_manifold_edges), (0, 0));
        assert_eq!(r.degenerate_triangles, 3);

        // Two cubes that touch along one edge.
        let mut b = MeshBuilder::default();
        for at in [Vec3::default(), Vec3::new(10.0, 10.0, 0.0)] {
            let c = cube(10.0);
            for i in 0..c.triangles.len() {
                let [p, q, s] = c.triangle(i);
                b.triangle(p + at, q + at, s + at);
            }
        }
        let r = b.finish().report();
        assert_eq!(r.non_manifold_edges, 1);
        assert!(r.is_watertight, "{r:?}");
    }

    #[test]
    fn finds_a_face_turned_the_wrong_way() {
        let mut m = cube(10.0);
        m.triangles[4].swap(1, 2);
        let r = m.report();
        assert_eq!((r.open_edges, r.unpaired_edges), (0, 3));
        assert!(!r.is_watertight);
    }

    #[test]
    fn finds_inverted_surfaces() {
        let mut m = cube(10.0);
        for t in &mut m.triangles {
            t.swap(1, 2);
        }
        assert!(m.report().is_inverted);
    }

    #[test]
    fn mirroring_keeps_surface_outward() {
        let mirror = Transform::from_3mf("-1 0 0 0 1 0 0 0 1 0 0 0").unwrap();
        let r = cube(10.0).transformed(&mirror).report();
        assert!(!r.is_inverted);
        assert_relative_eq!(r.volume_mm3, 1000.0, epsilon = 1e-6);
    }

    #[test]
    fn finds_edges_shared_by_three_triangles() {
        let mut m = cube(10.0);
        m.vertices.push(Vec3::new(5.0, -5.0, 5.0));
        let fin = u32::try_from(m.vertices.len() - 1).unwrap();
        m.triangles.push([0, 1, fin]);
        let r = m.report();
        assert_eq!(r.non_manifold_edges, 1);
        assert_eq!(r.open_edges, 2);
        assert!(!r.is_watertight);
    }

    #[test]
    fn builder_welds_shared_vertices() {
        let mut b = MeshBuilder::default();
        let (a, c, d) = (
            Vec3::new(0.0, 0.0, 0.0),
            Vec3::new(1.0, 0.0, 0.0),
            Vec3::new(0.0, 1.0, 0.0),
        );
        b.triangle(a, c, d);
        b.triangle(Vec3::new(-0.0, 0.0, 0.0), d, c);
        let m = b.finish();
        assert_eq!(m.vertices.len(), 3);
        assert_eq!(m.triangles.len(), 2);
    }
}
