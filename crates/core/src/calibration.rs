//! What changes along a calibration print (Orca's Calibration menu): from
//! each band's height up, the G-code gets a new nozzle temperature, pressure
//! advance or retraction length. Done on the finished G-code, so it works the
//! same with any engine.

use serde::Deserialize;

/// From `z` mm up (until the next band), print with these values.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Band {
    pub z: f64,
    #[serde(default)]
    pub temperature: Option<f64>,
    #[serde(default)]
    pub pressure_advance: Option<f64>,
    /// Retraction length, mm.
    #[serde(default)]
    pub retraction: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CalibrationError {
    /// Retraction lengths can only be rewritten with relative extrusion (M83).
    #[error("the retraction test needs relative extrusion (M83)")]
    AbsoluteExtrusion,
}

/// The firmware's pressure advance command (Orca's choice per `gcode_flavor`).
fn pressure_advance(flavor: &str, k: f64) -> String {
    match flavor {
        "klipper" => format!("SET_PRESSURE_ADVANCE ADVANCE={k:.4}"),
        "reprapfirmware" => format!("M572 D0 S{k:.4}"),
        _ => format!("M900 K{k:.4}"),
    }
}

fn e_word(line: &str) -> Option<f64> {
    line.split_whitespace()
        .find_map(|w| w.strip_prefix('E'))
        .and_then(|v| v.parse().ok())
}

fn has_xyz(line: &str) -> bool {
    line.split_whitespace()
        .skip(1)
        .any(|w| w.starts_with(['X', 'Y', 'Z']))
}

