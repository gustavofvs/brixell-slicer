use crate::provider::CatalogDetail;
use brixell_core::settings::{self, SettingValue};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::LazyLock;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Confidence {
    Medium,
    High,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SuggestedSetting {
    pub setting_id: String,
    pub value: SettingValue,
    pub confidence: Confidence,
    pub source_snippet: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedRecommendations {
    pub settings: Vec<SuggestedSetting>,
    pub suggested_material: Option<String>,
    pub support_free_hint: bool,
}

static RE_LAYER_HEIGHT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)(?:layer\s*height|resolution|altura\s*de\s*camada|camada)\s*[:=\-]?\s*(0\.\d{1,3})\s*mm\b|\b(0\.\d{1,2})\s*mm\s*(?:layer|camada)",
    )
    .expect("valid layer height regex")
});

static RE_WALL_LOOPS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(\d{1,2})\s*(?:walls?|wall\s*loops?|perimeters?|perímetros?|paredes?)\b")
        .expect("valid wall loops regex")
});

static RE_INFILL_PCT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)(?:infill|preenchimento)\s*[:=\-]?\s*(\d{1,3})\s*%|\b(\d{1,3})\s*%\s*(?:infill|preenchimento|gyroid|grid|cubic|honeycomb)",
    )
    .expect("valid infill regex")
});

static RE_BRIM_WIDTH: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\bbrim\s*[:=\-]?\s*(\d+(?:\.\d+)?)\s*mm\b").expect("valid brim width regex")
});

static RE_MATERIAL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(PETG|TPU|ASA|ABS|PLA\+|PLA)\b").expect("valid material regex")
});

pub fn parse_recommendations(detail: &CatalogDetail) -> ParsedRecommendations {
    let mut best: HashMap<String, SuggestedSetting> = HashMap::new();
    let mut material: Option<String> = None;
    let mut support_free_hint = false;

    // 1. Structured Thingiverse `details_parts` (highest confidence).
    for part in &detail.details_parts {
        let label = part.name.to_ascii_lowercase();
        let data = part.data.trim();
        if data.is_empty() {
            continue;
        }
        if label.contains("resolution") || label.contains("layer") {
            if let Some(v) = extract_layer_height(data).or_else(|| extract_bare_mm(data)) {
                insert_valid(
                    &mut best,
                    "layer_height",
                    SettingValue::Number(v),
                    Confidence::High,
                    data,
                );
            }
        } else if label.contains("infill") {
            if let Some(v) = extract_infill(data).or_else(|| extract_bare_percent(data)) {
                insert_valid(
                    &mut best,
                    "sparse_infill_density",
                    SettingValue::Number(v),
                    Confidence::High,
                    data,
                );
            }
            if let Some(pat) = extract_infill_pattern(data) {
                insert_valid(
                    &mut best,
                    "sparse_infill_pattern",
                    SettingValue::Text(pat.to_owned()),
                    Confidence::High,
                    data,
                );
            }
        } else if label.contains("support") {
            if let Some((enabled, snippet)) = extract_support_flag(data) {
                if !enabled {
                    support_free_hint = true;
                }
                insert_valid(
                    &mut best,
                    "enable_support",
                    SettingValue::Bool(enabled),
                    Confidence::High,
                    &snippet,
                );
                if enabled {
                    apply_support_details(&mut best, data, Confidence::High);
                }
            }
        } else if label.contains("raft") || label.contains("brim") {
            apply_brim_hints(&mut best, data, Confidence::High);
        } else if (label.contains("filament") || label.contains("material")) && material.is_none() {
            material = extract_material(data);
        }
    }

    // 2. Instructions and description.
    for (text, conf) in [
        (detail.instructions.as_str(), Confidence::High),
        (detail.description.as_str(), Confidence::Medium),
    ] {
        if text.trim().is_empty() {
            continue;
        }
        if let Some(v) = extract_layer_height(text) {
            insert_valid(
                &mut best,
                "layer_height",
                SettingValue::Number(v),
                conf,
                text,
            );
        }
        if let Some(walls) = extract_wall_loops(text) {
            insert_valid(
                &mut best,
                "wall_loops",
                SettingValue::Number(walls),
                conf,
                text,
            );
        }
        if let Some(infill) = extract_infill(text) {
            insert_valid(
                &mut best,
                "sparse_infill_density",
                SettingValue::Number(infill),
                conf,
                text,
            );
        }
        if let Some(pat) = extract_infill_pattern(text) {
            insert_valid(
                &mut best,
                "sparse_infill_pattern",
                SettingValue::Text(pat.to_owned()),
                conf,
                text,
            );
        }
        if let Some((enabled, snippet)) = extract_support_flag(text) {
            if !enabled {
                support_free_hint = true;
            }
            insert_valid(
                &mut best,
                "enable_support",
                SettingValue::Bool(enabled),
                conf,
                &snippet,
            );
            if enabled {
                apply_support_details(&mut best, text, conf);
            }
        }
        apply_brim_hints(&mut best, text, conf);
        if text.to_ascii_lowercase().contains("vase mode")
            || text.to_ascii_lowercase().contains("spiralize")
            || text.to_ascii_lowercase().contains("modo vaso")
        {
            insert_valid(
                &mut best,
                "spiral_mode",
                SettingValue::Bool(true),
                conf,
                "vase mode",
            );
        }
        if material.is_none() {
            material = extract_material(text);
        }
    }

    // 3. Tags (`support_free`, `no_supports`, `vase_mode`).
    for tag in &detail.tags {
        let lower = tag.to_ascii_lowercase();
        if lower == "support_free"
            || lower == "support-free"
            || lower == "no_supports"
            || lower == "nosupports"
        {
            support_free_hint = true;
            insert_valid(
                &mut best,
                "enable_support",
                SettingValue::Bool(false),
                Confidence::Medium,
                tag,
            );
        } else if lower == "vase_mode" || lower == "vasemode" {
            insert_valid(
                &mut best,
                "spiral_mode",
                SettingValue::Bool(true),
                Confidence::Medium,
                tag,
            );
        } else if material.is_none() {
            material = extract_material(tag);
        }
    }

    let mut settings: Vec<SuggestedSetting> = best.into_values().collect();
    settings.sort_by(|a, b| a.setting_id.cmp(&b.setting_id));

    ParsedRecommendations {
        settings,
        suggested_material: material,
        support_free_hint,
    }
}

