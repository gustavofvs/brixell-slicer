//! Printer, process and filament profiles in OrcaSlicer's JSON format.
//!
//! The JSON files are kept as they come from the vendor so the command-line
//! bridge can hand them over untouched. This module reads the few values the
//! app itself needs (bed size, layer height, filament density...) and finds
//! which profiles belong together.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ProfileKind {
    Machine,
    Process,
    Filament,
}

impl ProfileKind {
    fn from_type(s: &str) -> Option<Self> {
        match s {
            "machine" => Some(Self::Machine),
            "process" => Some(Self::Process),
            "filament" => Some(Self::Filament),
            _ => None,
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum ProfileError {
    #[error("could not read {path}: {source}")]
    Io {
        path: PathBuf,
        source: std::io::Error,
    },
    #[error("invalid profile {path}: {reason}")]
    Invalid { path: PathBuf, reason: String },
    #[error("profile not found: {0}")]
    NotFound(String),
}

/// One profile file. `values` holds every key exactly as in the file.
#[derive(Debug, Clone)]
pub struct Profile {
    pub name: String,
    pub kind: ProfileKind,
    pub path: PathBuf,
    pub values: Map<String, Value>,
    /// Saved by the user (in the app's config folder), not shipped with the app.
    pub user: bool,
}

impl Profile {
    pub fn from_json(path: &Path, text: &str) -> Result<Option<Self>, ProfileError> {
        let invalid = |reason: &str| ProfileError::Invalid {
            path: path.to_owned(),
            reason: reason.to_owned(),
        };
        let values: Map<String, Value> =
            serde_json::from_str(text).map_err(|e| invalid(&e.to_string()))?;
        let Some(kind) = values
            .get("type")
            .and_then(Value::as_str)
            .and_then(ProfileKind::from_type)
        else {
            // Vendor index files such as `machine_model` are not profiles.
            return Ok(None);
        };
        if values
            .get("inherits")
            .and_then(Value::as_str)
            .is_some_and(|s| !s.is_empty())
        {
            return Err(invalid("profiles must be flattened (no `inherits`)"));
        }
        let name = values
            .get("name")
            .and_then(Value::as_str)
            .ok_or_else(|| invalid("missing `name`"))?
            .to_owned();
        Ok(Some(Self {
            name,
            kind,
            path: path.to_owned(),
            values,
            user: false,
        }))
    }

    /// Reads a value as text. Orca stores per-extruder values as one-element
    /// arrays, so arrays give their first element.
    pub fn get_str(&self, key: &str) -> Option<&str> {
        match self.values.get(key)? {
            Value::String(s) => Some(s),
            Value::Array(a) => a.first()?.as_str(),
            _ => None,
        }
    }

    /// Reads a number. Accepts "15%" as 15.
    pub fn get_f64(&self, key: &str) -> Option<f64> {
        let s = self.get_str(key)?;
        s.trim().trim_end_matches('%').parse().ok()
    }

    /// Names of the machines this profile is meant for (empty means any).
    pub fn compatible_printers(&self) -> Vec<&str> {
        self.values
            .get("compatible_printers")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default()
    }

    pub fn is_compatible_with(&self, machine: &str) -> bool {
        let list = self.compatible_printers();
        list.is_empty() || list.contains(&machine)
    }

    /// The bundled profile a user profile was made from (`brixell_base`).
    pub fn base(&self) -> Option<&str> {
        self.values
            .get(crate::user_profiles::BASE_KEY)
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
    }
}

/// Facts about a printer that the 3D view, the bed check and the cost need.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineInfo {
    pub name: String,
    pub model: String,
    /// Bed corners in mm, as listed in `printable_area`.
    pub bed_polygon: Vec<[f64; 2]>,
    pub bed_size: [f64; 2],
    pub max_height: f64,
    pub nozzle_diameter: f64,
    /// Limits of a variable layer height.
    pub min_layer_height: f64,
    pub max_layer_height: f64,
    /// Free space the head needs around a part, and the height it clears,
    /// to print whole parts one after the other.
    pub head_radius: f64,
    pub head_height: f64,
    /// Feeds several filaments through one nozzle (Anycubic ACE, Bambu AMS).
    pub multi_material: bool,
    /// One the user saved.
    pub user: bool,
}

impl MachineInfo {
    pub fn from_profile(p: &Profile) -> Result<Self, ProfileError> {
        let invalid = |reason: &str| ProfileError::Invalid {
            path: p.path.clone(),
            reason: reason.to_owned(),
        };
        let bed_polygon: Vec<[f64; 2]> = p
            .values
            .get("printable_area")
            .and_then(Value::as_array)
            .ok_or_else(|| invalid("missing printable_area"))?
            .iter()
            .map(|v| {
                let (x, y) = v.as_str()?.split_once('x')?;
                Some([x.trim().parse().ok()?, y.trim().parse().ok()?])
            })
            .collect::<Option<_>>()
            .ok_or_else(|| invalid("bad printable_area"))?;
        if bed_polygon.len() < 3 {
            return Err(invalid("printable_area needs at least 3 corners"));
        }
        let (mut lo, mut hi) = ([f64::MAX; 2], [f64::MIN; 2]);
        for c in &bed_polygon {
            for i in 0..2 {
                lo[i] = lo[i].min(c[i]);
                hi[i] = hi[i].max(c[i]);
            }
        }
        Ok(Self {
            name: p.name.clone(),
            model: p.get_str("printer_model").unwrap_or(&p.name).to_owned(),
            bed_size: [hi[0] - lo[0], hi[1] - lo[1]],
            bed_polygon,
            max_height: p
                .get_f64("printable_height")
                .ok_or_else(|| invalid("missing printable_height"))?,
            nozzle_diameter: p
                .get_f64("nozzle_diameter")
                .ok_or_else(|| invalid("missing nozzle_diameter"))?,
            min_layer_height: p.get_f64("min_layer_height").unwrap_or(0.07),
            max_layer_height: p.get_f64("max_layer_height").unwrap_or(0.3),
            head_radius: p.get_f64("extruder_clearance_radius").unwrap_or(40.0),
            head_height: p
                .get_f64("extruder_clearance_height_to_rod")
                .unwrap_or(40.0),
            multi_material: p.get_str("single_extruder_multi_material") == Some("1"),
            user: p.user,
        })
    }
}

/// A filament as the cost and the ACE map see it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilamentInfo {
    pub name: String,
    pub material: String,
    pub vendor: String,
    /// g/cm³
    pub density: f64,
    pub diameter_mm: f64,
    /// Price per kg from the profile, in the profile's currency. The app's
    /// own roll prices (in R$) replace it once the user registers rolls.
    pub cost_per_kg: f64,
    pub nozzle_temp: f64,
    pub bed_temp: f64,
    /// One the user saved.
    pub user: bool,
}

impl FilamentInfo {
    pub fn from_profile(p: &Profile) -> Self {
        Self {
            name: p.name.clone(),
            material: p.get_str("filament_type").unwrap_or("PLA").to_owned(),
            vendor: p.get_str("filament_vendor").unwrap_or("").to_owned(),
            density: p.get_f64("filament_density").unwrap_or(1.24),
            diameter_mm: p.get_f64("filament_diameter").unwrap_or(1.75),
            cost_per_kg: p.get_f64("filament_cost").unwrap_or(0.0),
            // Anycubic keeps the value it prints with in the nozzle copy.
            nozzle_temp: p
                .get_f64("nozzle_temperature_HS")
                .or_else(|| p.get_f64("nozzle_temperature"))
                .unwrap_or(0.0),
            bed_temp: p.get_f64("hot_plate_temp").unwrap_or(0.0),
            user: p.user,
        }
    }
}

/// Anycubic keeps one copy of some filament keys per nozzle material
/// (`nozzle_temperature_HS` for hardened steel, `_BRASS` for brass) and leaves
/// the plain key at a value its own slicer never prints with: ABS says 205 °C
/// there and 270 °C in `_HS`. Only Anycubic's slicer knows the copies, so the
/// plain keys get the copy for `machine`'s nozzle before any engine sees them.
pub fn use_nozzle_values(filament: &mut Map<String, Value>, machine: &Map<String, Value>) {
    let nozzle = match machine.get("nozzle_type") {
        Some(Value::Array(a)) => a.first().and_then(Value::as_str),
        Some(Value::String(s)) => Some(s.as_str()),
        _ => None,
    };
    let suffix = match nozzle {
        Some("hardened_steel") => "_HS",
        Some("brass") => "_BRASS",
        _ => return,
    };
    let copies: Vec<(String, Value)> = filament
        .iter()
        .filter_map(|(k, v)| Some((k.strip_suffix(suffix)?.to_owned(), v.clone())))
        .collect();
    filament.extend(copies);
}

/// All profiles found in a folder tree.
#[derive(Debug, Default, Clone)]
pub struct ProfileLibrary {
    profiles: Vec<Profile>,
}

impl ProfileLibrary {
    /// Loads every `*.json` under `dir`, recursively.
    pub fn load_dir(dir: &Path) -> Result<Self, ProfileError> {
        let mut lib = Self::default();
        lib.load_into(dir)?;
        lib.profiles.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(lib)
    }

