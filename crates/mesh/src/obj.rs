//! Wavefront OBJ: text with `v x y z` vertices and `f a b c …` faces.
//! Only the shape is read; textures, normals and materials are ignored.
//! Each `o` with faces becomes its own object; `g` groups stay together.

use crate::geometry::Vec3;
use crate::mesh::MeshBuilder;
use crate::{LoadError, LoadedObject};

pub fn parse(text: &str, fallback_name: &str) -> Result<Vec<LoadedObject>, LoadError> {
    let bad = |line: usize, what: &str| LoadError::Obj(format!("line {line}: {what}"));
    let mut vertices: Vec<Vec3> = Vec::new();
    let mut objects: Vec<LoadedObject> = Vec::new();
    let mut name = fallback_name.to_owned();
    let mut builder = MeshBuilder::default();
    let mut faces = 0usize;
    let mut face: Vec<Vec3> = Vec::new();

    let mut flush = |name: &str, builder: MeshBuilder, faces: usize| {
        if faces > 0 {
            objects.push(LoadedObject {
                name: name.to_owned(),
                mesh: builder.finish(),
                extras: Default::default(),
            });
        }
    };

    for (i, raw) in text.lines().enumerate() {
        let line_no = i + 1;
        let line = raw.split('#').next().unwrap_or("").trim();
        let mut parts = line.split_ascii_whitespace();
        match parts.next() {
            Some("v") => {
                let mut xyz = [0f32; 3];
                for c in &mut xyz {
                    *c = parts
                        .next()
                        .and_then(|s| s.parse().ok())
                        .filter(|f: &f32| f.is_finite())
                        .ok_or_else(|| bad(line_no, "bad vertex"))?;
                }
                vertices.push(Vec3::new(xyz[0], xyz[1], xyz[2]));
            }
            Some("f") => {
                face.clear();
                for item in parts {
                    // "7", "7/1", "7//3" or "7/1/3"; negative counts from the end.
                    let index: i64 = item
                        .split('/')
                        .next()
                        .and_then(|s| s.parse().ok())
                        .ok_or_else(|| bad(line_no, "bad face"))?;
                    let at = if index > 0 {
                        index - 1
                    } else {
                        vertices.len() as i64 + index
                    };
                    let v = usize::try_from(at)
                        .ok()
                        .and_then(|at| vertices.get(at))
                        .ok_or_else(|| bad(line_no, "face uses a missing vertex"))?;
                    face.push(*v);
                }
                if face.len() < 3 {
                    return Err(bad(line_no, "face with fewer than 3 corners"));
                }
                // Polygons become a fan of triangles, as OBJ exporters expect.
                for k in 1..face.len() - 1 {
                    builder.triangle(face[0], face[k], face[k + 1]);
                }
                faces += 1;
            }
            Some("o") => {
                let next = line[1..].trim();
                flush(&name, std::mem::take(&mut builder), faces);
                faces = 0;
                name = if next.is_empty() {
                    fallback_name.to_owned()
                } else {
                    next.to_owned()
                };
            }
            _ => {}
        }
    }
    flush(&name, builder, faces);
    Ok(objects)
}

#[cfg(test)]
mod tests {
    use super::*;

    const CUBE: &str = "# 10 mm cube, quads
mtllib cube.mtl
o Cubo
v 0 0 0
v 10 0 0
v 10 10 0
v 0 10 0
v 0 0 10
v 10 0 10
v 10 10 10
v 0 10 10
vn 0 0 1
vt 0 0
usemtl red
f 1 4 3 2
f 5 6 7 8
f 1/1 2/1 6/1 5/1
f 2//1 3//1 7//1 6//1
f 3/1/1 4/1/1 8/1/1 7/1/1
f -4 -1 -5 -8
";

    #[test]
    fn reads_a_quad_cube_as_a_closed_mesh() {
        let objs = parse(CUBE, "file").unwrap();
        assert_eq!(objs.len(), 1);
        assert_eq!(objs[0].name, "Cubo");
        let m = &objs[0].mesh;
        assert_eq!(m.triangle_count(), 12);
        assert_eq!(m.vertices.len(), 8);
        let r = m.report();
        assert!(r.is_watertight, "{r:?}");
        assert!(!r.is_inverted);
        assert!((r.volume_mm3 - 1000.0).abs() < 1e-3);
    }

    #[test]
    fn splits_named_objects_and_keeps_global_vertex_numbers() {
        let text = "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\no A\nf 1 2 3\no B\nf 1 2 4\nf 2 3 4\n";
        let objs = parse(text, "file").unwrap();
        assert_eq!(
            objs.iter().map(|o| o.name.as_str()).collect::<Vec<_>>(),
            ["A", "B"]
        );
        assert_eq!(objs[1].mesh.triangle_count(), 2);

        // No `o` at all: one object named after the file.
        let objs = parse("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n", "peça").unwrap();
        assert_eq!(objs[0].name, "peça");
    }

    #[test]
    fn reports_broken_lines() {
        for bad in [
            "v 1 2\n",
            "v 0 0 0\nf 1 2 9\n",
            "v 0 0 0\nv 1 0 0\nf 1 2\n",
            "f a b c\n",
            "v 0 0 NaN\n",
        ] {
            assert!(matches!(parse(bad, "x"), Err(LoadError::Obj(_))), "{bad:?}");
        }
        assert!(parse("# empty\n", "x").unwrap().is_empty());
    }
}
