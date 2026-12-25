//! Profiles the user saves: a copy of a bundled printer, filament or process
//! with their own values, kept as a flattened Orca JSON file in the app's
//! config folder so both engines read it like any other profile.
//!
//! The editor only shows the values listed in [`FIELDS`]. Every other key is
//! copied from the profile it started from, untouched.

use crate::profiles::{MachineInfo, Profile, ProfileKind};
use serde::Serialize;
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

/// Key that records which bundled profile a user profile was copied from.
/// Printers use it to keep the filaments and processes of the original.
pub const BASE_KEY: &str = "brixell_base";

/// Key that records which shared setup (`crate::community`) a user profile
/// came from, so installing it again updates it instead of making a copy.
pub const COMMUNITY_KEY: &str = "brixell_community";

/// How a field is edited and checked.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum FieldKind {
    Number {
        min: f64,
        max: f64,
        step: f64,
        unit: &'static str,
    },
    Integer {
        min: i64,
        max: i64,
    },
    Text {
        multiline: bool,
    },
    Choice {
        options: &'static [&'static str],
    },
}

/// One value the profile editor shows. `id` is the Orca key, except the bed
/// width and depth, which together make `printable_area`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileField {
    pub id: &'static str,
    pub profile: ProfileKind,
    pub group: &'static str,
    pub kind: FieldKind,
}

const fn num(min: f64, max: f64, step: f64, unit: &'static str) -> FieldKind {
    FieldKind::Number {
        min,
        max,
        step,
        unit,
    }
}

const fn field(
    id: &'static str,
    profile: ProfileKind,
    group: &'static str,
    kind: FieldKind,
) -> ProfileField {
    ProfileField {
        id,
        profile,
        group,
        kind,
    }
}

const BED_WIDTH: &str = "bed_width";
const BED_DEPTH: &str = "bed_depth";
const PRESSURE_ADVANCE: &str = "pressure_advance";

pub const MATERIALS: &[&str] = &[
    "PLA", "PLA-CF", "PETG", "PETG-CF", "ABS", "ASA", "TPU", "PA", "PA-CF", "PC", "PVA", "HIPS",
];

use ProfileKind::{Filament as F, Machine as M};

pub const FIELDS: &[ProfileField] = &[
    // Printer: size, nozzle, retraction and its G-code.
    field(BED_WIDTH, M, "bed", num(50.0, 1000.0, 1.0, "mm")),
    field(BED_DEPTH, M, "bed", num(50.0, 1000.0, 1.0, "mm")),
    field("printable_height", M, "bed", num(50.0, 1000.0, 1.0, "mm")),
    field("nozzle_diameter", M, "extruder", num(0.1, 1.2, 0.05, "mm")),
    field(
        "retraction_length",
        M,
        "extruder",
        num(0.0, 10.0, 0.1, "mm"),
    ),
    field(
        "retraction_speed",
        M,
        "extruder",
        num(1.0, 150.0, 1.0, "mm/s"),
    ),
    field("z_hop", M, "extruder", num(0.0, 3.0, 0.05, "mm")),
    field(
        "machine_start_gcode",
        M,
        "gcode",
        FieldKind::Text { multiline: true },
    ),
    field(
        "machine_end_gcode",
        M,
        "gcode",
        FieldKind::Text { multiline: true },
    ),
    field(
        "before_layer_change_gcode",
        M,
        "gcode",
        FieldKind::Text { multiline: true },
    ),
    field(
        "change_filament_gcode",
        M,
        "gcode",
        FieldKind::Text { multiline: true },
    ),
    // One command per line, run on the G-code file after each slice (Orca's post-processing scripts).
    field(
        "post_process",
        M,
        "gcode",
        FieldKind::Text { multiline: true },
    ),
    // Filament: what it is, temperatures, flow and cooling.
    field(
        "filament_type",
        F,
        "material",
        FieldKind::Choice { options: MATERIALS },
    ),
    field(
        "filament_vendor",
        F,
        "material",
        FieldKind::Text { multiline: false },
    ),
    field(
        "filament_density",
        F,
        "material",
        num(0.5, 3.0, 0.01, "g/cm³"),
    ),
    field("filament_cost", F, "material", num(0.0, 5000.0, 1.0, "/kg")),
    field(
        "nozzle_temperature_initial_layer",
        F,
        "temperature",
        num(150.0, 350.0, 1.0, "°C"),
    ),
    field(
        "nozzle_temperature",
        F,
        "temperature",
        num(150.0, 350.0, 1.0, "°C"),
    ),
    field(
        "hot_plate_temp_initial_layer",
        F,
        "temperature",
        num(0.0, 120.0, 1.0, "°C"),
    ),
    field(
        "hot_plate_temp",
        F,
        "temperature",
        num(0.0, 120.0, 1.0, "°C"),
    ),
    field("filament_flow_ratio", F, "flow", num(0.5, 1.5, 0.01, "")),
    field(
        "filament_max_volumetric_speed",
        F,
        "flow",
        num(0.5, 60.0, 0.5, "mm³/s"),
    ),
    field(PRESSURE_ADVANCE, F, "flow", num(0.0, 2.0, 0.001, "")),
    field(
        "filament_retraction_length",
        F,
        "flow",
        num(0.0, 10.0, 0.05, "mm"),
    ),
    field("fan_min_speed", F, "cooling", num(0.0, 100.0, 1.0, "%")),
    field("fan_max_speed", F, "cooling", num(0.0, 100.0, 1.0, "%")),
    field(
        "close_fan_the_first_x_layers",
        F,
        "cooling",
        FieldKind::Integer { min: 0, max: 10 },
    ),
];

