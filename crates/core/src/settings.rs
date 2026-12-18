//! The print settings the Brixell interface shows, with their limits.
//!
//! Each setting uses the same id as OrcaSlicer, so an override goes straight
//! into the process profile handed to the slicer. The text that explains each
//! setting (what it does, when to change it, what it costs) lives with the
//! interface strings, keyed by the same id.

use crate::profiles::Profile;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Group {
    Quality,
    Strength,
    Speed,
    Support,
    Adhesion,
    MultiColor,
    Special,
}

/// Simple settings are always visible; advanced ones only in advanced mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Level {
    Simple,
    Advanced,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Kind {
    #[serde(rename_all = "camelCase")]
    Number {
        min: f64,
        max: f64,
        step: f64,
        unit: &'static str,
        /// Stored by Orca as "15%".
        percent: bool,
    },
    Integer {
        min: i64,
        max: i64,
    },
    Toggle,
    Choice {
        options: &'static [&'static str],
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingDef {
    pub id: &'static str,
    pub group: Group,
    pub level: Level,
    pub kind: Kind,
}

const fn num(
    id: &'static str,
    group: Group,
    level: Level,
    min: f64,
    max: f64,
    step: f64,
    unit: &'static str,
) -> SettingDef {
    SettingDef {
        id,
        group,
        level,
        kind: Kind::Number {
            min,
            max,
            step,
            unit,
            percent: false,
        },
    }
}

const fn int(id: &'static str, group: Group, level: Level, min: i64, max: i64) -> SettingDef {
    SettingDef {
        id,
        group,
        level,
        kind: Kind::Integer { min, max },
    }
}

const fn toggle(id: &'static str, group: Group, level: Level) -> SettingDef {
    SettingDef {
        id,
        group,
        level,
        kind: Kind::Toggle,
    }
}

const fn choice(
    id: &'static str,
    group: Group,
    level: Level,
    options: &'static [&'static str],
) -> SettingDef {
    SettingDef {
        id,
        group,
        level,
        kind: Kind::Choice { options },
    }
}

use Group::*;
use Level::*;

/// Every setting the interface offers, in display order.
pub static SETTINGS: &[SettingDef] = &[
    // Quality
    num("layer_height", Quality, Simple, 0.04, 0.32, 0.01, "mm"),
    num(
        "initial_layer_print_height",
        Quality,
        Advanced,
        0.1,
        0.32,
        0.01,
        "mm",
    ),
    choice(
        "seam_position",
        Quality,
        Advanced,
        &["aligned", "nearest", "back", "random"],
    ),
    choice(
        "ironing_type",
        Quality,
        Advanced,
        &["no ironing", "top", "topmost", "solid"],
    ),
    // Strength
    int("wall_loops", Strength, Simple, 1, 10),
    SettingDef {
        id: "sparse_infill_density",
        group: Strength,
        level: Simple,
        kind: Kind::Number {
            min: 0.0,
            max: 100.0,
            step: 1.0,
            unit: "%",
            percent: true,
        },
    },
    choice(
        "sparse_infill_pattern",
        Strength,
        Advanced,
        &[
            "grid",
            "gyroid",
            "cubic",
            "adaptivecubic",
            "lightning",
            "honeycomb",
            "3dhoneycomb",
            "triangles",
            "line",
            "crosshatch",
        ],
    ),
    int("top_shell_layers", Strength, Advanced, 0, 20),
    int("bottom_shell_layers", Strength, Advanced, 0, 20),
    // Speed
    num(
        "outer_wall_speed",
        Speed,
        Advanced,
        10.0,
        600.0,
        5.0,
        "mm/s",
    ),
    num(
        "inner_wall_speed",
        Speed,
        Advanced,
        10.0,
        600.0,
        5.0,
        "mm/s",
    ),
    num(
        "sparse_infill_speed",
        Speed,
        Advanced,
        10.0,
        600.0,
        5.0,
        "mm/s",
    ),
    num(
        "initial_layer_speed",
        Speed,
        Advanced,
        10.0,
        200.0,
        5.0,
        "mm/s",
    ),
    num("travel_speed", Speed, Advanced, 50.0, 600.0, 10.0, "mm/s"),
    // Support
    toggle("enable_support", Support, Simple),
    choice(
        "support_type",
        Support,
        Simple,
        &["tree(auto)", "normal(auto)"],
    ),
    num(
        "support_threshold_angle",
        Support,
        Advanced,
        0.0,
        90.0,
        1.0,
        "°",
    ),
    toggle("support_on_build_plate_only", Support, Advanced),
    // Adhesion
    choice(
        "brim_type",
        Adhesion,
        Simple,
        &["auto_brim", "no_brim", "outer_only", "brim_ears"],
    ),
    num("brim_width", Adhesion, Advanced, 0.0, 20.0, 0.5, "mm"),
    int("skirt_loops", Adhesion, Advanced, 0, 10),
    // Multi-color (ACE)
    toggle("enable_prime_tower", MultiColor, Advanced),
    num(
        "prime_tower_width",
        MultiColor,
        Advanced,
        10.0,
        100.0,
        1.0,
        "mm",
    ),
    toggle("flush_into_infill", MultiColor, Advanced),
    // Special modes
    toggle("spiral_mode", Special, Advanced),
    choice(
        "fuzzy_skin",
        Special,
        Advanced,
        &["none", "external", "all"],
    ),
];

