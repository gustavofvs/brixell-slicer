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
mod fonts;
mod geometry;
mod maker;
mod mesh;
mod obj;
mod painted;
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

use serde::Serialize;
use std::collections::BTreeMap;
use std::path::Path;

pub use adaptive::{adaptive_layers, smooth as smooth_layers};
pub use analyze::{PrintabilityReport, Severity, analyze_printability, thinnest_wall};
pub use boolean::{BoolOp, BooleanError, boolean};
pub use calibration::{CalibrationShape, TOWER_BLOCK, calibration_mesh};
pub use cut::{
    Connector, ConnectorKind, ConnectorShape, CutError, CutOptions, CutParts, CutResult, Groove,
    Joint, Placing, cut_at_z, cut_with,
};
pub use extrude::{Outline, extrude};
pub use fonts::FAMILIES as MAKER_FONTS;
pub use geometry::{Aabb, Transform, Vec3};
pub use maker::{MadeItem, MadePart, MadePiece, MakerKind, MakerOptions, make};
pub use mesh::{Mesh, MeshReport};
pub use painted::{PaintTree, PaintTrees, Painted, paint_on};
pub use primitives::Primitive;
pub use repair::{RepairReport, heal, repair_mesh};
pub use shading::{Shaded, shade};
pub use simplify::{simplify, simplify_fast_lod};
pub use split::split_parts;
pub use step::worker as step_worker;
pub use stl::write_binary as write_stl;
pub use text::{TextOptions, font_families, text_mesh};
pub use threemf::{
    FileFilament, WriteItem, extract_thumbnail as extract_3mf_thumbnail,
    filaments as read_3mf_filaments, read_extra as read_3mf_extra, write as write_3mf,
};

/// A model object read from a file. A 3MF can hold several; an STL holds one.
#[derive(Debug, Clone)]
pub struct LoadedObject {
    /// Name from the file, or the file name when the format has none.
    pub name: String,
    /// Triangles in millimetres, with any transform from the file already applied.
    /// Everything that prints, as one.
    pub mesh: Mesh,
    /// What only some 3MF files tell about it.
    pub extras: LoadedExtras,
}

/// Filaments, paint, parts and settings that came with an object.
#[derive(Debug, Clone, Default)]
pub struct LoadedExtras {
    /// Filament slot, from 1; 0 when the file has none.
    pub filament: u8,
    /// Paint of the whole mesh. Parts in another filament come painted in it.
    pub paint: Vec<Painted>,
    /// Its own settings, by Orca's names.
    pub settings: BTreeMap<String, String>,
    /// Its parts, when they can't be one mesh: several filaments, settings of
    /// their own, modifiers. The first is the one the others are attached to.
    pub parts: Vec<LoadedPart>,
}

/// What a part does in its object.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PartKind {
    #[default]
    Part,
    Negative,
    Modifier,
    SupportBlocker,
    SupportEnforcer,
}

/// A part of an object, in the same coordinates as the object's mesh.
#[derive(Debug, Clone, Default)]
pub struct LoadedPart {
    pub name: String,
    pub mesh: Mesh,
    pub kind: PartKind,
    /// Filament slot, from 1; 0 for the object's.
    pub filament: u8,
    pub paint: Vec<Painted>,
    pub settings: BTreeMap<String, String>,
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

    let objects = match ext.as_str() {
        "stl" => {
            let bytes = std::fs::read(path)?;
            vec![LoadedObject {
                name: fallback_name,
                mesh: stl::parse(&bytes)?,
                extras: LoadedExtras::default(),
            }]
        }
        "3mf" => {
            let file = std::fs::File::open(path)?;
            threemf::parse(file, &fallback_name)?
        }
        "obj" => {
            let bytes = std::fs::read(path)?;
            // Some exporters write Latin-1 names; the numbers are ASCII either way.
            obj::parse(&String::from_utf8_lossy(&bytes), &fallback_name)?
        }
        "amf" => amf::parse(&std::fs::read(path)?, &fallback_name)?,
        "svg" => svg::parse(&std::fs::read(path)?, &fallback_name)?,
        "step" | "stp" => step::parse(&std::fs::read(path)?, &fallback_name)?,
        other => return Err(LoadError::UnsupportedFormat(other.to_owned())),
    };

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