pub fn has_no_supports_hint(
    summary_title: &str,
    tags: &[String],
    detail: Option<&CatalogDetail>,
) -> bool {
    if let Some(d) = detail {
        let parsed = parse_recommendations(d);
        if parsed.support_free_hint {
            return true;
        }
    }
    let title_lower = summary_title.to_ascii_lowercase();
    if title_lower.contains("no support") || title_lower.contains("support free") {
        return true;
    }
    tags.iter().any(|t| {
        let l = t.to_ascii_lowercase();
        l.contains("no_support") || l.contains("support_free") || l.contains("support-free")
    })
}

fn insert_valid(
    map: &mut HashMap<String, SuggestedSetting>,
    id: &str,
    value: SettingValue,
    confidence: Confidence,
    raw_snippet: &str,
) {
    let Some(def) = settings::find(id) else {
        return;
    };
    if def.validate(&value).is_err() {
        return;
    }
    let replace = match map.get(id) {
        Some(existing) => confidence > existing.confidence,
        None => true,
    };
    if replace {
        map.insert(
            id.to_owned(),
            SuggestedSetting {
                setting_id: id.to_owned(),
                value,
                confidence,
                source_snippet: truncate_snippet(raw_snippet),
            },
        );
    }
}

fn truncate_snippet(s: &str) -> String {
    let clean = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if clean.chars().count() <= 80 {
        clean
    } else {
        let short: String = clean.chars().take(77).collect();
        format!("{short}...")
    }
}

fn extract_layer_height(text: &str) -> Option<f64> {
    let caps = RE_LAYER_HEIGHT.captures(text)?;
    let raw = caps.get(1).or_else(|| caps.get(2))?.as_str();
    raw.parse::<f64>().ok()
}

fn extract_bare_mm(text: &str) -> Option<f64> {
    static RE_BARE_MM: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)\b(0\.\d{1,3})\s*(?:mm)?\b").expect("valid bare mm"));
    RE_BARE_MM
        .captures(text)?
        .get(1)?
        .as_str()
        .parse::<f64>()
        .ok()
}

fn extract_bare_percent(text: &str) -> Option<f64> {
    static RE_BARE_PCT: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"\b(\d{1,3})\s*%").expect("valid bare pct"));
    RE_BARE_PCT
        .captures(text)?
        .get(1)?
        .as_str()
        .parse::<f64>()
        .ok()
}

fn extract_wall_loops(text: &str) -> Option<f64> {
    let caps = RE_WALL_LOOPS.captures(text)?;
    caps.get(1)?.as_str().parse::<f64>().ok()
}

fn extract_infill(text: &str) -> Option<f64> {
    let caps = RE_INFILL_PCT.captures(text)?;
    let raw = caps.get(1).or_else(|| caps.get(2))?.as_str();
    raw.parse::<f64>().ok()
}