pub fn fields_for(kind: ProfileKind) -> impl Iterator<Item = &'static ProfileField> {
    FIELDS.iter().filter(move |f| f.profile == kind)
}

/// The editor's values for a profile, by field id. Missing keys are left out.
pub fn read_fields(p: &Profile) -> Map<String, Value> {
    let bed = (p.kind == ProfileKind::Machine)
        .then(|| MachineInfo::from_profile(p).ok())
        .flatten();
    fields_for(p.kind)
        .filter_map(|f| {
            let v = match (f.id, f.kind) {
                // Switched off, whatever number the vendor left there.
                (PRESSURE_ADVANCE, _) if p.get_str("enable_pressure_advance") != Some("1") => {
                    number(0.0)
                }
                (BED_WIDTH, _) => number(bed.as_ref()?.bed_size[0]),
                (BED_DEPTH, _) => number(bed.as_ref()?.bed_size[1]),
                (_, FieldKind::Number { .. } | FieldKind::Integer { .. }) => {
                    // Show what the slicer will use: the nozzle copy wins when the
                    // vendor left the plain key different (215 there, 220 in `_HS`).
                    let used = nozzle_variants(&p.values, f.id)
                        .iter()
                        .find_map(|k| p.get_f64(k));
                    number(used.or_else(|| p.get_f64(f.id))?)
                }
                // A list in Orca (one script each); empty when the profile has none.
                ("post_process", _) => Value::String(match p.values.get(f.id) {
                    Some(Value::Array(a)) => a
                        .iter()
                        .filter_map(Value::as_str)
                        .collect::<Vec<_>>()
                        .join("\n"),
                    Some(Value::String(s)) => s.clone(),
                    _ => String::new(),
                }),
                (_, FieldKind::Text { .. } | FieldKind::Choice { .. }) => {
                    Value::String(p.get_str(f.id)?.to_owned())
                }
            };
            Some((f.id.to_owned(), v))
        })
        .collect()
}

/// The per-nozzle copies of a key (`key_HS`, `key_BRASS`…), hardened steel first:
/// that is the Kobra 4's nozzle.
pub(crate) fn nozzle_variants(values: &Map<String, Value>, key: &str) -> Vec<String> {
    let mut found: Vec<String> = values
        .keys()
        .filter(|k| {
            k.strip_prefix(key)
                .and_then(|rest| rest.strip_prefix('_'))
                .is_some_and(|tag| !tag.is_empty() && tag.chars().all(|c| c.is_ascii_uppercase()))
        })
        .cloned()
        .collect();
    found.sort_by_key(|k| !k.ends_with("_HS"));
    found
}

/// A profile's values as the editor shows them: each key once, with the copy
/// of the nozzle in use, and without this app's own notes.
pub fn shown_values(values: &Map<String, Value>) -> Map<String, Value> {
    let mut shown = values.clone();
    shown.remove(BASE_KEY);
    for key in values.keys() {
        let Some((plain, tag)) = key.rsplit_once('_') else {
            continue;
        };
        if tag.is_empty() || !tag.chars().all(|c| c.is_ascii_uppercase()) {
            continue;
        }
        shown.remove(key);
        if let Some(v) = nozzle_variants(values, plain)
            .first()
            .and_then(|k| values.get(k))
        {
            shown.insert(plain.to_owned(), v.clone());
        }
    }
    shown
}

fn number(n: f64) -> Value {
    serde_json::Number::from_f64(n).map_or(Value::Null, Value::Number)
}

