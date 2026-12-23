//! Test prints for tuning a filament (Orca's Calibration menu): the shapes
//! only. What changes along them (temperature, flow, pressure advance,
//! retraction, speed) is set by the app when it slices them.

use serde::Deserialize;

use crate::boolean::{BoolOp, boolean};
use crate::extrude::extrude;
use crate::geometry::Transform;
use crate::mesh::Mesh;
use crate::primitives::cylinder;
use crate::text::{TextOptions, font_families, text_mesh};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CalibrationShape {
    /// One 10 mm block per label, each with a 45° overhang: one temperature per block.
    TemperatureTower,
    /// A flat tile with its label on top: one flow ratio per tile.
    FlowTile,
    /// A square tower `height` mm tall, printed with walls only.
    PressureTower,
    /// Two pillars on a thin base, `height` mm tall: travel between them shows stringing.
    RetractionTower,
    /// A round tower `height` mm tall, printed as a single wall.
    SpeedTower,
}

/// Block height of the temperature tower.
pub const TOWER_BLOCK: f32 = 10.0;

fn shift(m: Mesh, x: f32, y: f32, z: f32) -> Mesh {
    m.transformed(&Transform {
        m: [[1.0, 0.0, 0.0, x], [0.0, 1.0, 0.0, y], [0.0, 0.0, 1.0, z]],
    })
}

fn cuboid(x: f32, y: f32, z: f32) -> Mesh {
    let (x, y) = (f64::from(x), f64::from(y));
    extrude(
        &[vec![vec![[0.0, 0.0], [x, 0.0], [x, y], [0.0, y]]]],
        f64::from(z),
    )
}

/// A label in a font most computers have; `None` without fonts.
fn label(text: &str, size: f64, depth: f64) -> Option<Mesh> {
    let fonts = font_families();
    let font = [
        "Helvetica Neue",
        "Helvetica",
        "Arial",
        "Segoe UI",
        "Inter",
        "DejaVu Sans",
    ]
    .iter()
    .find(|f| fonts.iter().any(|n| n == *f))
    .map(|f| (*f).to_owned())
    .or_else(|| fonts.first().cloned())?;
    let m = text_mesh(&TextOptions {
        text: text.to_owned(),
        font,
        size,
        depth,
        bold: true,
        italic: false,
        tag: None,
    })
    .ok()?;
    // Centered on X = Y = 0.
    let b = m.bounds()?;
    let c = b.center();
    Some(shift(m, -c.x, -c.y, 0.0))
}

fn with_label(body: Mesh, text: Option<Mesh>) -> Mesh {
    match text {
        Some(t) => boolean(&body, &t, BoolOp::Union).unwrap_or(body),
        None => body,
    }
}

/// The shape, lying on Z = 0 with its corner at the origin.
pub fn calibration_mesh(shape: CalibrationShape, labels: &[String], height: f32) -> Mesh {
    match shape {
        CalibrationShape::TemperatureTower => {
            let n = labels.len().max(1);
            // Sawtooth right side: a 45° overhang per block.
            let mut profile = vec![[0.0, 0.0], [20.0, 0.0]];
            for i in 0..n {
                let z = f64::from(TOWER_BLOCK) * i as f64;
                profile.push([30.0, z + 10.0]);
                if i + 1 < n {
                    profile.push([20.0, z + 10.0]);
                }
            }
            profile.push([0.0, f64::from(TOWER_BLOCK) * n as f64]);
            // Drawn in XZ: turn the extrusion so it runs along Y, 12 mm deep.
            let tower = extrude(&[vec![profile]], 12.0).transformed(&Transform {
                m: [
                    [1.0, 0.0, 0.0, 0.0],
                    [0.0, 0.0, -1.0, 12.0],
                    [0.0, 1.0, 0.0, 0.0],
                ],
            });
            let mut out = tower;
            for (i, l) in labels.iter().enumerate() {
                // Standing on the front face (Y = 0), sticking out 0.6 mm.
                let Some(t) = label(l, 4.0, 0.8) else { break };
                let t = t.transformed(&Transform {
                    m: [
                        [1.0, 0.0, 0.0, 10.0],
                        [0.0, 0.0, -1.0, 0.2],
                        [0.0, 1.0, 0.0, TOWER_BLOCK * i as f32 + 5.0],
                    ],
                });
                out = with_label(out, Some(t));
            }
            out
        }
        CalibrationShape::FlowTile => {
            let tile = cuboid(25.0, 25.0, 3.0);
            let text = labels
                .first()
                .and_then(|l| label(l, 7.0, 0.8))
                .map(|t| shift(t, 12.5, 12.5, 2.8));
            with_label(tile, text)
        }
        CalibrationShape::PressureTower => cuboid(30.0, 30.0, height.max(1.0)),
        CalibrationShape::RetractionTower => {
            let base = cuboid(46.0, 10.0, 1.0);
            let h = height.max(2.0);
            let a = shift(cuboid(8.0, 8.0, h), 1.0, 1.0, 0.0);
            let b = shift(cuboid(8.0, 8.0, h), 37.0, 1.0, 0.0);
            let joined = boolean(&base, &a, BoolOp::Union).unwrap_or(base);
            boolean(&joined, &b, BoolOp::Union).unwrap_or(joined)
        }
        CalibrationShape::SpeedTower => cylinder(15.0, height.max(1.0), 96),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_test_shape_is_a_closed_solid() {
        let labels: Vec<String> = ["230", "225", "220"]
            .iter()
            .map(|s| (*s).to_owned())
            .collect();
        for shape in [
            CalibrationShape::TemperatureTower,
            CalibrationShape::FlowTile,
            CalibrationShape::PressureTower,
            CalibrationShape::RetractionTower,
            CalibrationShape::SpeedTower,
        ] {
            let r = calibration_mesh(shape, &labels, 20.0).report();
            assert!(r.is_watertight && !r.is_inverted, "{shape:?} {r:?}");
            assert!(r.bounds.min.z.abs() < 1e-3, "{shape:?} rests on the bed");
        }
        let tower = calibration_mesh(CalibrationShape::TemperatureTower, &labels, 0.0).report();
        assert!((tower.bounds.size().z - 30.0).abs() < 1e-3);
    }
}
