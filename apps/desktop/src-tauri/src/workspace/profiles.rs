//! Profile listing, inspection, comparison, import, and user-profile CRUD.

use super::{
    AppError, DEFAULT_FILAMENT, DEFAULT_PROCESS, ImportedProfile, PrinterSetup, ProcessInfo,
    ProfileDetail, ProfileDiff, StrengthPreset, Workspace,
};
use brixell_core::profiles::{FilamentInfo, MachineInfo, ProfileKind};
use brixell_core::settings::{self, Overrides, Strength};
use brixell_core::user_profiles;
use serde_json::{Map, Value};
use std::path::Path;

/// OrcaSlicer refuses a process or filament whose `compatible_printers` does
/// not name the printer. The user's own printers are not in the bundled
/// lists, so the copy handed to the engine names it.
pub(crate) fn allow_printer(values: &mut Map<String, Value>, machine: &str) {
    if let Some(Value::Array(list)) = values.get_mut("compatible_printers")
        && !list.is_empty()
        && !list.iter().any(|v| v.as_str() == Some(machine))
    {
        list.push(Value::String(machine.to_owned()));
    }
}

/// For a user profile (`"from": "User"`) the CLI checks compatibility
/// against the printer named in `inherits`, which our flattened copies leave
/// empty, and refuses the job. Handed over as system profiles, the CLI checks
/// against the printer's own name, which `allow_printer` adds to the lists.
pub(crate) fn as_system(mut values: Map<String, Value>) -> Map<String, Value> {
    if values.get("from").and_then(Value::as_str) == Some("User") {
        values.insert("from".to_owned(), Value::String("system".to_owned()));
    }
    values
}

impl Workspace {
    pub fn profile_detail(&self, kind: ProfileKind, name: &str) -> Result<ProfileDetail, AppError> {
        let p = self.library.get(kind, name)?;
        Ok(ProfileDetail {
            name: p.name.clone(),
            kind,
            user: p.user,
            base: p.base().map(str::to_owned),
            values: user_profiles::read_fields(p),
            fields: user_profiles::fields_for(kind).copied().collect(),
        })
    }

    /// Orca's "Compare presets": every setting where two profiles of the same
    /// kind differ, by key, with each one's value as text.
    pub fn compare_profiles(
        &self,
        kind: ProfileKind,
        a: &str,
        b: &str,
    ) -> Result<Vec<ProfileDiff>, AppError> {
        const META: &[&str] = &[
            "name",
            "inherits",
            "from",
            "setting_id",
            "instantiation",
            "version",
            "type",
            "filament_id",
            "filament_settings_id",
            "print_settings_id",
            "printer_settings_id",
            "compatible_printers",
            "compatible_printers_condition",
            "compatible_prints",
            "compatible_prints_condition",
            "is_custom_defined",
        ];
        let text = |v: &Value| match v {
            Value::String(s) => s.clone(),
            Value::Array(items) => items
                .iter()
                .map(|i| i.as_str().map_or_else(|| i.to_string(), str::to_owned))
                .collect::<Vec<_>>()
                .join(", "),
            other => other.to_string(),
        };
        let values = |name: &str| {
            let p = self.library.get(kind, name)?;
            Ok::<_, AppError>(user_profiles::shown_values(&p.values))
        };
        let (pa, pb) = (values(a)?, values(b)?);
        let keys: std::collections::BTreeSet<&String> = pa.keys().chain(pb.keys()).collect();
        Ok(keys
            .into_iter()
            .filter(|k| !META.contains(&k.as_str()))
            .filter_map(|k| {
                let (va, vb) = (pa.get(k).map(text), pb.get(k).map(text));
                (va != vb).then(|| ProfileDiff {
                    key: k.clone(),
                    a: va,
                    b: vb,
                })
            })
            .collect())
    }

    /// Saves `base` with the user's changes as the user profile `name`.
    /// Saving under the name of one's own profile updates it; a bundled
    /// profile's name is refused. For a process, `changes` are the settings
    /// panel's values (as in a slice request).
    /// The user's own profile of that name. File names ignore case on macOS
    /// and Windows, so "meu pla" is "Meu PLA" too.
    pub fn own_profile(&self, kind: ProfileKind, name: &str) -> Option<&str> {
        let lower = name.trim().to_lowercase();
        self.library
            .of_user()
            .find(|p| p.kind == kind && p.name.to_lowercase() == lower)
            .map(|p| p.name.as_str())
    }

