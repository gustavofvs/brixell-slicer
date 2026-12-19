//! Lines the Anycubic Cloud and the Kobra firmware read from a G-code.
//!
//! - A `; statistics = begin` … `end` block at the end, as Anycubic Slicer Next
//!   writes it: the cloud reads the print time, filament and model size from it
//!   when it takes in an upload.
//! - `; paint_info = [...]` near the top: the colour and material of each
//!   filament, which the Kobra's firmware reads for the ACE.
//!
//! Both are added only when missing, so a file from Slicer Next stays as it is.

use crate::model::SlotMapping;
use serde_json::json;

/// Returns the G-code with the cloud's statistics block and the ACE header added.
pub fn prepare_gcode(bytes: Vec<u8>, mapping: &[SlotMapping]) -> Vec<u8> {
    let Ok(text) = String::from_utf8(bytes.clone()) else {
        return bytes;
    };
    let mut out = String::with_capacity(text.len() + 1024);
    if let Some(header) = paint_info(&text, mapping) {
        out.push_str(&header);
    }
    out.push_str(&text);
    if let Some(block) = statistics_block(&text) {
        if !out.ends_with('\n') {
            out.push('\n');
        }
        out.push_str(&block);
    }
    out.into_bytes()
}

fn paint_info(text: &str, mapping: &[SlotMapping]) -> Option<String> {
    if mapping.is_empty() || text.contains("; paint_info =") {
        return None;
    }
    let mut sorted: Vec<&SlotMapping> = mapping.iter().collect();
    sorted.sort_by_key(|m| m.filament);
    let info: Vec<_> = sorted
        .iter()
        .map(|m| {
            json!({
                "paint_index": m.filament,
                "paint_color": m.color,
                "material_type": m.material,
            })
        })
        .collect();
    Some(format!(
        "; paint_info = {}\n",
        serde_json::Value::from(info)
    ))
}

/// Value of a `G0`/`G1` word such as `X12.5`, before any comment.
fn word(line: &str, letter: char) -> Option<f64> {
    let code = line.split(';').next().unwrap_or_default();
    code.split_ascii_whitespace()
        .skip(1)
        .find_map(|w| w.strip_prefix(letter)?.parse().ok())
}

fn after<'a>(line: &'a str, prefix: &str) -> Option<&'a str> {
    line.strip_prefix(prefix).map(str::trim)
}

