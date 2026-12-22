//! 3MF project save/open and plate STL/3MF export.

use super::meshes::from_three;
use super::{AppError, Model, ProjectObject, Workspace};
use brixell_mesh::{Mesh, WriteItem};
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::BufWriter;
use std::path::Path;

/// Where the Brixell settings live inside a project 3MF.
const PROJECT_META: &str = "Metadata/brixell_project.json";
const PROJECT_VERSION: u32 = 1;

#[derive(Debug, Serialize, Deserialize)]
struct ProjectMeta {
    version: u32,
    matrices: Vec<[f32; 16]>,
    /// Plate and print settings as the app saved them.
    app: serde_json::Value,
}

fn write_items(parts: &[(Model, [f32; 16])]) -> Vec<WriteItem<'_>> {
    parts
        .iter()
        .map(|(model, matrix)| WriteItem {
            name: &model.name,
            mesh: &model.mesh,
            transform: from_three(matrix),
        })
        .collect()
}

/// Writes next to the target and renames, so a failed save never leaves half
/// a file, nor takes away the good one that was there.
fn write_whole(
    path: &Path,
    write: impl FnOnce(BufWriter<File>) -> std::io::Result<()>,
) -> Result<(), AppError> {
    let mut name = path.file_name().unwrap_or_default().to_owned();
    name.push(".part");
    let tmp = path.with_file_name(name);
    File::create(&tmp)
        .and_then(|file| write(BufWriter::new(file)))
        .and_then(|()| std::fs::rename(&tmp, path))
        .map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            AppError::new("saveFailed", e)
        })
}

impl Workspace {
    /// The parts to write, each where it sits. Copying them is cheap (their
    /// meshes are shared), so the file is written without holding the plate.
    pub fn placed(&self, objects: &[ProjectObject]) -> Result<Vec<(Model, [f32; 16])>, AppError> {
        objects
            .iter()
            .map(|o| Ok((self.model(o.id)?.clone(), o.matrix)))
            .collect()
    }

    /// Saves the plate as a 3MF that other slicers also open, with the Brixell
    /// settings (`app`, opaque here) in `Metadata/brixell_project.json`.
    pub fn save_project(
        path: &Path,
        parts: &[(Model, [f32; 16])],
        app: serde_json::Value,
    ) -> Result<(), AppError> {
        let meta = ProjectMeta {
            version: PROJECT_VERSION,
            matrices: parts.iter().map(|(_, m)| *m).collect(),
            app,
        };
        let json = serde_json::to_vec_pretty(&meta).map_err(|e| AppError::new("saveFailed", e))?;
        write_whole(path, |out| {
            brixell_mesh::write_3mf(out, &write_items(parts), &[(PROJECT_META, &json)])
        })
    }

    /// Exports the parts as they sit on the plate: one merged STL, or a plain
    /// 3MF (no Brixell settings) when the path ends in `.3mf`.
    pub fn export_plate(path: &Path, parts: &[(Model, [f32; 16])]) -> Result<(), AppError> {
        if parts.is_empty() {
            return Err(AppError::new("emptyPlate", "nothing to export"));
        }
        let is_3mf = path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("3mf"));
        write_whole(path, |out| {
            if is_3mf {
                return brixell_mesh::write_3mf(out, &write_items(parts), &[]);
            }
            let mut merged = Mesh::default();
            for (model, matrix) in parts {
                merged.append(&model.mesh.transformed(&from_three(matrix)));
            }
            brixell_mesh::write_stl(&merged, out)
        })
    }

    /// Opens a project saved by Brixell. `Ok(None)` when the 3MF has no Brixell
    /// settings, so the caller can open it as plain models instead.
    pub fn read_project(path: &Path) -> Result<Option<(serde_json::Value, Vec<Model>)>, AppError> {
        let file = std::fs::File::open(path).map_err(|e| AppError::new("readFailed", e))?;
        let Some(bytes) = brixell_mesh::read_3mf_extra(std::io::BufReader::new(file), PROJECT_META)
        else {
            return Ok(None);
        };
        let meta: ProjectMeta =
            serde_json::from_slice(&bytes).map_err(|e| AppError::new("invalidProject", e))?;
        if meta.version > PROJECT_VERSION {
            return Err(AppError::new(
                "invalidProject",
                format!("project version {} is newer than this app", meta.version),
            ));
        }
        let objects = brixell_mesh::load(path).map_err(|e| AppError::new("invalidModel", e))?;
        if objects.len() != meta.matrices.len() {
            return Err(AppError::new(
                "invalidProject",
                "object count does not match the settings",
            ));
        }
        let mut models = Vec::with_capacity(objects.len());
        for (object, matrix) in objects.into_iter().zip(&meta.matrices) {
            // The file holds each part where it sits; take the placement off to
            // get the part back in its own coordinates.
            let undo = from_three(matrix)
                .inverse()
                .ok_or_else(|| AppError::new("invalidProject", "a part has a flat transform"))?;
            let mesh = object.mesh.transformed(&undo);
            let report = mesh.report();
            models.push(Model::new(object.name, path.to_owned(), mesh, report));
        }
        Ok(Some((meta.app, models)))
    }
}
