//! 3MF project save/open and plate STL/3MF export.

use super::meshes::from_three;
use super::{AppError, Model, OpenedProject, ProjectObject, Workspace};
use brixell_mesh::{Mesh, WriteItem};
use serde::{Deserialize, Serialize};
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

impl Workspace {
    /// Saves the plate as a 3MF that other slicers also open, with the Brixell
    /// settings (`app`, opaque here) in `Metadata/brixell_project.json`.
    pub fn save_project(
        &self,
        path: &Path,
        objects: &[ProjectObject],
        app: serde_json::Value,
    ) -> Result<(), AppError> {
        let mut items = Vec::with_capacity(objects.len());
        for o in objects {
            let model = self.model(o.id)?;
            items.push(WriteItem {
                name: &model.name,
                mesh: &model.mesh,
                transform: from_three(&o.matrix),
            });
        }
        let meta = ProjectMeta {
            version: PROJECT_VERSION,
            matrices: objects.iter().map(|o| o.matrix).collect(),
            app,
        };
        let json = serde_json::to_vec_pretty(&meta).map_err(|e| AppError::new("saveFailed", e))?;
        // Write next to the target and rename, so a failed save never leaves half a file.
        let tmp = path.with_extension("3mf.part");
        let file = std::fs::File::create(&tmp).map_err(|e| AppError::new("saveFailed", e))?;
        brixell_mesh::write_3mf(
            std::io::BufWriter::new(file),
            &items,
            &[(PROJECT_META, &json)],
        )
        .and_then(|()| std::fs::rename(&tmp, path))
        .map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            AppError::new("saveFailed", e)
        })
    }

    /// Exports the parts as they sit on the plate: one merged STL, or a plain
    /// 3MF (no Brixell settings) when the path ends in `.3mf`.
    pub fn export_plate(&self, path: &Path, objects: &[ProjectObject]) -> Result<(), AppError> {
        if objects.is_empty() {
            return Err(AppError::new("emptyPlate", "nothing to export"));
        }
        let is_3mf = path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("3mf"));
        let file = std::fs::File::create(path).map_err(|e| AppError::new("saveFailed", e))?;
        let out = std::io::BufWriter::new(file);
        let result = if is_3mf {
            let mut items = Vec::with_capacity(objects.len());
            for o in objects {
                let model = self.model(o.id)?;
                items.push(WriteItem {
                    name: &model.name,
                    mesh: &model.mesh,
                    transform: from_three(&o.matrix),
                });
            }
            brixell_mesh::write_3mf(out, &items, &[])
        } else {
            let mut merged = Mesh::default();
            for o in objects {
                merged.append(&self.model(o.id)?.mesh.transformed(&from_three(&o.matrix)));
            }
            brixell_mesh::write_stl(&merged, out)
        };
        result.map_err(|e| AppError::new("saveFailed", e))
    }

    /// Opens a project saved by Brixell. `Ok(None)` when the 3MF has no Brixell
    /// settings, so the caller can open it as plain models instead.
    pub fn open_project(&mut self, path: &Path) -> Result<Option<OpenedProject>, AppError> {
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
            models.push(self.insert(Model::new(object.name, path.to_owned(), mesh, report)));
        }
        Ok(Some(OpenedProject {
            app: meta.app,
            models,
        }))
    }
}