    fn load_into(&mut self, dir: &Path) -> Result<(), ProfileError> {
        let io = |source| ProfileError::Io {
            path: dir.to_owned(),
            source,
        };
        for entry in std::fs::read_dir(dir).map_err(io)? {
            let path = entry.map_err(io)?.path();
            if path.is_dir() {
                self.load_into(&path)?;
            } else if path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("json"))
            {
                let text = std::fs::read_to_string(&path).map_err(|source| ProfileError::Io {
                    path: path.clone(),
                    source,
                })?;
                if let Some(p) = Profile::from_json(&path, &text)? {
                    self.profiles.push(p);
                }
            }
        }
        Ok(())
    }

    pub fn all(&self) -> &[Profile] {
        &self.profiles
    }

    pub fn of_kind(&self, kind: ProfileKind) -> impl Iterator<Item = &Profile> {
        self.profiles.iter().filter(move |p| p.kind == kind)
    }

    pub fn get(&self, kind: ProfileKind, name: &str) -> Result<&Profile, ProfileError> {
        self.of_kind(kind)
            .find(|p| p.name == name)
            .ok_or_else(|| ProfileError::NotFound(name.to_owned()))
    }

    /// Process or filament profiles made for `machine`. A printer the user
    /// saved also gets the ones made for the printer it was copied from.
    pub fn compatible(&self, kind: ProfileKind, machine: &str) -> impl Iterator<Item = &Profile> {
        let base = self
            .get(ProfileKind::Machine, machine)
            .ok()
            .and_then(Profile::base)
            .map(str::to_owned);
        let machine = machine.to_owned();
        self.of_kind(kind).filter(move |p| {
            p.is_compatible_with(&machine)
                || base.as_deref().is_some_and(|b| p.is_compatible_with(b))
        })
    }