fn extract_infill_pattern(text: &str) -> Option<&'static str> {
    let lower = text.to_ascii_lowercase();
    for (needle, id) in [
        ("adaptive cubic", "adaptivecubic"),
        ("adaptivecubic", "adaptivecubic"),
        ("3dhoneycomb", "3dhoneycomb"),
        ("crosshatch", "crosshatch"),
        ("honeycomb", "honeycomb"),
        ("lightning", "lightning"),
        ("triangles", "triangles"),
        ("gyroid", "gyroid"),
        ("cubic", "cubic"),
        ("grid", "grid"),
        ("line", "line"),
    ] {
        if lower.contains(needle) {
            return Some(id);
        }
    }
    None
}

fn extract_support_flag(text: &str) -> Option<(bool, String)> {
    let lower = text.to_ascii_lowercase();
    for neg in [
        "no supports",
        "no support",
        "without supports",
        "support free",
        "support-free",
        "supports: no",
        "supports: none",
        "supports: off",
        "sem suporte",
        "não precisa de suporte",
    ] {
        if lower.contains(neg) {
            return Some((false, neg.to_owned()));
        }
    }
    if lower.trim() == "no" || lower.trim() == "none" || lower.trim() == "não" {
        return Some((false, text.trim().to_owned()));
    }
    for pos in [
        "supports: yes",
        "supports: on",
        "tree supports",
        "tree support",
        "needs supports",
        "with supports",
        "com suporte",
        "suporte em árvore",
    ] {
        if lower.contains(pos) {
            return Some((true, pos.to_owned()));
        }
    }
    if lower.trim() == "yes" || lower.trim() == "sim" {
        return Some((true, text.trim().to_owned()));
    }
    None
}

fn apply_support_details(
    map: &mut HashMap<String, SuggestedSetting>,
    text: &str,
    conf: Confidence,
) {
    let lower = text.to_ascii_lowercase();
    if lower.contains("tree") || lower.contains("árvore") {
        insert_valid(
            map,
            "support_type",
            SettingValue::Text("tree(auto)".to_owned()),
            conf,
            "tree support",
        );
    } else if lower.contains("normal") {
        insert_valid(
            map,
            "support_type",
            SettingValue::Text("normal(auto)".to_owned()),
            conf,
            "normal support",
        );
    }
    if lower.contains("touching buildplate")
        || lower.contains("build plate only")
        || lower.contains("buildplate only")
        || lower.contains("saindo da mesa")
    {
        insert_valid(
            map,
            "support_on_build_plate_only",
            SettingValue::Bool(true),
            conf,
            "touching buildplate",
        );
    }
}

fn apply_brim_hints(map: &mut HashMap<String, SuggestedSetting>, text: &str, conf: Confidence) {
    let lower = text.to_ascii_lowercase();
    if lower.contains("no brim") || lower.contains("brim: no") || lower.contains("sem aba") {
        insert_valid(
            map,
            "brim_type",
            SettingValue::Text("no_brim".to_owned()),
            conf,
            "no brim",
        );
        return;
    }
    if let Some(caps) = RE_BRIM_WIDTH.captures(text)
        && let Ok(w) = caps[1].parse::<f64>()
    {
        insert_valid(
            map,
            "brim_type",
            SettingValue::Text("outer_only".to_owned()),
            conf,
            &caps[0],
        );
        insert_valid(map, "brim_width", SettingValue::Number(w), conf, &caps[0]);
        return;
    }
    if lower.contains("brim: yes") || lower.contains("use a brim") || lower.contains("with brim") {
        insert_valid(
            map,
            "brim_type",
            SettingValue::Text("outer_only".to_owned()),
            conf,
            "brim",
        );
    }
}