/// Writes the editor's changes into a profile's values. Each value keeps the
/// shape Orca uses for that key (plain text or a one-element list).
pub fn apply_fields(
    values: &mut Map<String, Value>,
    kind: ProfileKind,
    changes: &Map<String, Value>,
) -> Result<(), String> {
    for (id, v) in changes {
        let f = fields_for(kind)
            .find(|f| f.id == id)
            .ok_or_else(|| format!("{id} is not editable here"))?;
        let text = check(f, v)?;
        match f.id {
            BED_WIDTH | BED_DEPTH => set_bed(values, f.id == BED_WIDTH, &text)?,
            key => {
                // Anycubic profiles keep one copy per nozzle kind (`_BRASS`, `_HS`)
                // and the slicer reads those: the user's value goes in all of them.
                let variants = nozzle_variants(values, key);
                for v in variants {
                    set_keeping_shape(values, &v, text.clone());
                }
                // Slicers read a filament's values as lists, one per nozzle.
                if kind == ProfileKind::Filament && !values.contains_key(key) {
                    values.insert(key.to_owned(), Value::Array(Vec::new()));
                }
                // The value only counts with its switch on; 0 is the way to turn it off.
                if key == PRESSURE_ADVANCE {
                    let on = if text == "0" { "0" } else { "1" };
                    let switch = Value::Array(vec![Value::String(on.to_owned())]);
                    values.insert("enable_pressure_advance".to_owned(), switch);
                }
                set_keeping_shape(values, key, text)
            }
        }
    }
    Ok(())
}

/// Checks a value against its field and turns it into Orca's text form.
fn check(f: &ProfileField, v: &Value) -> Result<String, String> {
    let bad = || format!("{}: invalid value {v}", f.id);
    match f.kind {
        FieldKind::Number { min, max, .. } => {
            let n = v.as_f64().filter(|n| n.is_finite()).ok_or_else(bad)?;
            if !(min..=max).contains(&n) {
                return Err(format!("{}: {n} is outside {min}–{max}", f.id));
            }
            Ok(format_number(n))
        }
        FieldKind::Integer { min, max } => {
            let n = v.as_i64().ok_or_else(bad)?;
            if !(min..=max).contains(&n) {
                return Err(format!("{}: {n} is outside {min}–{max}", f.id));
            }
            Ok(n.to_string())
        }
        FieldKind::Text { multiline } => {
            let s = v.as_str().ok_or_else(bad)?;
            if !multiline && s.contains('\n') {
                return Err(bad());
            }
            Ok(s.to_owned())
        }
        FieldKind::Choice { options } => {
            let s = v.as_str().filter(|s| options.contains(s)).ok_or_else(bad)?;
            Ok(s.to_owned())
        }
    }
}

/// 205 → "205", 0.98 → "0.98", without float noise.
fn format_number(n: f64) -> String {
    let s = format!("{:.4}", n);
    s.trim_end_matches('0').trim_end_matches('.').to_owned()
}

fn set_keeping_shape(values: &mut Map<String, Value>, key: &str, text: String) {
    let v = match values.get(key) {
        Some(Value::Array(_)) => Value::Array(vec![Value::String(text)]),
        _ => Value::String(text),
    };
    values.insert(key.to_owned(), v);
}

/// Resizes the bed as a rectangle that keeps its front-left corner.
fn set_bed(values: &mut Map<String, Value>, width: bool, text: &str) -> Result<(), String> {
    let size: f64 = text.parse().map_err(|_| "bad bed size".to_owned())?;
    let corners: Vec<[f64; 2]> = values
        .get("printable_area")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|v| {
            let (x, y) = v.as_str()?.split_once('x')?;
            Some([x.trim().parse().ok()?, y.trim().parse().ok()?])
        })
        .collect();
    if corners.len() < 3 {
        return Err("profile has no printable_area".to_owned());
    }
    let lo = |i: usize| corners.iter().map(|c| c[i]).fold(f64::MAX, f64::min);
    let hi = |i: usize| corners.iter().map(|c| c[i]).fold(f64::MIN, f64::max);
    let (x0, y0) = (lo(0), lo(1));
    let (x1, y1) = if width {
        (x0 + size, hi(1))
    } else {
        (hi(0), y0 + size)
    };
    let p = |x: f64, y: f64| Value::String(format!("{}x{}", format_number(x), format_number(y)));
    values.insert(
        "printable_area".to_owned(),
        Value::Array(vec![p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1)]),
    );
    Ok(())
}

