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

/// The colour of a part whose file says none.
const PLAIN_COLOUR: &str = "#F2C14E";
/// A larger file would take too long and too much memory only for a picture.
const PICTURE_MOST_BYTES: u64 = 500 * 1024 * 1024;

/// The picture of a model file as PNG: the one it brings, or else its parts
/// drawn in their colours. A project shows its first plate with something on it.
/// `None` when the file can't be read or has nothing to show.
pub fn file_picture(path: &Path) -> Option<Vec<u8>> {
    if let Some(own) = brixell_mesh::extract_3mf_thumbnail(path) {
        return Some(own);
    }
    if std::fs::metadata(path).ok()?.len() > PICTURE_MOST_BYTES {
        return None;
    }
    let objects = brixell_mesh::load(path).ok()?;
    let app = File::open(path)
        .ok()
        .filter(|_| {
            path.extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("3mf"))
        })
        .and_then(|f| brixell_mesh::read_3mf_extra(std::io::BufReader::new(f), PROJECT_META))
        .and_then(|bytes| serde_json::from_slice::<ProjectMeta>(&bytes).ok())
        .map(|meta| meta.app);
    let parts: Vec<(&Mesh, String)> = match app.as_ref().and_then(|a| a["objects"].as_array()) {
        // Volumes come in the file after the parts, so `zip` leaves them out.
        Some(saved) => {
            let plate = |o: &serde_json::Value| o["plate"].as_u64().unwrap_or(0);
            let first = saved.iter().map(plate).min();
            objects
                .iter()
                .zip(saved)
                .filter(|(_, o)| Some(plate(o)) == first)
                .map(|(object, o)| {
                    let slot = o["filament"].as_u64().unwrap_or(1).max(1) as usize - 1;
                    let colour = app
                        .as_ref()
                        .and_then(|a| a["slots"][slot]["color"].as_str());
                    (&object.mesh, colour.unwrap_or(PLAIN_COLOUR).to_owned())
                })
                .collect()
        }
        None => {
            let colours = brixell_mesh::read_3mf_filaments(path);
            objects
                .iter()
                .map(|object| {
                    let slot = usize::from(object.extras.filament.max(1)) - 1;
                    let colour = colours.get(slot).map_or(PLAIN_COLOUR, |f| &f.color);
                    (&object.mesh, colour.to_owned())
                })
                .collect()
        }
    };
    if parts.is_empty() {
        return None;
    }
    let parts: Vec<(&Mesh, &str)> = parts.iter().map(|(m, c)| (*m, c.as_str())).collect();
    Some(brixell_engine::file_picture(&parts, 480, 360))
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
