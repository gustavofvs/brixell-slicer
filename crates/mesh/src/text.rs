//! 3D text (Orca's text tool): letters in one of the computer's fonts, made
//! solid. The text is laid out as SVG text and goes through the same path as
//! an imported drawing, so kerning and accents come out right.

use serde::Deserialize;

use crate::LoadError;
use crate::boolean::{BoolOp, boolean};
use crate::extrude::extrude;
use crate::geometry::Transform;
use crate::mesh::Mesh;
use crate::svg::{SYSTEM_FONTS, parse_with_depth};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextOptions {
    pub text: String,
    /// Font family name, as `font_families` lists them.
    pub font: String,
    /// Height of a capital letter, about, in mm.
    pub size: f64,
    /// Thickness, in mm.
    pub depth: f64,
    #[serde(default)]
    pub bold: bool,
    #[serde(default)]
    pub italic: bool,
    /// Thickness, in mm, of a name tag under the letters, with a hole for a key ring.
    #[serde(default)]
    pub tag: Option<f64>,
}

/// A capital letter is about 0.7 of the font size in most fonts.
const CAP_HEIGHT: f64 = 0.7;
const MM_PER_PX: f64 = 25.4 / 96.0;
/// The letters sink this far into the tag, so both become one solid.
const TAG_OVERLAP: f64 = 0.2;
const KEY_RING_RADIUS: f64 = 2.2;

fn escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// The text as a closed part, lying on Z = 0. Several lines are centered under each other.
pub fn text_mesh(opts: &TextOptions) -> Result<Mesh, LoadError> {
    let lines: Vec<&str> = opts.text.lines().filter(|l| !l.trim().is_empty()).collect();
    if lines.is_empty()
        || !(0.5..=500.0).contains(&opts.size)
        || !(0.1..=200.0).contains(&opts.depth)
        || opts.tag.is_some_and(|t| !(0.4..=50.0).contains(&t))
    {
        return Err(LoadError::Svg("empty text or size out of range".into()));
    }
    let px = opts.size / CAP_HEIGHT / MM_PER_PX;
    let spans: String = lines
        .iter()
        .enumerate()
        .map(|(i, l)| {
            format!(
                r#"<tspan x="0" dy="{}">{}</tspan>"#,
                if i == 0 { 0.0 } else { px * 1.2 },
                escape(l)
            )
        })
        .collect();
    let svg = format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="10000" height="10000"><text x="0" y="{px}" font-family="'{}'" font-size="{px}" font-weight="{}" font-style="{}" text-anchor="middle" xml:space="preserve">{spans}</text></svg>"#,
        // Quoted: a name such as "Baloo 2" isn't a family without quotes.
        escape(&opts.font).replace('\'', ""),
        if opts.bold { "bold" } else { "normal" },
        if opts.italic { "italic" } else { "normal" },
    );
    let mut objects = parse_with_depth(svg.as_bytes(), "text", opts.depth)?;
    let letters = objects.remove(0).mesh;
    Ok(match opts.tag {
        Some(thickness) => on_tag(letters, opts.size, thickness),
        None => letters,
    })
}

/// Points of a circle's arc, both ends included.
fn arc(center: [f64; 2], r: f64, from: f64, to: f64, steps: usize) -> Vec<[f64; 2]> {
    (0..=steps)
        .map(|i| {
            let a = from + (to - from) * i as f64 / steps as f64;
            [center[0] + r * a.cos(), center[1] + r * a.sin()]
        })
        .collect()
}