pub fn find(id: &str) -> Option<&'static SettingDef> {
    SETTINGS.iter().find(|d| d.id == id)
}

/// A value chosen by the user. Numbers, on/off and choices.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum SettingValue {
    Bool(bool),
    Number(f64),
    Text(String),
}

#[derive(Debug, Clone, PartialEq, thiserror::Error, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SettingError {
    #[error("unknown setting {id}")]
    Unknown { id: String },
    #[error("{id} expects a different kind of value")]
    WrongType { id: String },
    #[error("{id} must be between {min} and {max}")]
    OutOfRange { id: String, min: f64, max: f64 },
    #[error("{id} does not accept {value}")]
    NotAnOption { id: String, value: String },
}

/// User changes on top of a process profile, by setting id.
pub type Overrides = BTreeMap<String, SettingValue>;

impl SettingDef {
    pub fn validate(&self, value: &SettingValue) -> Result<(), SettingError> {
        let id = self.id.to_owned();
        match (&self.kind, value) {
            (Kind::Number { min, max, .. }, SettingValue::Number(v)) => {
                if v.is_finite() && *v >= *min && *v <= *max {
                    Ok(())
                } else {
                    Err(SettingError::OutOfRange {
                        id,
                        min: *min,
                        max: *max,
                    })
                }
            }
            (Kind::Integer { min, max }, SettingValue::Number(v)) => {
                if v.fract() == 0.0 && *v >= *min as f64 && *v <= *max as f64 {
                    Ok(())
                } else {
                    Err(SettingError::OutOfRange {
                        id,
                        min: *min as f64,
                        max: *max as f64,
                    })
                }
            }
            (Kind::Toggle, SettingValue::Bool(_)) => Ok(()),
            (Kind::Choice { options }, SettingValue::Text(v)) => {
                if options.contains(&v.as_str()) {
                    Ok(())
                } else {
                    Err(SettingError::NotAnOption {
                        id,
                        value: v.clone(),
                    })
                }
            }
            _ => Err(SettingError::WrongType { id }),
        }
    }

    /// The value as Orca stores it in a profile.
    fn orca_value(&self, value: &SettingValue) -> Value {
        Value::String(match (&self.kind, value) {
            (Kind::Number { percent: true, .. }, SettingValue::Number(v)) => {
                format!("{}%", trim(*v))
            }
            (_, SettingValue::Number(v)) => trim(*v),
            (_, SettingValue::Bool(b)) => if *b { "1" } else { "0" }.to_owned(),
            (_, SettingValue::Text(s)) => s.clone(),
        })
    }

    /// Reads this setting from a profile.
    pub fn read(&self, profile: &Profile) -> Option<SettingValue> {
        match self.kind {
            Kind::Number { .. } | Kind::Integer { .. } => {
                profile.get_f64(self.id).map(SettingValue::Number)
            }
            Kind::Toggle => profile
                .get_str(self.id)
                .map(|s| SettingValue::Bool(s == "1" || s == "true")),
            Kind::Choice { .. } => profile
                .get_str(self.id)
                .map(|s| SettingValue::Text(s.to_owned())),
        }
    }
}

fn trim(v: f64) -> String {
    let s = format!("{v:.4}");
    s.trim_end_matches('0').trim_end_matches('.').to_owned()
}

/// Checks every override and writes them over the process profile's values.
pub fn apply(process: &Profile, overrides: &Overrides) -> Result<Map<String, Value>, SettingError> {
    let mut values = process.values.clone();
    for (id, value) in overrides {
        let def = find(id).ok_or_else(|| SettingError::Unknown { id: id.clone() })?;
        def.validate(value)?;
        values.insert(id.clone(), def.orca_value(value));
    }
    Ok(values)
}

