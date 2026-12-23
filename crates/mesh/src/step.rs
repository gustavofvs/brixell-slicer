//! STEP (ISO 10303-21) files from CAD programs: each solid's exact surfaces
//! are turned into triangles fine enough that the slicer never sees a facet.
//!
//! The geometry is read and tessellated by the `truck` crates (pure Rust, no
//! system library). Units come from the file: millimetres, metres or inches.

use crate::geometry::Vec3;
use crate::mesh::Mesh;
use crate::{LoadError, LoadedObject};
use std::collections::HashMap;
use truck_meshalgo::prelude::*;
use truck_stepio::r#in::Table;

/// Largest distance (mm) between a curved surface and its triangles.
const CHORD: f64 = 0.01;

pub fn parse(bytes: &[u8], name: &str) -> Result<Vec<LoadedObject>, LoadError> {
    let text = String::from_utf8_lossy(bytes);
    if !text.trim_start().starts_with("ISO-10303-21") {
        return Err(LoadError::Step("not a STEP file".into()));
    }
    let scale = unit_scale(&text);
    // The reader panics on some entities it does not know: that becomes an
    // error for this file instead of a crash of the app.
    let shells = std::panic::catch_unwind(|| -> Result<Vec<Mesh>, String> {
        let table = Table::from_step(&text).ok_or("the file could not be read")?;
        let mut out = Vec::new();
        for shell in table.shell.values() {
            let Ok(shell) = table.to_compressed_shell(shell) else {
                continue;
            };
            let poly = shell.robust_triangulation(CHORD / scale).to_polygon();
            let mesh = weld(&poly, scale);
            if !mesh.triangles.is_empty() {
                out.push(mesh);
            }
        }
        Ok(out)
    })
    .map_err(|_| LoadError::Step("this STEP uses a surface type that is not supported yet".into()))?
    .map_err(LoadError::Step)?;
    let count = shells.len();
    Ok(shells
        .into_iter()
        .enumerate()
        .map(|(i, mesh)| LoadedObject {
            name: if count == 1 {
                name.to_owned()
            } else {
                format!("{name} {}", i + 1)
            },
            mesh,
        })
        .collect())
}

/// One vertex per position: faces of a solid share their edges, so the mesh
/// comes out closed.
fn weld(poly: &PolygonMesh, scale: f64) -> Mesh {
    let positions = poly.positions();
    let mut index: HashMap<[i64; 3], u32> = HashMap::new();
    let mut vertices = Vec::new();
    let mut ids = Vec::with_capacity(positions.len());
    for p in positions {
        // 0.1 µm grid: shared edges land on the same key.
        let key = [p.x, p.y, p.z].map(|c| (c * scale * 1e4).round() as i64);
        let id = *index.entry(key).or_insert_with(|| {
            vertices.push(Vec3::new(
                (p.x * scale) as f32,
                (p.y * scale) as f32,
                (p.z * scale) as f32,
            ));
            (vertices.len() - 1) as u32
        });
        ids.push(id);
    }
    let triangles = poly
        .faces()
        .triangle_iter()
        .map(|t| t.map(|v| ids[v.pos]))
        .filter(|t| t[0] != t[1] && t[1] != t[2] && t[0] != t[2])
        .collect();
    Mesh {
        vertices,
        triangles,
    }
}

/// Millimetres per file unit.
fn unit_scale(text: &str) -> f64 {
    let upper: String = text
        .chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| c.to_ascii_uppercase())
        .collect();
    if upper.contains("'INCH'") {
        25.4
    } else if upper.contains("SI_UNIT(.MILLI.,.METRE.)") {
        1.0
    } else if upper.contains("SI_UNIT(.CENTI.,.METRE.)") {
        10.0
    } else if upper.contains("SI_UNIT($,.METRE.)") {
        1000.0
    } else {
        1.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_step_cylinder_becomes_a_closed_round_mesh() {
        let bytes = include_bytes!("../tests/data/cylinder.step");
        let objects = parse(bytes, "cilindro").unwrap();
        assert_eq!(objects.len(), 1);
        let mesh = &objects[0].mesh;
        let report = mesh.report();
        assert!(report.is_watertight, "{report:?}");
        // Radius 7 and 20 tall: π·49·20.
        let want = std::f64::consts::PI * 49.0 * 20.0;
        assert!(
            (report.volume_mm3 - want).abs() < want * 0.002,
            "{}",
            report.volume_mm3
        );
        // Every point sits on the round side or the flat ends.
        for v in &mesh.vertices {
            let r = f64::from(v.x).hypot(f64::from(v.y));
            assert!(r < 7.0 + 1e-3);
        }
    }

    #[test]
    fn the_unit_comes_from_the_file() {
        assert_eq!(unit_scale("#1=SI_UNIT(.MILLI.,.METRE.);"), 1.0);
        assert_eq!(unit_scale("#1=SI_UNIT($,.METRE.);"), 1000.0);
        assert_eq!(unit_scale("#2=CONVERSION_BASED_UNIT('INCH',#3);"), 25.4);
    }

    #[test]
    fn text_that_is_not_step_is_refused() {
        assert!(parse(b"solid x\nendsolid", "x").is_err());
    }
}