    pub fn save_user_profile(
        &mut self,
        kind: ProfileKind,
        base: &str,
        name: &str,
        changes: &Map<String, Value>,
    ) -> Result<ProfileDetail, AppError> {
        let dir = self
            .user_dir
            .clone()
            .ok_or_else(|| AppError::new("profileSave", "no folder for user profiles"))?;
        let name = user_profiles::check_name(name).map_err(|e| AppError::new("profileName", e))?;
        if self.library.get(kind, name).is_ok_and(|p| !p.user) {
            return Err(AppError::new("profileNameTaken", name));
        }
        // One file for both spellings, so one profile too.
        let own = self.own_profile(kind, name).map(str::to_owned);
        let name = own.as_deref().unwrap_or(name);
        let base = self.library.get(kind, base)?.clone();
        let values = match kind {
            ProfileKind::Process => {
                let overrides: Overrides = serde_json::from_value(Value::Object(changes.clone()))
                    .map_err(|e| AppError::new("invalidSetting", e))?;
                settings::apply(&base, &overrides)
                    .map_err(|e| AppError::new("invalidSetting", e))?
            }
            _ => {
                let mut values = base.values.clone();
                user_profiles::apply_fields(&mut values, kind, changes)
                    .map_err(|e| AppError::new("invalidSetting", e))?;
                values
            }
        };
        if kind == ProfileKind::Machine {
            // Refuse what the bed view could not draw.
            let probe = brixell_core::profiles::Profile {
                values: values.clone(),
                ..base.clone()
            };
            MachineInfo::from_profile(&probe)?;
        }
        let values = user_profiles::finish(&base, name, values);
        let saved =
            user_profiles::save(&dir, kind, values).map_err(|e| AppError::new("profileSave", e))?;
        self.library.insert(saved);
        self.profile_detail(kind, name)
    }

    /// Brings in presets from OrcaSlicer or Bambu Studio (a `.json` or a
    /// bundle) as the user's own, each made from the closest Brixell profile
    /// for `machine`: the one it inherits from when we have it, else the
    /// filament of the same material or the process of the nearest layer
    /// height.
    pub fn import_profiles(
        &mut self,
        path: &Path,
        machine: &str,
    ) -> Result<Vec<ImportedProfile>, AppError> {
        let dir = self
            .user_dir
            .clone()
            .ok_or_else(|| AppError::new("profileSave", "no folder for user profiles"))?;
        let bytes = std::fs::read(path).map_err(|e| AppError::new("readFailed", e))?;
        let found = brixell_core::import::read_profiles(&bytes)
            .map_err(|e| AppError::new("profileImport", e))?;
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Importado")
            .to_owned();
        let mut out = Vec::new();
        for raw in found {
            let Some(kind) = brixell_core::import::kind_of(&raw) else {
                continue;
            };
            let Some(base) = self.import_base(kind, &raw, machine) else {
                continue;
            };
            let (mut values, taken) = brixell_core::import::merge_into(&base, &raw);
            settings::keep_support_choice(&mut values, |id| raw.contains_key(id));
            let wanted = brixell_core::import::name_of(&raw).unwrap_or(&stem);
            let wanted = user_profiles::check_name(wanted).unwrap_or("Importado");
            let mut name = wanted.to_owned();
            let mut n = 1;
            while self.library.get(kind, &name).is_ok() || self.own_profile(kind, &name).is_some() {
                n += 1;
                name = if n == 2 {
                    format!("{wanted} (importado)")
                } else {
                    format!("{wanted} (importado {n})")
                };
            }
            if kind == ProfileKind::Machine {
                let probe = brixell_core::profiles::Profile {
                    values: values.clone(),
                    ..base.clone()
                };
                if MachineInfo::from_profile(&probe).is_err() {
                    continue;
                }
            }
            let values = user_profiles::finish(&base, &name, values);
            let saved = user_profiles::save(&dir, kind, values)
                .map_err(|e| AppError::new("profileSave", e))?;
            self.library.insert(saved);
            out.push(ImportedProfile {
                kind,
                name,
                base: base.name.clone(),
                settings: taken,
                scripts_left_out: brixell_core::import::has_scripts(&raw),
            });
        }
        if out.is_empty() {
            return Err(AppError::new(
                "profileImport",
                "nothing in the file matched a Brixell profile",
            ));
        }
        Ok(out)
    }