    /// Adds the user's profiles from `dir` (made by `user_profiles::save`).
    /// A broken file is skipped and reported, so one bad file can't hide the
    /// rest or the bundled ones.
    pub fn load_user_dir(&mut self, dir: &Path) -> Vec<ProfileError> {
        let mut found = Self::default();
        let mut errors = Vec::new();
        if dir.is_dir() {
            found.load_lenient(dir, &mut errors);
        }
        for mut p in found.profiles {
            p.user = true;
            if self.get(p.kind, &p.name).is_ok_and(|q| !q.user) {
                errors.push(ProfileError::Invalid {
                    path: p.path.clone(),
                    reason: "uses the name of a bundled profile".to_owned(),
                });
                continue;
            }
            self.insert(p);
        }
        errors
    }

    fn load_lenient(&mut self, dir: &Path, errors: &mut Vec<ProfileError>) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for path in entries.flatten().map(|e| e.path()) {
            if path.is_dir() {
                self.load_lenient(&path, errors);
            } else if path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("json"))
            {
                let parsed = std::fs::read_to_string(&path)
                    .map_err(|source| ProfileError::Io {
                        path: path.clone(),
                        source,
                    })
                    .and_then(|text| Profile::from_json(&path, &text));
                match parsed {
                    Ok(Some(p)) => self.profiles.push(p),
                    Ok(None) => {}
                    Err(e) => errors.push(e),
                }
            }
        }
    }

    /// Adds a profile, replacing one of the same kind and name.
    pub fn insert(&mut self, profile: Profile) {
        self.profiles
            .retain(|p| !(p.kind == profile.kind && p.name == profile.name));
        let at = self.profiles.partition_point(|p| p.name < profile.name);
        self.profiles.insert(at, profile);
    }

    /// Takes a user profile out (bundled ones can't be removed).
    pub fn remove_user(&mut self, kind: ProfileKind, name: &str) -> Result<Profile, ProfileError> {
        let at = self
            .profiles
            .iter()
            .position(|p| p.kind == kind && p.name == name && p.user)
            .ok_or_else(|| ProfileError::NotFound(name.to_owned()))?;
        Ok(self.profiles.remove(at))
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub fn bundled_dir() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../resources/profiles")
    }

    pub fn bundled() -> ProfileLibrary {
        ProfileLibrary::load_dir(&bundled_dir()).expect("bundled profiles load")
    }

    const KOBRA4: &str = "Anycubic Kobra 4 0.4 nozzle";

    #[test]
    fn bundled_kobra_4_profiles_are_complete() {
        let lib = bundled();
        let machine = lib.get(ProfileKind::Machine, KOBRA4).unwrap();
        let info = MachineInfo::from_profile(machine).unwrap();
        assert_eq!(info.bed_size, [260.0, 260.0]);
        assert_eq!(info.max_height, 260.0);
        assert_eq!(info.nozzle_diameter, 0.4);
        assert!(
            info.multi_material,
            "Kobra 4 feeds the ACE through one nozzle"
        );

        assert_eq!(lib.compatible(ProfileKind::Process, KOBRA4).count(), 15);
        let pla = lib
            .get(
                ProfileKind::Filament,
                "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle",
            )
            .unwrap();
        let f = FilamentInfo::from_profile(pla);
        assert_eq!(f.material, "PLA");
        assert!(f.density > 1.0 && f.density < 1.5);
    }

    #[test]
    fn every_process_has_the_values_the_app_reads() {
        let lib = bundled();
        for p in lib.of_kind(ProfileKind::Process) {
            for key in [
                "layer_height",
                "wall_loops",
                "sparse_infill_density",
                "top_shell_layers",
            ] {
                assert!(p.get_f64(key).is_some(), "{} lacks {key}", p.name);
            }
        }
    }

    #[test]
    fn filaments_print_with_the_values_of_the_printers_nozzle() {
        let lib = bundled();
        let mut machine = lib
            .get(ProfileKind::Machine, KOBRA4)
            .unwrap()
            .values
            .clone();
        let abs = "Anycubic ABS @Anycubic Kobra 4 0.4 nozzle";
        let abs = lib.get(ProfileKind::Filament, abs).unwrap();
        assert_eq!(abs.get_f64("nozzle_temperature"), Some(205.0));

        let mut values = abs.values.clone();
        use_nozzle_values(&mut values, &machine);
        assert_eq!(values["nozzle_temperature"][0], "270");
        assert_eq!(values["nozzle_temperature_initial_layer"][0], "270");
        assert_eq!(values["fan_min_speed"][0], "0");
        assert_eq!(values["fan_max_speed"][0], "40");
        assert_eq!(values["slow_down_layer_time"][0], "12");

        machine.insert("nozzle_type".into(), "brass".into());
        let mut values = abs.values.clone();
        use_nozzle_values(&mut values, &machine);
        assert_eq!(values["fan_max_speed"][0], "20");

        // A nozzle without copies keeps the plain values.
        machine.insert("nozzle_type".into(), "undefine".into());
        let mut values = abs.values.clone();
        use_nozzle_values(&mut values, &machine);
        assert_eq!(values, abs.values);
    }

    /// Above what the plastic can melt the engine slows the line down, so a
    /// recommended outer wall or top would not print at the speed it states.
    #[test]
    fn recommended_visible_lines_stay_under_the_pla_flow_limit() {
        let lib = bundled();
        let pla = "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle";
        let limit = lib
            .get(ProfileKind::Filament, pla)
            .unwrap()
            .get_f64("filament_max_volumetric_speed")
            .unwrap();
        let recommended: Vec<_> = lib
            .of_kind(ProfileKind::Process)
            .filter(|p| p.name.contains("Recommended"))
            .collect();
        assert_eq!(recommended.len(), 6);
        for p in recommended {
            let n = |key: &str| p.get_f64(key).unwrap();
            let h = n("layer_height");
            for line in ["outer_wall", "top_surface"] {
                let width = n(&format!("{line}_line_width"));
                let area = h * (width - h * (1.0 - std::f64::consts::FRAC_PI_4));
                let flow = area * n(&format!("{line}_speed"));
                assert!(flow < limit * 0.95, "{} {line}: {flow:.1} mm³/s", p.name);
            }
        }
    }

    #[test]
    fn rejects_unflattened_profiles() {
        let text = r#"{"type":"process","name":"x","inherits":"base"}"#;
        assert!(Profile::from_json(Path::new("x.json"), text).is_err());
    }

    #[test]
    fn skips_vendor_index_files() {
        let text = r#"{"type":"machine_model","name":"Anycubic Kobra 4"}"#;
        assert!(
            Profile::from_json(Path::new("x.json"), text)
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn reads_percentages_and_arrays() {
        let text = r#"{"type":"filament","name":"f","nozzle_temperature":["210"],"sparse_infill_density":"15%"}"#;
        let p = Profile::from_json(Path::new("f.json"), text)
            .unwrap()
            .unwrap();
        assert_eq!(p.get_f64("nozzle_temperature"), Some(210.0));
        assert_eq!(p.get_f64("sparse_infill_density"), Some(15.0));
    }
}