/// Checks a name for a new profile: what the user sees and the file name.
pub fn check_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("empty name".to_owned());
    }
    if name.chars().count() > 80 {
        return Err("name longer than 80 characters".to_owned());
    }
    // Also the file name, so nothing Windows or macOS refuse in one.
    if name.chars().any(|c| {
        c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
    }) || name.ends_with('.')
    {
        return Err("name has characters a file name can't have".to_owned());
    }
    Ok(name)
}

/// Turns edited values into a user profile named `name`, made from `base`.
pub fn finish(base: &Profile, name: &str, mut values: Map<String, Value>) -> Map<String, Value> {
    let origin = base.base().unwrap_or(&base.name).to_owned();
    values.insert("name".to_owned(), Value::String(name.to_owned()));
    values.insert("from".to_owned(), Value::String("User".to_owned()));
    values.insert("inherits".to_owned(), Value::String(String::new()));
    values.insert("instantiation".to_owned(), Value::String("true".to_owned()));
    values.insert(BASE_KEY.to_owned(), Value::String(origin));
    values.remove("setting_id");
    // An edited copy is the person's own; updates of the shared one must not touch it.
    values.remove(COMMUNITY_KEY);
    let id_key = match base.kind {
        ProfileKind::Machine => "printer_settings_id",
        ProfileKind::Filament => "filament_settings_id",
        ProfileKind::Process => "print_settings_id",
    };
    set_keeping_shape(&mut values, id_key, name.to_owned());
    values
}

fn folder(kind: ProfileKind) -> &'static str {
    match kind {
        ProfileKind::Machine => "machine",
        ProfileKind::Filament => "filament",
        ProfileKind::Process => "process",
    }
}

