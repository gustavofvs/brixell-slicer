//! Profiles brought in from OrcaSlicer or Bambu Studio: a preset `.json`, or
//! a bundle (Orca's `.orca_printer` / `.orca_filament`, Bambu's `.bbscfg` /
//! `.bbsflmt`, or any `.zip`) holding several.
//!
//! Only the values the matching Brixell profile also has are kept, so a
//! profile made for another printer cannot slip in settings the app and
//! engine know nothing about.

use crate::profiles::{Profile, ProfileKind};
use serde_json::{Map, Value};
use std::io::Read;

/// Keys that name or link a profile rather than set anything.
const META: &[&str] = &[
    "name",
    "inherits",
    "from",
    "type",
    "instantiation",
    "setting_id",
    "filament_id",
    "version",
    "is_custom_defined",
    "compatible_printers",
    "compatible_printers_condition",
    "compatible_prints",
    "compatible_prints_condition",
    "print_settings_id",
    "filament_settings_id",
    "printer_settings_id",
    "printer_model",
    "printer_variant",
    "default_print_profile",
    "default_filament_profile",
    crate::user_profiles::BASE_KEY,
];

/// Commands to run on this computer. They never come in with a file: whoever
/// wants them writes them in the printer's settings.
const SCRIPTS: &str = "post_process";

/// Whether the file asks to run commands after slicing.
pub fn has_scripts(map: &Map<String, Value>) -> bool {
    let filled = |v: &Value| v.as_str().is_some_and(|s| !s.trim().is_empty());
    match map.get(SCRIPTS) {
        Some(Value::Array(list)) => list.iter().any(filled),
        Some(v) => filled(v),
        None => false,
    }
}

/// The profile JSONs inside a file: one for a `.json`, every `.json` entry of a bundle.
pub fn read_profiles(bytes: &[u8]) -> Result<Vec<Map<String, Value>>, String> {
    if bytes.starts_with(b"PK") {
        let mut zip =
            zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for i in 0..zip.len() {
            let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
            let is_json = entry
                .name()
                .map(|n| n.to_ascii_lowercase().ends_with(".json"))
                .unwrap_or(false);
            if !is_json || entry.size() > 4_000_000 {
                continue;
            }
            let mut text = String::new();
            if entry.read_to_string(&mut text).is_ok()
                && let Ok(Value::Object(map)) = serde_json::from_str(&text)
                && kind_of(&map).is_some()
            {
                out.push(map);
            }
        }
        if out.is_empty() {
            return Err("no profile inside the bundle".into());
        }
        return Ok(out);
    }
    match serde_json::from_slice(bytes) {
        Ok(Value::Object(map)) if kind_of(&map).is_some() => Ok(vec![map]),
        Ok(_) => Err("not a printer, filament or process profile".into()),
        Err(e) => Err(e.to_string()),
    }
}

/// Printer, filament or process, from the `type` key or, without one, from
/// keys only that kind has.
pub fn kind_of(map: &Map<String, Value>) -> Option<ProfileKind> {
    match map.get("type").and_then(Value::as_str) {
        Some("machine") => return Some(ProfileKind::Machine),
        Some("filament") => return Some(ProfileKind::Filament),
        Some("process") => return Some(ProfileKind::Process),
        Some(_) => return None,
        None => {}
    }
    if map.contains_key("printable_area") || map.contains_key("machine_start_gcode") {
        Some(ProfileKind::Machine)
    } else if map.contains_key("filament_type") || map.contains_key("nozzle_temperature") {
        Some(ProfileKind::Filament)
    } else if map.contains_key("layer_height") || map.contains_key("wall_loops") {
        Some(ProfileKind::Process)
    } else {
        None
    }
}

