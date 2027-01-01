//! The contract every slicing engine follows: the OrcaSlicer bridge now,
//! the Brixell engine later. The interface and the rest of the app only talk
//! to this trait, so swapping engines changes nothing above it.

use crate::gcode::GcodeSummary;
use brixell_mesh::Mesh;
use serde::Serialize;
use serde_json::{Map, Value};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

/// An object on the bed, already moved, rotated and scaled.
#[derive(Debug, Clone, Default)]
pub struct PlacedObject {
    pub name: String,
    /// Triangles in bed coordinates (mm), resting on z = 0.
    pub mesh: Mesh,
    /// Filament slot that prints it, from 1 (ACE slot 1).
    pub filament: u8,
    /// Everything Orca lets you attach to one object: its own settings,
    /// height ranges, modifiers, painting and a variable layer height.
    pub extras: ObjectExtras,
}

/// Per-object additions. All empty for a plain part.
#[derive(Debug, Clone, Default)]
pub struct ObjectExtras {
    /// Settings of this object only (Orca's "per-object settings"), in the
    /// process profile's format, over the plate's process.
    pub settings: Map<String, Value>,
    /// Bands of height with their own settings ("height range modifier").
    pub ranges: Vec<HeightRange>,
    /// Extra volumes attached to the object, in bed coordinates.
    pub volumes: Vec<Volume>,
    /// Variable layer height: (z, layer height) pairs going up, mm. Empty
    /// means the process's layer height everywhere.
    pub layer_heights: Vec<(f64, f64)>,
    /// Painted triangles, by index into `mesh.triangles`.
    pub paint: Paint,
    /// Brim ears put by hand. An object with any prints no other brim.
    pub brim_ears: Vec<BrimEar>,
}

/// A round piece of brim that holds one spot of the first layer down.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BrimEar {
    /// Its middle, in bed coordinates.
    pub x: f64,
    pub y: f64,
    pub radius: f64,
}

#[derive(Debug, Clone, Default)]
pub struct HeightRange {
    pub from_z: f64,
    pub to_z: f64,
    pub settings: Map<String, Value>,
}

/// What an attached volume does (Orca's part types).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VolumeKind {
    /// Printed as part of the object (Orca's "add part").
    Part,
    /// Carves its shape out of the object.
    Negative,
    /// The object inside it prints with the volume's settings.
    Modifier,
    /// No support grows inside it.
    SupportBlocker,
    /// Support grows inside it even where the angle would not ask for it.
    SupportEnforcer,
}

#[derive(Debug, Clone)]
pub struct Volume {
    pub kind: VolumeKind,
    pub mesh: Mesh,
    /// Settings of a modifier; empty for the other kinds.
    pub settings: Map<String, Value>,
    /// Filament slot (from 1) a part prints with, or everything inside a
    /// modifier; 0 prints with the object's.
    pub filament: u8,
}

/// Triangles painted with Orca's paint tools.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Paint {
    pub support_enforce: Vec<u32>,
    pub support_block: Vec<u32>,
    pub seam_enforce: Vec<u32>,
    pub seam_block: Vec<u32>,
    /// Walls that print rough (fuzzy skin).
    pub fuzzy: Vec<u32>,
    /// (triangle, filament slot from 1) for multi-color painting.
    pub colors: Vec<(u32, u8)>,
    /// Triangles painted in part: the brush split them, so a small spot on
    /// a big face stays small.
    pub pieces: Vec<PaintPiece>,
}

/// A painted piece of one triangle.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct PaintPiece {
    pub tri: u32,
    /// 1 support on, 2 support off, 3 seam on, 4 seam off, 5 fuzzy
    /// skin, 10 + slot colour.
    pub kind: u8,
    /// Each corner as barycentric weights of the triangle's second and third
    /// vertex, in 1/65535.
    pub corners: [[u16; 2]; 3],
}

impl ObjectExtras {
    pub fn is_empty(&self) -> bool {
        self.settings.is_empty()
            && self.ranges.is_empty()
            && self.volumes.is_empty()
            && self.layer_heights.is_empty()
            && self.paint == Paint::default()
            && self.brim_ears.is_empty()
    }
}