/// The simple-mode "strength" slider, from light decoration to functional parts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Strength {
    Light,
    Standard,
    Strong,
    Maximum,
}

impl Strength {
    pub const ALL: [Self; 4] = [Self::Light, Self::Standard, Self::Strong, Self::Maximum];

    /// Walls, infill and top/bottom layers for this level.
    pub fn overrides(self) -> Overrides {
        let (walls, infill, pattern, shells) = match self {
            Self::Light => (2.0, 10.0, "lightning", 4.0),
            Self::Standard => (2.0, 15.0, "grid", 5.0),
            Self::Strong => (4.0, 30.0, "gyroid", 6.0),
            Self::Maximum => (6.0, 60.0, "gyroid", 8.0),
        };
        BTreeMap::from([
            ("wall_loops".into(), SettingValue::Number(walls)),
            ("sparse_infill_density".into(), SettingValue::Number(infill)),
            (
                "sparse_infill_pattern".into(),
                SettingValue::Text(pattern.into()),
            ),
            ("top_shell_layers".into(), SettingValue::Number(shells)),
            (
                "bottom_shell_layers".into(),
                SettingValue::Number(shells - 1.0),
            ),
        ])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profiles::ProfileKind;
    use crate::profiles::tests::bundled;

    fn process() -> Profile {
        bundled()
            .get(
                ProfileKind::Process,
                "0.20mm Standard @Anycubic Kobra 4 0.4 nozzle",
            )
            .unwrap()
            .clone()
    }

    #[test]
    fn ids_are_unique() {
        let mut ids: Vec<_> = SETTINGS.iter().map(|d| d.id).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), SETTINGS.len());
    }

    #[test]
    fn every_setting_exists_in_the_kobra_profile_and_is_valid() {
        let p = process();
        for def in SETTINGS {
            let value = def
                .read(&p)
                .unwrap_or_else(|| panic!("{} missing from profile", def.id));
            def.validate(&value)
                .unwrap_or_else(|e| panic!("profile value of {}: {e}", def.id));
        }
    }

    #[test]
    fn applies_overrides_in_orca_format() {
        let overrides = Overrides::from([
            ("sparse_infill_density".into(), SettingValue::Number(25.0)),
            ("enable_support".into(), SettingValue::Bool(true)),
            ("layer_height".into(), SettingValue::Number(0.12)),
            (
                "support_type".into(),
                SettingValue::Text("normal(auto)".into()),
            ),
        ]);
        let v = apply(&process(), &overrides).unwrap();
        assert_eq!(v["sparse_infill_density"], "25%");
        assert_eq!(v["enable_support"], "1");
        assert_eq!(v["layer_height"], "0.12");
        assert_eq!(v["support_type"], "normal(auto)");
    }

    #[test]
    fn rejects_bad_overrides() {
        let p = process();
        let bad = |id: &str, v: SettingValue| {
            apply(&p, &Overrides::from([(id.to_owned(), v)])).unwrap_err()
        };
        assert!(matches!(
            bad("nope", SettingValue::Bool(true)),
            SettingError::Unknown { .. }
        ));
        assert!(matches!(
            bad("wall_loops", SettingValue::Number(2.5)),
            SettingError::OutOfRange { .. }
        ));
        assert!(matches!(
            bad("layer_height", SettingValue::Number(1.0)),
            SettingError::OutOfRange { .. }
        ));
        assert!(matches!(
            bad("brim_type", SettingValue::Text("x".into())),
            SettingError::NotAnOption { .. }
        ));
        assert!(matches!(
            bad("enable_support", SettingValue::Number(1.0)),
            SettingError::WrongType { .. }
        ));
    }

    #[test]
    fn strength_levels_are_valid_and_increase() {
        let mut last = 0.0;
        for s in [
            Strength::Light,
            Strength::Standard,
            Strength::Strong,
            Strength::Maximum,
        ] {
            let o = s.overrides();
            apply(&process(), &o).unwrap();
            let SettingValue::Number(infill) = o["sparse_infill_density"] else {
                panic!()
            };
            assert!(infill > last);
            last = infill;
        }
    }

    #[test]
    fn every_setting_has_interface_text() {
        let text = include_str!("../../../apps/desktop/src/i18n/settings.pt-BR.ts");
        for def in SETTINGS {
            assert!(
                text.contains(&format!("{}: {{", quote_if_needed(def.id))),
                "no text for {}",
                def.id
            );
        }
    }

    fn quote_if_needed(id: &str) -> String {
        if id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            id.to_owned()
        } else {
            format!("\"{id}\"")
        }
    }
}