    fn import_base(
        &self,
        kind: ProfileKind,
        raw: &Map<String, Value>,
        machine: &str,
    ) -> Option<brixell_core::profiles::Profile> {
        if let Some(parent) = raw.get("inherits").and_then(Value::as_str)
            && let Ok(p) = self.library.get(kind, parent)
        {
            return Some(p.clone());
        }
        let first = |v: Option<&Value>| -> Option<String> {
            match v? {
                Value::String(s) => Some(s.clone()),
                Value::Array(a) => a.first()?.as_str().map(str::to_owned),
                _ => None,
            }
        };
        match kind {
            ProfileKind::Machine => self.library.get(kind, machine).ok().cloned(),
            ProfileKind::Filament => {
                let material = first(raw.get("filament_type"));
                let all: Vec<_> = self
                    .library
                    .compatible(kind, machine)
                    .filter(|p| !p.user)
                    .collect();
                all.iter()
                    .find(|p| {
                        material.is_some() && first(p.values.get("filament_type")) == material
                    })
                    .or_else(|| all.first())
                    .map(|p| (*p).clone())
            }
            ProfileKind::Process => {
                let want = first(raw.get("layer_height"))
                    .and_then(|s| s.parse::<f64>().ok())
                    .unwrap_or(0.2);
                self.library
                    .compatible(kind, machine)
                    .filter(|p| !p.user)
                    .min_by(|a, b| {
                        let d = |p: &brixell_core::profiles::Profile| {
                            (p.get_f64("layer_height").unwrap_or(0.2) - want).abs()
                        };
                        d(a).total_cmp(&d(b))
                    })
                    .cloned()
            }
        }
    }

    /// Deletes one of the user's profiles and its file.
    pub fn delete_user_profile(&mut self, kind: ProfileKind, name: &str) -> Result<(), AppError> {
        let removed = self.library.remove_user(kind, name)?;
        match std::fs::remove_file(&removed.path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                // Keep the app and the disk in step.
                let path = removed.path.clone();
                self.library.insert(removed);
                Err(AppError::new(
                    "profileDelete",
                    format!("{}: {e}", path.display()),
                ))
            }
            _ => Ok(()),
        }
    }

    pub fn printer_setup(&self, machine: &str) -> Result<PrinterSetup, AppError> {
        let machine_profile = self.library.get(ProfileKind::Machine, machine)?;
        let processes = self
            .library
            .compatible(ProfileKind::Process, machine)
            .map(|p| ProcessInfo {
                name: p.name.clone(),
                layer_height: p.get_f64("layer_height").unwrap_or(0.2),
                values: settings::SETTINGS
                    .iter()
                    .filter_map(|d| Some((d.id.to_owned(), d.read(p)?)))
                    .collect(),
                user: p.user,
            })
            .collect::<Vec<_>>();
        let filaments: Vec<FilamentInfo> = self
            .library
            .compatible(ProfileKind::Filament, machine)
            .map(|p| FilamentInfo::for_machine(p, machine_profile))
            .collect();
        // Ours for the Kobra 4, else the one the printer's maker starts with.
        let pick = |list: Vec<&str>, ours: &str, makers: &str| {
            [ours, machine_profile.get_str(makers).unwrap_or("")]
                .into_iter()
                .find(|name| list.contains(name))
                .or_else(|| list.first().copied())
                .unwrap_or_default()
                .to_owned()
        };
        Ok(PrinterSetup {
            machine: MachineInfo::from_profile(machine_profile)?,
            default_process: pick(
                processes.iter().map(|p| p.name.as_str()).collect(),
                DEFAULT_PROCESS,
                "default_print_profile",
            ),
            default_filament: pick(
                filaments.iter().map(|f| f.name.as_str()).collect(),
                DEFAULT_FILAMENT,
                "default_filament_profile",
            ),
            processes,
            filaments,
            settings: settings::SETTINGS,
            strengths: Strength::ALL
                .iter()
                .map(|&id| StrengthPreset {
                    id,
                    values: id.overrides(),
                })
                .collect(),
        })
    }
}