/// Plate-wide additions, made on the preview.
#[derive(Debug, Clone, Default)]
pub struct PlateExtras {
    /// From the layer at this height (mm) on, everything prints with this
    /// filament slot (from 1): Orca's "change filament" on the layer slider.
    pub color_changes: Vec<(f64, u8)>,
    /// The person swaps the spools: every filament change becomes the
    /// printer's pause, with no tool command, purge or prime tower.
    pub manual_changes: bool,
    /// Changes the planned lines of each layer before the G-code is written,
    /// one after the other (new ways of printing, from plugins).
    pub hooks: Vec<crate::layer_hook::Hook>,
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
    pub plate: PlateExtras,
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
    /// The plate cannot be printed like this whatever the slicer, and the
    /// person can fix it: a code for the interface and the parts it is about.
    #[error("{0}: {1}")]
    Plate(&'static str, String),
    /// A way of printing from a plugin gave up or answered nonsense.
    #[error("{0}")]
    Hook(String),
}

impl SliceJob {
    /// Checks the job before handing it to an engine.
    pub fn validate(&self) -> Result<(), SliceError> {
        if self.objects.is_empty() {
            return Err(SliceError::NoObjects);
        }
        for &(_, slot) in &self.plate.color_changes {
            if slot == 0 || usize::from(slot) > self.filaments.len() {
                return Err(SliceError::MissingFilament(
                    "color change".into(),
                    slot,
                    self.filaments.len(),
                ));
            }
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

/// How far a slice is, for the interface to show while it runs.
#[derive(Clone, Default)]
pub struct Progress(Arc<AtomicU32>);

impl Progress {
    /// The whole slice, in the steps counted here.
    const WHOLE: f64 = 1_000_000.0;

    /// From 0 to 1; it never goes back.
    pub fn get(&self) -> f64 {
        f64::from(self.0.load(Ordering::Relaxed)) / Self::WHOLE
    }

    /// Everything up to `to` is done.
    pub fn reach(&self, to: f64) {
        self.0
            .fetch_max((to * Self::WHOLE) as u32, Ordering::Relaxed);
    }

    /// One more piece is done, worth `part` of the slice. Its stage ends at
    /// `to`: pieces nobody counted on do not go past it.
    pub fn step(&self, part: f64, to: f64) {
        let (part, to) = ((part * Self::WHOLE) as u32, (to * Self::WHOLE) as u32);
        let now = self.0.load(Ordering::Relaxed);
        if now < to {
            // Two pieces done at the same instant may count as one: the end of
            // the stage makes up for it.
            self.0.fetch_max((now + part).min(to), Ordering::Relaxed);
        }
    }
}

/// Always the same text: settings are compared by how they print, and how far
/// a slice is says nothing about them.
impl std::fmt::Debug for Progress {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Progress")
    }
}

/// Lets the interface stop and follow a slice that is running.
#[derive(Debug, Clone, Default)]
pub struct CancelToken {
    stop: Arc<AtomicBool>,
    progress: Progress,
}

impl CancelToken {
    pub fn cancel(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }

    pub fn progress(&self) -> &Progress {
        &self.progress
    }

    /// Whether both stop the same slice.
    pub fn is(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.stop, &other.stop)
    }

    pub fn is_cancelled(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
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
                extras: Default::default(),
            }],
            machine: Map::new(),
            process: Map::new(),
            filaments: vec![Map::new(); filaments],
            work_dir: PathBuf::new(),
            plate: Default::default(),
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
    fn progress_only_goes_forward_and_stays_in_its_stage() {
        let p = Progress::default();
        p.reach(0.1);
        for _ in 0..30 {
            p.step(0.02, 0.4);
        }
        assert!((p.get() - 0.4).abs() < 1e-6);
        p.reach(0.2);
        assert!((p.get() - 0.4).abs() < 1e-6);
        p.reach(1.0);
        assert!((p.get() - 1.0).abs() < 1e-6);
    }

    #[test]
    fn cancel_token_is_shared() {
        let t = CancelToken::default();
        let other = t.clone();
        other.cancel();
        assert!(t.is_cancelled());
    }
}