/// The imported profile's own name, if it has one.
pub fn name_of(map: &Map<String, Value>) -> Option<&str> {
    map.get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

/// `base`'s values with every setting the import also has, in the base's
/// shape (a list stays a list). Returns the values and how many came in.
pub fn merge_into(base: &Profile, imported: &Map<String, Value>) -> (Map<String, Value>, usize) {
    let mut values = base.values.clone();
    let mut taken = 0;
    for (key, value) in imported {
        if key == SCRIPTS || META.contains(&key.as_str()) {
            continue;
        }
        let Some(current) = values.get(key) else {
            continue;
        };
        let value = match (current, value) {
            // Orca keeps per-extruder values as lists; a plain value fills the first.
            (Value::Array(_), Value::String(s)) => Value::Array(vec![Value::String(s.clone())]),
            (Value::String(_), Value::Array(list)) => match list.first() {
                Some(Value::String(s)) => Value::String(s.clone()),
                _ => continue,
            },
            (Value::Array(_), Value::Array(_)) | (Value::String(_), Value::String(_)) => {
                value.clone()
            }
            _ => continue,
        };
        if values.get(key) != Some(&value) {
            taken += 1;
        }
        // Orca has no per-nozzle copies: its value goes in ours too, or the
        // base's copy would win when slicing.
        for copy in crate::user_profiles::nozzle_variants(&values, key) {
            if !imported.contains_key(&copy) {
                values.insert(copy, value.clone());
            }
        }
        values.insert(key.clone(), value);
    }
    (values, taken)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn obj(v: Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn tells_the_kind_with_or_without_type() {
        assert_eq!(
            kind_of(&obj(json!({"type": "filament"}))),
            Some(ProfileKind::Filament)
        );
        assert_eq!(
            kind_of(&obj(json!({"printable_area": ["0x0"]}))),
            Some(ProfileKind::Machine)
        );
        assert_eq!(
            kind_of(&obj(json!({"layer_height": "0.1"}))),
            Some(ProfileKind::Process)
        );
        assert_eq!(kind_of(&obj(json!({"type": "machine_model"}))), None);
    }

    #[test]
    fn reads_a_bundle_and_skips_what_is_not_a_profile() {
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            let o = zip::write::SimpleFileOptions::default();
            z.start_file("bundle_structure.json", o).unwrap();
            std::io::Write::write_all(&mut z, br#"{"bundle_id": "x"}"#).unwrap();
            z.start_file("filament/Meu PLA.json", o).unwrap();
            std::io::Write::write_all(&mut z, br#"{"type": "filament", "name": "Meu PLA"}"#)
                .unwrap();
            z.finish().unwrap();
        }
        let got = read_profiles(buf.get_ref()).unwrap();
        assert_eq!(got.len(), 1);
        assert_eq!(name_of(&got[0]), Some("Meu PLA"));
        assert!(read_profiles(b"{\"foo\": 1}").is_err());
    }

    #[test]
    fn keeps_only_settings_the_base_has_in_its_shape() {
        let base = Profile {
            name: "base".into(),
            kind: ProfileKind::Filament,
            path: Default::default(),
            values: obj(
                json!({"nozzle_temperature": ["210"], "nozzle_temperature_HS": ["220"],
                    "filament_type": ["PLA"], "name": "base"}),
            ),
            user: false,
        };
        let imported = obj(json!({
            "name": "Outro",
            "nozzle_temperature": "225",
            "filament_type": ["PETG"],
            "something_else": "1",
            "compatible_printers": ["Bambu X1"]
        }));
        let (values, taken) = merge_into(&base, &imported);
        assert_eq!(values["nozzle_temperature"], json!(["225"]));
        assert_eq!(values["nozzle_temperature_HS"], json!(["225"]));
        assert_eq!(values["filament_type"], json!(["PETG"]));
        assert!(!values.contains_key("something_else"));
        assert_eq!(values["name"], json!("base"), "the name is set when saving");
        assert_eq!(taken, 2);
    }

    #[test]
    fn leaves_scripts_out() {
        let base = Profile {
            name: "base".into(),
            kind: ProfileKind::Process,
            path: Default::default(),
            values: obj(json!({"wall_loops": "2", "post_process": []})),
            user: false,
        };
        let imported = obj(json!({"wall_loops": "4", "post_process": ["echo"]}));
        let (values, taken) = merge_into(&base, &imported);
        assert_eq!(values["wall_loops"], json!("4"));
        assert_eq!(values["post_process"], json!([]));
        assert_eq!(taken, 1);
        assert!(has_scripts(&imported) && !has_scripts(&base.values));
        assert!(has_scripts(&obj(json!({"post_process": "echo"}))));
    }
}
