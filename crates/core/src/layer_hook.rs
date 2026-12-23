//! The door other code uses to change how the engine prints.
//!
//! After the engine has planned every line of a layer and before it writes
//! any G-code, a [`LayerHook`] sees the lines and may move, reorder, add or
//! drop them, or give them their own speed, flow, fan and height. This is how
//! plugins bring new ways of printing. Everything is in millimetres; the
//! engine checks what comes back before it prints it.

use crate::engine::CancelToken;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// Loops as `x0, y0, x1, y1, …`. Outer borders run counter-clockwise, holes
/// clockwise.
pub type Outline = Vec<Vec<f64>>;

fn one() -> f64 {
    1.0
}

fn is_one(v: &f64) -> bool {
    (*v - 1.0).abs() < f64::EPSILON
}

/// One printed line.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannedPath {
    /// What the line is for: `outerWall`, `sparseInfill`, `bridge`…
    pub feature: String,
    /// `x0, y0, x1, y1, …`; a closed loop repeats its first point.
    pub points: Vec<f64>,
    pub width: f64,
    /// Plastic pushed, over what the engine would push.
    #[serde(default = "one", skip_serializing_if = "is_one")]
    pub flow: f64,
    /// mm/s; `None` keeps the speed of the feature.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speed: Option<f64>,
    /// Part fan while it prints, %; `None` keeps the layer's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fan: Option<f64>,
    /// Height of each point over the layer's own, mm. Empty for a flat line.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub z: Vec<f64>,
    /// Object of the plate it belongs to.
    #[serde(default)]
    pub object: usize,
    /// Position of this line in the layer the hook received. Keeps what the
    /// hook never sees (filament, overhang, the object's settings); a new
    /// line leaves it out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<usize>,
}

/// One layer, planned but not written.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannedLayer {
    /// Position in the print, from 0.
    pub index: usize,
    /// Height of the nozzle, mm.
    pub z: f64,
    /// Thickness, mm.
    pub height: f64,
    /// The parts cut at this layer.
    pub outline: Outline,
    /// The parts cut at the layer under it; empty on the first.
    pub below: Outline,
    pub paths: Vec<PlannedPath>,
}

/// What does not change from layer to layer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintInfo {
    pub layer_count: usize,
    pub nozzle: f64,
    /// `min x, min y, max x, max y` of the bed.
    pub bed: [f64; 4],
    pub max_height: f64,
    /// Names of the objects, in the order `PlannedPath::object` counts them.
    pub objects: Vec<String>,
}

/// A layer the hook changed, with the lines to print instead.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedLayer {
    pub index: usize,
    pub paths: Vec<PlannedPath>,
}

pub trait LayerHook: Send + Sync {
    /// Who changes the print and how: two hooks with the same key must do the
    /// same thing, because sliced plates are remembered by it.
    fn key(&self) -> String;

    /// Gets a run of layers, bottom up, and answers with the changed ones.
    fn change(
        &self,
        info: &PrintInfo,
        layers: Vec<PlannedLayer>,
        cancel: &CancelToken,
    ) -> Result<Vec<ChangedLayer>, String>;
}

/// A hook inside a job. Its `Debug` text is its key, so whatever remembers a
/// job by what is in it also tells two ways of printing apart.
#[derive(Clone)]
pub struct Hook(pub Arc<dyn LayerHook>);

impl std::fmt::Debug for Hook {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Hook({:?})", self.0.key())
    }
}