fn set_e(line: &str, e: f64) -> String {
    line.split_whitespace()
        .map(|w| {
            if w.starts_with('E') {
                format!("E{e:.5}")
            } else {
                w.to_owned()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Adds the bands' commands to `gcode`. `base_retraction` is the length the
/// slicer used; retraction moves in a band are scaled to its length (wipes
/// included), and so are the moves that push the filament back.
pub fn apply(
    gcode: &str,
    bands: &[Band],
    flavor: &str,
    base_retraction: f64,
) -> Result<String, CalibrationError> {
    let mut bands: Vec<&Band> = bands.iter().filter(|b| b.z.is_finite()).collect();
    bands.sort_by(|a, b| a.z.total_cmp(&b.z));
    if bands.is_empty() {
        return Ok(gcode.to_owned());
    }
    let retracting = bands.iter().any(|b| b.retraction.is_some());
    let mut out = String::with_capacity(gcode.len() + bands.len() * 96);
    let mut relative = false;
    let mut in_change = false;
    let mut active: Option<usize> = None;
    let mut pending: Option<usize> = None;
    let mut retracted = false;
    for line in gcode.lines() {
        let code = line.split(';').next().unwrap_or("").trim();
        let comment = line.trim().strip_prefix(';').map(str::trim);
        match comment {
            Some("LAYER_CHANGE") => in_change = true,
            Some(c) if in_change && c.starts_with("Z:") => {
                in_change = false;
                if let Ok(z) = c[2..].trim().parse::<f64>() {
                    // A layer prints the plastic just below its top, so the layer
                    // whose top is exactly at a band's start still belongs below it.
                    let band = bands.iter().rposition(|b| z - 0.005 > b.z);
                    if band.is_some() && band != active {
                        active = band;
                        pending = band;
                    }
                }
            }
            Some(c) if c.starts_with("TYPE:") => {
                if let Some(i) = pending.take() {
                    let b = bands[i];
                    out.push_str(&format!("; BRIXELL_CALIBRATION band from {:.2} mm\n", b.z));
                    if let Some(t) = b.temperature {
                        out.push_str(&format!("M104 S{}\n", t.round()));
                    }
                    if let Some(k) = b.pressure_advance {
                        out.push_str(&pressure_advance(flavor, k));
                        out.push('\n');
                    }
                }
            }
            _ => {}
        }
        if code == "M83" {
            relative = true;
        } else if code == "M82" {
            relative = false;
        }
        // The slicer's own heater changes (the "other layers" temperature at
        // layer 2, say) would undo the band: they take the band's value.
        if let Some(t) = active.and_then(|i| bands[i].temperature)
            && let Some(rest) = code.strip_prefix("M104 S").or(code.strip_prefix("M109 S"))
            && rest
                .split_whitespace()
                .next()
                .and_then(|v| v.parse::<f64>().ok())
                .is_some_and(|v| v > 0.0)
        {
            out.push_str(&format!("{} S{}\n", &code[..4], t.round()));
            continue;
        }
        let is_move = code.starts_with("G1 ") || code.starts_with("G0 ");
        let len = active.and_then(|i| bands[i].retraction);
        if retracting
            && is_move
            && let Some(e) = e_word(code)
        {
            if !relative {
                return Err(CalibrationError::AbsoluteExtrusion);
            }
            if let Some(len) = len.filter(|_| base_retraction > 0.0) {
                let k = len / base_retraction;
                if e < 0.0 {
                    retracted = true;
                    out.push_str(&set_e(code, e * k));
                    out.push('\n');
                    continue;
                }
                if retracted && !has_xyz(code) {
                    retracted = false;
                    out.push_str(&set_e(code, e * k));
                    out.push('\n');
                    continue;
                }
            }
            if e > 0.0 && has_xyz(code) {
                retracted = false;
            }
        }
        out.push_str(line);
        out.push('\n');
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "M83\n;LAYER_CHANGE\n;Z:0.2\n;TYPE:Outer wall\nG1 X1 Y1 E0.5\nG1 E-0.8 F2400\nG1 X5 Y5 F9000\nG1 E0.8 F2400\n;LAYER_CHANGE\n;Z:5.2\n;TYPE:Outer wall\nG1 X1 Y1 E0.5\nG1 E-0.8 F2400\nG1 X5 Y5 F9000\nG1 E0.8 F2400\n";

    #[test]
    fn sets_temperature_and_pressure_advance_per_band() {
        let bands = [
            Band {
                z: 0.0,
                temperature: Some(230.0),
                pressure_advance: Some(0.02),
                retraction: None,
            },
            Band {
                z: 5.0,
                temperature: Some(225.0),
                pressure_advance: Some(0.04),
                retraction: None,
            },
        ];
        let out = apply(SAMPLE, &bands, "klipper", 0.8).unwrap();
        let first = out.find("M104 S230").unwrap();
        let second = out.find("M104 S225").unwrap();
        assert!(first < out.find(";Z:5.2").unwrap() && second > out.find(";Z:5.2").unwrap());
        assert!(out.contains("SET_PRESSURE_ADVANCE ADVANCE=0.0400"));
        // The layer whose top is at 5 mm stays in the band below.
        let edge = SAMPLE.replace(";Z:5.2", ";Z:5");
        assert!(
            !apply(&edge, &bands, "klipper", 0.8)
                .unwrap()
                .contains("M104 S225")
        );
        // The slicer's own temperature change keeps the band's value.
        let reheat = SAMPLE.replace(";Z:5.2\n", ";Z:5.2\nM104 S205\n");
        let out2 = apply(&reheat, &bands, "klipper", 0.8).unwrap();
        assert!(!out2.contains("S205") && out2.matches("M104 S225").count() == 2);
        assert!(
            apply(SAMPLE, &bands, "marlin", 0.8)
                .unwrap()
                .contains("M900 K0.0200")
        );
    }

    #[test]
    fn scales_retraction_per_band() {
        let bands = [
            Band {
                z: 0.0,
                temperature: None,
                pressure_advance: None,
                retraction: Some(0.4),
            },
            Band {
                z: 5.0,
                temperature: None,
                pressure_advance: None,
                retraction: Some(1.6),
            },
        ];
        let out = apply(SAMPLE, &bands, "klipper", 0.8).unwrap();
        assert!(
            out.contains("G1 E-0.40000 F2400") && out.contains("G1 E0.40000 F2400"),
            "{out}"
        );
        assert!(out.contains("G1 E-1.60000 F2400") && out.contains("G1 E1.60000 F2400"));
        // Extrusion while printing is left alone.
        assert_eq!(out.matches("G1 X1 Y1 E0.5").count(), 2);
        let absolute = SAMPLE.replace("M83", "M82");
        assert_eq!(
            apply(&absolute, &bands, "klipper", 0.8),
            Err(CalibrationError::AbsoluteExtrusion)
        );
    }
}
