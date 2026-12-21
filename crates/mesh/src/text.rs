//! 3D text (Orca's text tool): letters in one of the computer's fonts, made
//! solid. The text is laid out as SVG text and goes through the same path as
//! an imported drawing, so kerning and accents come out right.

use serde::Deserialize;

use crate::LoadError;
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
}

/// A capital letter is about 0.7 of the font size in most fonts.
const CAP_HEIGHT: f64 = 0.7;
const MM_PER_PX: f64 = 25.4 / 96.0;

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
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="10000" height="10000"><text x="0" y="{px}" font-family="{}" font-size="{px}" font-weight="{}" font-style="{}" text-anchor="middle" xml:space="preserve">{spans}</text></svg>"#,
        escape(&opts.font),
        if opts.bold { "bold" } else { "normal" },
        if opts.italic { "italic" } else { "normal" },
    );
    let mut objects = parse_with_depth(svg.as_bytes(), "text", opts.depth)?;
    Ok(objects.remove(0).mesh)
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

    #[test]
    fn text_becomes_a_solid_of_the_asked_depth() {
        let families = font_families();
        let Some(font) = families
            .iter()
            .find(|f| {
                f.contains("DejaVu Sans")
                    || f.contains("Liberation Sans")
                    || f.contains("Arial")
                    || f.contains("Segoe UI")
            })
            .or_else(|| families.first())
            .cloned()
        else {
            return; // A machine without fonts (some CI images) can't lay out text.
        };
        let mesh = text_mesh(&TextOptions {
            text: "Brixell".into(),
            font,
            size: 10.0,
            depth: 2.0,
            bold: false,
            italic: false,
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
        };
        assert!(text_mesh(&opts).is_err());
    }
}
