//! Loads 3D models (STL, 3MF, OBJ, AMF and SVG) into indexed triangle meshes, measures them
//! and checks them for problems that would break slicing.
//!
//! Everything here is plain Rust with no GPU or UI dependency, so the slicer,
//! the desktop app and the MCP server share the same code.

mod adaptive;
mod amf;
mod analyze;
mod boolean;
mod calibration;
mod cut;
mod extrude;
mod geometry;
mod mesh;
mod obj;
mod primitives;
mod repair;
mod shading;
mod simplify;
mod split;
mod step;
mod stl;
mod svg;
mod text;
mod threemf;

use std::path::Path;

pub use adaptive::{adaptive_layers, smooth as smooth_layers};
pub use analyze::{PrintabilityReport, Severity, analyze_printability, thinnest_wall};
pub use boolean::{BoolOp, BooleanError, boolean};
pub use calibration::{CalibrationShape, TOWER_BLOCK, calibration_mesh};
pub use cut::{
    ConnectorKind, Connectors, CutError, CutOptions, CutParts, CutResult, cut_at_z, cut_with,
};
pub use extrude::{Outline, extrude};
pub use geometry::{Aabb, Transform, Vec3};
pub use mesh::{Mesh, MeshReport};
pub use primitives::Primitive;
pub use repair::{RepairReport, heal, repair_mesh};
pub use shading::{Shaded, shade};
pub use simplify::{simplify, simplify_fast_lod};
pub use split::split_parts;
pub use stl::write_binary as write_stl;
pub use text::{TextOptions, font_families, text_mesh};
pub use threemf::{
    WriteItem, extract_thumbnail as extract_3mf_thumbnail, read_extra as read_3mf_extra,
    write as write_3mf,
};

/// A model object read from a file. A 3MF can hold several; an STL holds one.
#[derive(Debug, Clone)]
pub struct LoadedObject {
    /// Name from the file, or the file name when the format has none.
    pub name: String,
    /// Triangles in millimetres, with any transform from the file already applied.
    pub mesh: Mesh,
}

#[derive(Debug, thiserror::Error)]
pub enum LoadError {
    #[error("could not read the file: {0}")]
    Io(#[from] std::io::Error),
    #[error("unsupported file type: {0}")]
    UnsupportedFormat(String),
    #[error("invalid STL: {0}")]
    Stl(String),
    #[error("invalid 3MF: {0}")]
    ThreeMf(String),
    #[error("invalid OBJ: {0}")]
    Obj(String),
    #[error("invalid AMF: {0}")]
    Amf(String),
    #[error("invalid SVG: {0}")]
    Svg(String),
    #[error("invalid STEP: {0}")]
    Step(String),
    #[error("the file has no triangles")]
    Empty,
}

/// Supported file extensions, lower case, without the dot.
pub const SUPPORTED_EXTENSIONS: &[&str] = &["stl", "3mf", "obj", "amf", "svg", "step", "stp"];

/// Reads a model file, choosing the format by its extension.
pub fn load(path: &Path) -> Result<Vec<LoadedObject>, LoadError> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    let fallback_name = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("model")
        .to_owned();

    // A project can hold far more than its models, so it is read in place.
    let objects = if ext == "3mf" {
        threemf::parse(std::fs::File::open(path)?, &fallback_name)?
    } else {
        // Before reading: the file may be huge and not a model at all.
        if !SUPPORTED_EXTENSIONS.contains(&ext.as_str()) {
            return Err(LoadError::UnsupportedFormat(ext));
        }
        read(&ext, &std::fs::read(path)?, &fallback_name)?
    };
    not_empty(objects)
}

/// Reads a model already in memory. `ext` is the file's extension in lower
/// case; `name` is for formats that do not name their objects.
pub fn load_bytes(ext: &str, bytes: &[u8], name: &str) -> Result<Vec<LoadedObject>, LoadError> {
    not_empty(read(ext, bytes, name)?)
}

fn read(ext: &str, bytes: &[u8], name: &str) -> Result<Vec<LoadedObject>, LoadError> {
    Ok(match ext {
        "stl" => vec![LoadedObject {
            name: name.to_owned(),
            mesh: stl::parse(bytes)?,
        }],
        "3mf" => threemf::parse(std::io::Cursor::new(bytes), name)?,
        // Some exporters write Latin-1 names; the numbers are ASCII either way.
        "obj" => obj::parse(&String::from_utf8_lossy(bytes), name)?,
        "amf" => amf::parse(bytes, name)?,
        "svg" => svg::parse(bytes, name)?,
        "step" | "stp" => step::parse(bytes, name)?,
        other => return Err(LoadError::UnsupportedFormat(other.to_owned())),
    })
}

fn not_empty(objects: Vec<LoadedObject>) -> Result<Vec<LoadedObject>, LoadError> {
    if objects.iter().all(|o| o.mesh.triangle_count() == 0) {
        return Err(LoadError::Empty);
    }
    Ok(objects)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_stl_by_extension_and_names_it_after_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Suporte Celular.STL");
        let mut bytes = vec![0u8; 80];
        bytes.extend_from_slice(&1u32.to_le_bytes());
        bytes.extend_from_slice(&[0u8; 12]);
        for f in [0.0f32, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0] {
            bytes.extend_from_slice(&f.to_le_bytes());
        }
        bytes.extend_from_slice(&[0u8; 2]);
        std::fs::write(&path, bytes).unwrap();

        let objs = load(&path).unwrap();
        assert_eq!(objs.len(), 1);
        assert_eq!(objs[0].name, "Suporte Celular");
        assert_eq!(objs[0].mesh.triangle_count(), 1);
    }

    #[test]
    fn rejects_unknown_extensions_and_empty_files() {
        let dir = tempfile::tempdir().unwrap();
        let ply = dir.path().join("a.ply");
        std::fs::write(&ply, b"ply").unwrap();
        assert!(matches!(load(&ply), Err(LoadError::UnsupportedFormat(_))));

        let obj = dir.path().join("so-vertices.obj");
        std::fs::write(&obj, b"v 0 0 0").unwrap();
        assert!(matches!(load(&obj), Err(LoadError::Empty)));

        let empty = dir.path().join("vazio.stl");
        std::fs::write(&empty, b"solid x\nendsolid x\n").unwrap();
        assert!(matches!(load(&empty), Err(LoadError::Empty)));
    }
}