/// Writes a user profile under `dir/<kind>/` and returns it as loaded.
pub fn save(dir: &Path, kind: ProfileKind, values: Map<String, Value>) -> std::io::Result<Profile> {
    let name = values
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let folder = dir.join(folder(kind));
    std::fs::create_dir_all(&folder)?;
    let path: PathBuf = folder.join(format!("{name}.json"));
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(&values)?)?;
    std::fs::rename(&tmp, &path)?;
    Ok(Profile {
        name,
        kind,
        path,
        values,
        user: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profiles::ProfileLibrary;
    use crate::profiles::tests::bundled;
    use serde_json::json;

    const KOBRA4: &str = "Anycubic Kobra 4 0.4 nozzle";
    const PLA: &str = "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle";

    fn changes(v: Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn every_field_reads_from_the_bundled_profiles() {
        let lib = bundled();
        let machine = read_fields(lib.get(ProfileKind::Machine, KOBRA4).unwrap());
        let filament = read_fields(lib.get(ProfileKind::Filament, PLA).unwrap());
        for f in FIELDS {
            let read = if f.profile == ProfileKind::Machine {
                &machine
            } else {
                &filament
            };
            assert!(read.contains_key(f.id), "{} not read", f.id);
        }
        assert_eq!(machine[BED_WIDTH], json!(260.0));
        // The slicer prints with the Kobra 4 nozzle copy (220), not the plain 205.
        assert_eq!(filament["nozzle_temperature"], json!(220.0));
        assert_eq!(filament["nozzle_temperature_initial_layer"], json!(220.0));
        assert_eq!(filament["filament_type"], json!("PLA"));
    }

    #[test]
    fn edits_keep_orca_shapes() {
        let lib = bundled();
        let base = lib.get(ProfileKind::Filament, PLA).unwrap();
        let mut values = base.values.clone();
        apply_fields(
            &mut values,
            ProfileKind::Filament,
            &changes(json!({"nozzle_temperature": 212, "filament_flow_ratio": 0.95})),
        )
        .unwrap();
        assert_eq!(values["nozzle_temperature"], json!(["212"]));
        // Every nozzle kind's copy follows, the first-layer one is left alone.
        for key in ["nozzle_temperature_BRASS", "nozzle_temperature_HS"] {
            if values.contains_key(key) {
                assert_eq!(values[key], json!(["212"]), "{key}");
            }
        }
        assert_ne!(values["nozzle_temperature_initial_layer"], json!(["212"]));
        assert_eq!(values["filament_flow_ratio"], json!(["0.95"]));
    }

    #[test]
    fn measured_values_reach_the_slicer() {
        let mut values = changes(json!({"enable_pressure_advance": ["0"]}));
        let measured = json!({"pressure_advance": 0.042, "filament_retraction_length": 0.45});
        apply_fields(&mut values, ProfileKind::Filament, &changes(measured)).unwrap();
        assert_eq!(values["enable_pressure_advance"], json!(["1"]));
        assert_eq!(values["pressure_advance"], json!(["0.042"]));
        assert_eq!(values["filament_retraction_length"], json!(["0.45"]));

        let off = changes(json!({"pressure_advance": 0}));
        apply_fields(&mut values, ProfileKind::Filament, &off).unwrap();
        assert_eq!(values["enable_pressure_advance"], json!(["0"]));
    }

    #[test]
    fn bed_size_rewrites_the_printable_area() {
        let lib = bundled();
        let base = lib.get(ProfileKind::Machine, KOBRA4).unwrap();
        let mut values = base.values.clone();
        apply_fields(
            &mut values,
            ProfileKind::Machine,
            &changes(json!({"bed_width": 300, "bed_depth": 250.5})),
        )
        .unwrap();
        assert_eq!(
            values["printable_area"],
            json!(["0x0", "300x0", "300x250.5", "0x250.5"])
        );
    }

    #[test]
    fn rejects_bad_values() {
        let lib = bundled();
        let mut values = lib.get(ProfileKind::Filament, PLA).unwrap().values.clone();
        for bad in [
            json!({"nozzle_temperature": 900}),
            json!({"nozzle_temperature": "hot"}),
            json!({"filament_type": "Cheese"}),
            json!({"close_fan_the_first_x_layers": 1.5}),
            json!({"filament_vendor": "a\nb"}),
            json!({"bed_width": 300}),
            json!({"layer_height": 0.2}),
        ] {
            assert!(
                apply_fields(&mut values, ProfileKind::Filament, &changes(bad.clone())).is_err(),
                "{bad} accepted"
            );
        }
    }

    #[test]
    fn names_are_checked() {
        assert_eq!(check_name("  Meu PLA "), Ok("Meu PLA"));
        for bad in ["", "   ", "a/b", "a\\b", "c:d", "x\ny", "a?", "<b>", "fim."] {
            assert!(check_name(bad).is_err(), "{bad:?}");
        }
        assert!(check_name(&"x".repeat(81)).is_err());
    }

    #[test]
    fn a_saved_printer_keeps_the_filaments_of_its_base() {
        let dir = tempfile::tempdir().unwrap();
        let mut lib = bundled();
        let base = lib.get(ProfileKind::Machine, KOBRA4).unwrap().clone();
        let mut values = base.values.clone();
        apply_fields(
            &mut values,
            ProfileKind::Machine,
            &changes(json!({"printable_height": 250})),
        )
        .unwrap();
        let saved = save(
            dir.path(),
            ProfileKind::Machine,
            finish(&base, "Minha Kobra", values),
        )
        .unwrap();
        assert_eq!(saved.base(), Some(KOBRA4));
        assert_eq!(saved.get_str("printer_settings_id"), Some("Minha Kobra"));

        // As the app does on the next launch.
        let errors = lib.load_user_dir(dir.path());
        assert!(errors.is_empty(), "{errors:?}");
        let mine = lib.get(ProfileKind::Machine, "Minha Kobra").unwrap();
        assert!(mine.user);
        assert_eq!(MachineInfo::from_profile(mine).unwrap().max_height, 250.0);
        assert_eq!(
            lib.compatible(ProfileKind::Filament, "Minha Kobra").count(),
            lib.compatible(ProfileKind::Filament, KOBRA4).count()
        );

        // A copy of a copy still points at the bundled printer.
        let copy = finish(mine, "Outra", mine.values.clone());
        assert_eq!(copy[BASE_KEY], json!(KOBRA4));

        assert!(lib.remove_user(ProfileKind::Machine, "Minha Kobra").is_ok());
        assert!(lib.remove_user(ProfileKind::Machine, KOBRA4).is_err());
    }

    #[test]
    fn user_files_cannot_take_a_bundled_name_and_bad_files_are_skipped() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("filament");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("broken.json"), "{ not json").unwrap();
        std::fs::write(
            folder.join("clash.json"),
            json!({"type": "filament", "name": PLA}).to_string(),
        )
        .unwrap();
        std::fs::write(
            folder.join("ok.json"),
            json!({"type": "filament", "name": "Meu PLA"}).to_string(),
        )
        .unwrap();
        let mut lib = bundled();
        let errors = lib.load_user_dir(dir.path());
        assert_eq!(errors.len(), 2);
        assert!(!lib.get(ProfileKind::Filament, PLA).unwrap().user);
        assert!(lib.get(ProfileKind::Filament, "Meu PLA").unwrap().user);
        assert!(
            ProfileLibrary::default()
                .load_user_dir(&dir.path().join("none"))
                .is_empty()
        );
    }
}