/// The letters standing on a rounded plate that has a key ring hole on its left.
fn on_tag(letters: Mesh, size: f64, thickness: f64) -> Mesh {
    use std::f64::consts::{FRAC_PI_2, PI, TAU};
    let Some(b) = letters.bounds() else {
        return letters;
    };
    let margin = (size * 0.35).max(2.0);
    let (y0, y1) = (f64::from(b.min.y) - margin, f64::from(b.max.y) + margin);
    let x0 = f64::from(b.min.x) - margin - KEY_RING_RADIUS * 3.0;
    let x1 = f64::from(b.max.x) + margin;
    let r = (margin + 1.0).min((y1 - y0) / 2.0);
    let mut outer = arc([x1 - r, y1 - r], r, 0.0, FRAC_PI_2, 12);
    outer.extend(arc([x0 + r, y1 - r], r, FRAC_PI_2, PI, 12));
    outer.extend(arc([x0 + r, y0 + r], r, PI, PI + FRAC_PI_2, 12));
    outer.extend(arc([x1 - r, y0 + r], r, PI + FRAC_PI_2, TAU, 12));
    let mut hole = arc(
        [x0 + KEY_RING_RADIUS * 2.0, (y0 + y1) / 2.0],
        KEY_RING_RADIUS,
        0.0,
        TAU,
        40,
    );
    hole.pop();
    let plate = extrude(&[vec![outer, hole]], thickness);
    let mut lift = Transform::IDENTITY;
    lift.m[2][3] = (thickness - TAG_OVERLAP) as f32;
    let raised = letters.transformed(&lift);
    boolean(&plate, &raised, BoolOp::Union).unwrap_or_else(|_| {
        // Overlapping solids still slice as one.
        let mut both = plate;
        both.append(&raised);
        both
    })
}

/// Font families installed on the computer, sorted, each once.
pub fn font_families() -> Vec<String> {
    let mut names: Vec<String> = SYSTEM_FONTS
        .faces()
        .flat_map(|f| f.families.iter().map(|(n, _)| n.clone()))
        .collect();
    names.sort_by_key(|n| n.to_lowercase());
    names.dedup();
    names
}

#[cfg(test)]
mod tests {
    use super::*;

    /// None on a machine without fonts (some CI images), which can't lay out text.
    fn any_font() -> Option<String> {
        let families = font_families();
        families
            .iter()
            .find(|f| {
                f.contains("DejaVu Sans")
                    || f.contains("Liberation Sans")
                    || f.contains("Arial")
                    || f.contains("Segoe UI")
            })
            .or_else(|| families.first())
            .cloned()
    }

    #[test]
    fn a_name_tag_is_one_closed_solid_with_a_hole() {
        let Some(font) = any_font() else { return };
        let mesh = text_mesh(&TextOptions {
            text: "João".into(),
            font,
            size: 12.0,
            depth: 1.8,
            bold: true,
            italic: false,
            tag: Some(2.0),
        })
        .unwrap();
        let r = mesh.report();
        assert!(r.is_watertight, "{r:?}");
        assert!((r.bounds.size().z - 3.6).abs() < 1e-3, "{:?}", r.bounds);
        assert!(r.bounds.min.z.abs() < 1e-4, "{:?}", r.bounds);
        // One piece: the dots and accents hold on to the plate.
        assert_eq!(crate::split_parts(&mesh).len(), 1);
    }

    #[test]
    fn text_becomes_a_solid_of_the_asked_depth() {
        let Some(font) = any_font() else { return };
        let mesh = text_mesh(&TextOptions {
            text: "Brixell".into(),
            font,
            size: 10.0,
            depth: 2.0,
            bold: false,
            italic: false,
            tag: None,
        })
        .unwrap();
        let r = mesh.report();
        assert!(r.is_watertight, "{r:?}");
        assert!((r.bounds.size().z - 2.0).abs() < 1e-3);
        assert!(r.bounds.size().x > 30.0, "{:?}", r.bounds);
    }

    #[test]
    fn refuses_empty_text() {
        let opts = TextOptions {
            text: "  \n".into(),
            font: "x".into(),
            size: 10.0,
            depth: 2.0,
            bold: false,
            italic: false,
            tag: None,
        };
        assert!(text_mesh(&opts).is_err());
    }
}
