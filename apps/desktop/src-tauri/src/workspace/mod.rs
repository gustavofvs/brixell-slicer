//! The slicer screen's state, kept apart from Tauri so it can be tested
//! like plain Rust: loaded models, profiles and the last slice.

mod community;
mod meshes;
mod profiles;
mod project;
mod slicing;
mod types;

pub use community::{InstalledSetup, SharedView};
pub(crate) use meshes::from_three;
pub use meshes::{CutRole, display_lod_target};
pub use project::file_picture;
pub use slicing::{calibration_inputs, run_post_process, take_post_process};
pub use types::*;

use brixell_core::print_file::PrintFile;
use brixell_core::profiles::{MachineInfo, ProfileError, ProfileKind, ProfileLibrary};
use brixell_mesh::{Mesh, MeshReport};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// Error sent to the interface: a stable code for the translated message,
/// plus technical detail for the log.
#[derive(Debug, Clone, PartialEq, Serialize, thiserror::Error)]
#[serde(rename_all = "camelCase")]
#[error("{code}: {detail}")]
pub struct AppError {
    pub code: &'static str,
    pub detail: String,
}

impl AppError {
    pub fn new(code: &'static str, detail: impl ToString) -> Self {
        Self {
            code,
            detail: detail.to_string(),
        }
    }
}

impl From<ProfileError> for AppError {
    fn from(e: ProfileError) -> Self {
        Self::new("profile", e)
    }
}

/// A model on the plate.
#[derive(Debug, Clone)]
pub(crate) struct Model {
    pub(crate) name: String,
    pub(crate) source: PathBuf,
    pub(crate) mesh: Arc<Mesh>,
    pub(crate) report: MeshReport,
    /// Cached simplified mesh for Prepare viewport display (high-poly models only).
    /// Always invalidated whenever `mesh` changes; never used for slicing or export.
    pub(crate) display_mesh: Option<Arc<Mesh>>,
}

impl Model {
    pub(crate) fn new(name: String, source: PathBuf, mesh: Mesh, report: MeshReport) -> Self {
        Self {
            name,
            source,
            mesh: Arc::new(mesh),
            report,
            display_mesh: None,
        }
    }

    pub(crate) fn with_display(
        name: String,
        source: PathBuf,
        mesh: Mesh,
        report: MeshReport,
        display_mesh: Option<Mesh>,
    ) -> Self {
        Self {
            name,
            source,
            mesh: Arc::new(mesh),
            report,
            display_mesh: display_mesh.map(Arc::new),
        }
    }

    pub(crate) fn info(&self, id: u32) -> ModelInfo {
        ModelInfo {
            id,
            name: self.name.clone(),
            source: self.source.to_string_lossy().into_owned(),
            report: self.report.clone(),
        }
    }
}

pub const DEFAULT_MACHINE: &str = "Anycubic Kobra 4 0.4 nozzle";
pub(crate) const DEFAULT_PROCESS: &str = "0.20mm Recommended @Anycubic Kobra 4 0.4 nozzle";
pub(crate) const DEFAULT_FILAMENT: &str = "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle";

#[derive(Debug, Default)]
pub struct Workspace {
    pub(crate) library: ProfileLibrary,
    /// Where the user's own profiles are saved (None in tests that don't save).
    pub(crate) user_dir: Option<PathBuf>,
    pub(crate) models: HashMap<u32, Model>,
    pub(crate) next_id: u32,
    pub(crate) last_gcode: Option<PathBuf>,
    /// Every G-code sliced this session (one per plate), the only files the
    /// preview and export may read.
    pub(crate) sliced: HashSet<PathBuf>,
    /// What a Bambu Lab printer needs besides the G-code, by its path.
    pub(crate) print_files: HashMap<PathBuf, PrintFile>,
}

impl Workspace {
    pub fn new(library: ProfileLibrary) -> Self {
        Self {
            library,
            ..Default::default()
        }
    }

    /// Adds the user's saved profiles and remembers where to save new ones.
    /// Returns the files that could not be read.
    pub fn with_user_profiles(mut self, dir: PathBuf) -> (Self, Vec<ProfileError>) {
        let errors = self.library.load_user_dir(&dir);
        self.user_dir = Some(dir);
        (self, errors)
    }

    /// Printers the user can pick: machine profiles meant to be used directly,
    /// by brand, newest line first, the common 0.4 mm nozzle ahead of the others.
    pub fn printers(&self) -> Vec<MachineInfo> {
        let mut list: Vec<MachineInfo> = self
            .library
            .of_kind(ProfileKind::Machine)
            .filter(|p| p.get_str("instantiation") != Some("false"))
            .filter_map(|p| MachineInfo::from_profile(p).ok())
            .collect();
        let nozzle = |m: &MachineInfo| (m.nozzle_diameter * 100.0).round() as i64;
        list.sort_by(|a, b| {
            let key = |m: &MachineInfo| (m.user, m.vendor.to_lowercase(), m.order);
            key(a)
                .cmp(&key(b))
                .then_with(|| a.model.cmp(&b.model))
                .then_with(|| (nozzle(a) != 40, nozzle(a)).cmp(&(nozzle(b) != 40, nozzle(b))))
                .then_with(|| a.name.cmp(&b.name))
        });
        list
    }

    pub fn remove(&mut self, id: u32) {
        self.models.remove(&id);
        if self.models.is_empty() {
            self.models.shrink_to_fit();
            self.last_gcode = None;
            self.sliced.clear();
            self.sliced.shrink_to_fit();
            self.print_files.clear();
        }
    }

    pub(crate) fn model(&self, id: u32) -> Result<&Model, AppError> {
        self.models
            .get(&id)
            .ok_or_else(|| AppError::new("modelNotFound", format!("model {id}")))
    }

    /// A part's mesh, shared: slow measurements run without holding the workspace.
    pub fn mesh_of(&self, id: u32) -> Result<Arc<Mesh>, AppError> {
        Ok(Arc::clone(&self.model(id)?.mesh))
    }

    /// What the printer runs for a pause (`machine_pause_gcode`); `M600` when the profile has none.
    pub fn pause_gcode(&self, machine: &str) -> String {
        self.library
            .get(ProfileKind::Machine, machine)
            .ok()
            .and_then(|p| p.get_str("machine_pause_gcode"))
            .filter(|g| !g.trim().is_empty())
            .unwrap_or("M600")
            .to_owned()
    }

    /// The G-code of one plate's slice (by the path its result gave), or the
    /// last slice. Only files this session sliced, so the frontend can't read
    /// anything else through it.
    pub fn gcode(&self, requested: Option<&str>) -> Result<PathBuf, AppError> {
        match requested {
            None => self
                .last_gcode
                .clone()
                .ok_or_else(|| AppError::new("noSlice", "nothing sliced yet")),
            Some(p) => self
                .sliced
                .get(Path::new(p))
                .cloned()
                .ok_or_else(|| AppError::new("noSlice", "unknown slice")),
        }
    }
}

#[cfg(test)]
mod tests;
