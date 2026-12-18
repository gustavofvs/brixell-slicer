//! The contract every slicing engine follows: the OrcaSlicer bridge now,
//! the Brixell engine later. The interface and the rest of the app only talk
//! to this trait, so swapping engines changes nothing above it.

use crate::gcode::GcodeSummary;
use brixell_mesh::Mesh;
use serde::Serialize;
use serde_json::{Map, Value};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

/// An object on the bed, already moved, rotated and scaled.
#[derive(Debug, Clone)]
pub struct PlacedObject {
    pub name: String,
    /// Triangles in bed coordinates (mm), resting on z = 0.
    pub mesh: Mesh,
    /// Filament slot that prints it, from 1 (ACE slot 1).
    pub filament: u8,
}

/// Everything needed to slice one plate.
#[derive(Debug, Clone)]
pub struct SliceJob {
    pub objects: Vec<PlacedObject>,
    /// Machine profile values (Orca format).
    pub machine: Map<String, Value>,
    /// Process profile values with the user's overrides applied.
    pub process: Map<String, Value>,
    /// One filament profile per slot in use, slot 1 first.
    pub filaments: Vec<Map<String, Value>>,
    /// Empty folder the engine may write to. The G-code ends up here.
    pub work_dir: PathBuf,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineInfo {
    /// Stable id, saved with each slice ("orca", "anycubic-slicer-next", "brixell").
    pub id: String,
    /// Name shown to the user.
    pub name: String,
    pub version: Option<String>,
}

#[derive(Debug, Clone)]
pub struct SliceOutput {
    pub gcode_path: PathBuf,
    pub summary: GcodeSummary,
    pub engine: EngineInfo,
}

#[derive(Debug, thiserror::Error)]
pub enum SliceError {
    #[error("nothing to slice")]
    NoObjects,
    #[error("object {0} uses filament slot {1}, but only {2} filaments were given")]
    MissingFilament(String, u8, usize),
    #[error("slicing was cancelled")]
    Cancelled,
    #[error("could not write the slicing files: {0}")]
    Io(#[from] std::io::Error),
    #[error("the slicer failed: {0}")]
    Engine(String),
}

impl SliceJob {
    /// Checks the job before handing it to an engine.
    pub fn validate(&self) -> Result<(), SliceError> {
        if self.objects.is_empty() {
            return Err(SliceError::NoObjects);
        }
        for o in &self.objects {
            if o.filament == 0 || usize::from(o.filament) > self.filaments.len() {
                return Err(SliceError::MissingFilament(
                    o.name.clone(),
                    o.filament,
                    self.filaments.len(),
                ));
            }
        }
        Ok(())
    }
}

/// Lets the interface stop a slice that is running.
#[derive(Debug, Clone, Default)]
pub struct CancelToken(Arc<AtomicBool>);

impl CancelToken {
    pub fn cancel(&self) {
        self.0.store(true, Ordering::Relaxed);
    }

    pub fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::Relaxed)
    }
}

pub trait SlicerEngine: Send + Sync {
    fn info(&self) -> EngineInfo;
    fn slice(&self, job: &SliceJob, cancel: &CancelToken) -> Result<SliceOutput, SliceError>;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn job(filament: u8, filaments: usize) -> SliceJob {
        SliceJob {
            objects: vec![PlacedObject {
                name: "peça".into(),
                mesh: Mesh::default(),
                filament,
            }],
            machine: Map::new(),
            process: Map::new(),
            filaments: vec![Map::new(); filaments],
            work_dir: PathBuf::new(),
        }
    }

    #[test]
    fn checks_filament_slots() {
        assert!(job(1, 1).validate().is_ok());
        assert!(matches!(
            job(2, 1).validate(),
            Err(SliceError::MissingFilament(_, 2, 1))
        ));
        assert!(matches!(
            job(0, 1).validate(),
            Err(SliceError::MissingFilament(..))
        ));
    }

    #[test]
    fn rejects_empty_plates() {
        let mut j = job(1, 1);
        j.objects.clear();
        assert!(matches!(j.validate(), Err(SliceError::NoObjects)));
    }

    #[test]
    fn cancel_token_is_shared() {
        let t = CancelToken::default();
        let other = t.clone();
        other.cancel();
        assert!(t.is_cancelled());
    }
}