fn extract_material(text: &str) -> Option<String> {
    RE_MATERIAL
        .captures(text)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_ascii_uppercase())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::provider::{CatalogSummary, DetailPart, LicenseInfo};

    fn blank_detail() -> CatalogDetail {
        CatalogDetail {
            summary: CatalogSummary {
                provider: "thingiverse".into(),
                id: 1,
                title: "Test".into(),
                creator: "user".into(),
                thumbnail_url: String::new(),
                like_count: 0,
                make_count: 0,
                file_count: 1,
                license: LicenseInfo::from_raw("cc-by"),
                tags: Vec::new(),
                is_cached_offline: false,
                is_favorite: false,
            },
            description: String::new(),
            instructions: String::new(),
            tags: Vec::new(),
            details_parts: Vec::new(),
            preview_image: String::new(),
            public_url: String::new(),
            files: Vec::new(),
            gallery_images: Vec::new(),
            download_count: 0,
            view_count: 0,
            collect_count: 0,
            added_at: String::new(),
            creator_avatar: None,
        }
    }

    fn find_val<'a>(rec: &'a ParsedRecommendations, id: &str) -> Option<&'a SettingValue> {
        rec.settings
            .iter()
            .find(|s| s.setting_id == id)
            .map(|s| &s.value)
    }

    #[test]
    fn parses_structured_print_settings_parts() {
        let mut d = blank_detail();
        d.details_parts = vec![
            DetailPart {
                kind: "settings".into(),
                name: "Resolution".into(),
                data: "0.16 mm".into(),
            },
            DetailPart {
                kind: "settings".into(),
                name: "Infill".into(),
                data: "20% gyroid".into(),
            },
            DetailPart {
                kind: "settings".into(),
                name: "Supports".into(),
                data: "No".into(),
            },
            DetailPart {
                kind: "settings".into(),
                name: "Filament".into(),
                data: "PETG".into(),
            },
        ];
        let rec = parse_recommendations(&d);
        assert_eq!(
            find_val(&rec, "layer_height"),
            Some(&SettingValue::Number(0.16))
        );
        assert_eq!(
            find_val(&rec, "sparse_infill_density"),
            Some(&SettingValue::Number(20.0))
        );
        assert_eq!(
            find_val(&rec, "sparse_infill_pattern"),
            Some(&SettingValue::Text("gyroid".into()))
        );
        assert_eq!(
            find_val(&rec, "enable_support"),
            Some(&SettingValue::Bool(false))
        );
        assert!(rec.support_free_hint);
        assert_eq!(rec.suggested_material.as_deref(), Some("PETG"));
    }

    #[test]
    fn parses_english_instructions_with_tree_supports_and_brim() {
        let mut d = blank_detail();
        d.instructions = "Print at 0.2mm layer height with 4 walls and 15% infill. Use tree supports touching buildplate and brim 6mm in PLA.".into();
        let rec = parse_recommendations(&d);
        assert_eq!(
            find_val(&rec, "layer_height"),
            Some(&SettingValue::Number(0.2))
        );
        assert_eq!(
            find_val(&rec, "wall_loops"),
            Some(&SettingValue::Number(4.0))
        );
        assert_eq!(
            find_val(&rec, "sparse_infill_density"),
            Some(&SettingValue::Number(15.0))
        );
        assert_eq!(
            find_val(&rec, "enable_support"),
            Some(&SettingValue::Bool(true))
        );
        assert_eq!(
            find_val(&rec, "support_type"),
            Some(&SettingValue::Text("tree(auto)".into()))
        );
        assert_eq!(
            find_val(&rec, "support_on_build_plate_only"),
            Some(&SettingValue::Bool(true))
        );
        assert_eq!(
            find_val(&rec, "brim_type"),
            Some(&SettingValue::Text("outer_only".into()))
        );
        assert_eq!(
            find_val(&rec, "brim_width"),
            Some(&SettingValue::Number(6.0))
        );
        assert_eq!(rec.suggested_material.as_deref(), Some("PLA"));
    }

    #[test]
    fn parses_portuguese_description_and_vase_mode() {
        let mut d = blank_detail();
        d.description =
            "Imprimir em modo vaso com altura de camada 0.24mm, 2 paredes e sem suporte. Sem aba."
                .into();
        let rec = parse_recommendations(&d);
        assert_eq!(
            find_val(&rec, "layer_height"),
            Some(&SettingValue::Number(0.24))
        );
        assert_eq!(
            find_val(&rec, "wall_loops"),
            Some(&SettingValue::Number(2.0))
        );
        assert_eq!(
            find_val(&rec, "enable_support"),
            Some(&SettingValue::Bool(false))
        );
        assert_eq!(
            find_val(&rec, "spiral_mode"),
            Some(&SettingValue::Bool(true))
        );
        assert_eq!(
            find_val(&rec, "brim_type"),
            Some(&SettingValue::Text("no_brim".into()))
        );
    }

    #[test]
    fn rejects_out_of_range_values_via_setting_def_validate() {
        let mut d = blank_detail();
        // 0.99mm layer height, 99 walls, 250% infill, 50mm brim are all out of bounds!
        d.description = "layer height 0.99mm, 99 walls, 250% infill, brim 50mm".into();
        let rec = parse_recommendations(&d);
        assert!(find_val(&rec, "layer_height").is_none());
        assert!(find_val(&rec, "wall_loops").is_none());
        assert!(find_val(&rec, "sparse_infill_density").is_none());
        assert!(find_val(&rec, "brim_width").is_none());
    }

    #[test]
    fn detects_tags_and_high_confidence_overrides_medium() {
        let mut d = blank_detail();
        d.instructions = "Layer height 0.12mm".into();
        d.description = "Layer height 0.28mm".into();
        d.tags = vec!["support_free".into(), "TPU".into()];
        let rec = parse_recommendations(&d);
        assert_eq!(
            find_val(&rec, "layer_height"),
            Some(&SettingValue::Number(0.12))
        );
        assert!(rec.support_free_hint);
        assert_eq!(rec.suggested_material.as_deref(), Some("TPU"));
    }
}