pub(crate) fn statistics_block(text: &str) -> Option<String> {
    if text.contains("; statistics = begin") {
        return None;
    }
    let (mut time, mut layers, mut grams, mut max_z_comment) = (None, None, None, None);
    let (mut x, mut y, mut z, mut e) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    let mut absolute_e = true; // Marlin's default until M83
    let (mut min_x, mut max_x, mut min_y, mut max_y) = (f64::MAX, f64::MIN, f64::MAX, f64::MIN);
    let mut max_z = 0.0f64;
    for raw in text.lines() {
        let line = raw.trim_end();
        if line.starts_with(';') {
            if let Some(v) = after(line, "; estimated printing time (normal mode) =") {
                time = Some(v.to_owned());
            } else if let Some(v) = after(line, "; total layers count =") {
                layers = Some(v.to_owned());
            } else if let Some(v) = after(line, "; total filament used [g] =") {
                grams = Some(v.to_owned());
            } else if let Some(v) = after(line, "; max_z_height:") {
                max_z_comment = Some(v.to_owned());
            }
            continue;
        }
        if line.starts_with("M82") {
            absolute_e = true;
        } else if line.starts_with("M83") {
            absolute_e = false;
        } else if line.starts_with("G92") {
            if let Some(v) = word(line, 'E') {
                e = v;
            }
        }
        if !(line.starts_with("G1 ") || line.starts_with("G0 ")) {
            continue;
        }
        let (nx, ny, nz, ne) = (
            word(line, 'X'),
            word(line, 'Y'),
            word(line, 'Z'),
            word(line, 'E'),
        );
        let (px, py) = (x, y);
        x = nx.unwrap_or(x);
        y = ny.unwrap_or(y);
        z = nz.unwrap_or(z);
        let extrudes = match ne {
            Some(v) if absolute_e => {
                let more = v > e + 1e-9;
                e = v;
                more
            }
            Some(v) => v > 0.0,
            None => false,
        };
        if extrudes && (nx.is_some() || ny.is_some()) {
            // Both ends of the line it draws.
            min_x = min_x.min(x).min(px);
            max_x = max_x.max(x).max(px);
            min_y = min_y.min(y).min(py);
            max_y = max_y.max(y).max(py);
            max_z = max_z.max(z);
        }
    }
    let time = time?;
    let mut out = String::from("; statistics = begin\n");
    if let Some(g) = grams {
        out.push_str(&format!("; used_filament = {g}\n"));
    }
    out.push_str(&format!("; print_time = {time}\n"));
    if max_x >= min_x {
        let height = max_z_comment.unwrap_or_else(|| format!("{max_z:.2}"));
        out.push_str(&format!(
            "; model_size = {:.2},{:.2},{height}\n",
            max_x - min_x,
            max_y - min_y
        ));
    }
    if let Some(l) = layers {
        out.push_str(&format!("; total_layers = {l}\n"));
    }
    out.push_str("; statistics = end\n");
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const GCODE: &str = "\
; total filament used [g] = 15.02
; total layers count = 112
; estimated printing time (normal mode) = 47m 3s
M83
G1 X10 Y10 Z0.2 F3000
G1 X60 Y10 E2.5
G1 X60 Y40 E1.5 ; perimeter
G1 Z22.4
G1 X100 Y100
G1 X70 Y40
G1 X10 Y40 E0.8
";

    fn map() -> SlotMapping {
        SlotMapping {
            filament: 0,
            slot: 1,
            material: "PETG".into(),
            color: [0, 128, 255],
            grams: 15.0,
        }
    }

    #[test]
    fn adds_the_statistics_block() {
        let block = statistics_block(GCODE).unwrap();
        assert!(block.contains("; print_time = 47m 3s"));
        assert!(block.contains("; used_filament = 15.02"));
        assert!(block.contains("; total_layers = 112"));
        // Footprint of the extruding moves only (the travel to 100,100 is left out).
        assert!(
            block.contains("; model_size = 60.00,30.00,22.40"),
            "{block}"
        );
        assert!(block.starts_with("; statistics = begin\n"));
        assert!(block.ends_with("; statistics = end\n"));
    }

    #[test]
    fn absolute_extrusion_counts_only_growth() {
        let g = "; estimated printing time (normal mode) = 1m\nM82\nG92 E0\nG1 X0 Y0 E1\nG1 X5 Y0 E2\nG1 X50 Y50 E2\n";
        let block = statistics_block(g).unwrap();
        assert!(block.contains("; model_size = 5.00,0.00,"), "{block}");
    }

    #[test]
    fn leaves_files_that_already_have_it() {
        assert!(statistics_block("; statistics = begin\n; statistics = end\n").is_none());
        assert!(
            statistics_block("G1 X1 E1\n").is_none(),
            "no print time, no block"
        );
    }

    #[test]
    fn prepare_adds_header_and_block_once() {
        let once = prepare_gcode(GCODE.as_bytes().to_vec(), &[map()]);
        let text = String::from_utf8(once.clone()).unwrap();
        assert!(text.starts_with(
            "; paint_info = [{\"material_type\":\"PETG\",\"paint_color\":[0,128,255],\"paint_index\":0}]\n"
        ));
        assert!(text.ends_with("; statistics = end\n"));
        let twice = prepare_gcode(once.clone(), &[map()]);
        assert_eq!(twice, once);
    }

    #[test]
    fn no_slots_no_header() {
        let text = String::from_utf8(prepare_gcode(GCODE.as_bytes().to_vec(), &[])).unwrap();
        assert!(!text.contains("paint_info"));
    }
}
