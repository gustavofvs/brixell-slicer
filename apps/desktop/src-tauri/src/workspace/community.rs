//! Setups shared by the community, on the side of the user's profiles.

use super::{AppError, Workspace};
use brixell_core::community::{self, Card, Changes, CommunityError, SharedSetup};
use brixell_core::profiles::{FilamentInfo, ProfileKind, use_nozzle_values};
use brixell_core::settings::{self, Overrides, SettingValue};
use brixell_core::tuning::{Tuning, changed};
use brixell_core::user_profiles::{self, COMMUNITY_KEY};
use serde::Serialize;
use serde_json::{Map, Value};
use std::collections::BTreeMap;

fn refuse(e: CommunityError) -> AppError {
    AppError::new(e.code(), e)
}

/// A checked setup with what the gallery shows about it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedView {
    pub setup: SharedSetup,
    /// Material and temperatures as they print, bundled values included.
    pub material: Option<String>,
    pub nozzle_temp: Option<f64>,
    pub bed_temp: Option<f64>,
    /// Bundled value of each process setting and filament field it changes.
    pub was: BTreeMap<String, SettingValue>,
    pub filament_was: Map<String, Value>,
    /// The settings that say most about a setup, as they print.
    pub summary: BTreeMap<String, SettingValue>,
}

/// Profiles that installing a setup saved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct InstalledSetup {
    pub process: String,
    pub filament: Option<String>,
}

const SUMMARY: &[&str] = &[
    "layer_height",
    "wall_loops",
    "sparse_infill_density",
    "outer_wall_speed",
];

impl Workspace {
    /// Checks a setup that came from the server or a file.
    pub fn read_shared(&self, bytes: &[u8]) -> Result<SharedView, AppError> {
        let setup = community::read(bytes, &self.library).map_err(refuse)?;
        self.shared_view(setup)
    }

    /// Our examples as setups for the bundled printer behind `machine`, by id.
    pub fn shared_examples(&self, machine: &str) -> Result<Vec<(String, SharedView)>, AppError> {
        let printer = self.bundled_printer(machine)?;
        let base = self.printer_setup(&printer)?.default_process;
        community::examples()
            .iter()
            .filter_map(|e| Some((e, e.for_printer(&self.library, &printer, &base).ok()?)))
            .map(|(e, setup)| Ok((e.id.clone(), self.shared_view(setup)?)))
            .collect()
    }

    /// The bundled printer behind `machine`, which is what shared setups name.
    pub fn bundled_printer(&self, machine: &str) -> Result<String, AppError> {
        let mine = self.library.get(ProfileKind::Machine, machine)?;
        Ok(mine.base().unwrap_or(&mine.name).to_owned())
    }

    fn shared_view(&self, mut setup: SharedSetup) -> Result<SharedView, AppError> {
        community::keep_support_choice(&mut setup);
        let process = self
            .library
            .get(ProfileKind::Process, &setup.process.base)?;
        let read = |id: &str| settings::find(id).and_then(|d| d.read(process));
        let was = setup
            .process
            .values
            .keys()
            .filter_map(|id| Some((id.clone(), read(id)?)))
            .collect();
        let mut summary: BTreeMap<String, SettingValue> = SUMMARY
            .iter()
            .filter_map(|id| {
                let value = setup
                    .process
                    .values
                    .get(*id)
                    .cloned()
                    .or_else(|| read(id))?;
                Some(((*id).to_owned(), value))
            })
            .collect();
        // A vase is one wall and air, whatever these two say.
        if setup.process.values.get("spiral_mode") == Some(&SettingValue::Bool(true)) {
            summary.insert("wall_loops".to_owned(), SettingValue::Number(1.0));
            summary.insert(
                "sparse_infill_density".to_owned(),
                SettingValue::Number(0.0),
            );
        }
        let mut view = SharedView {
            material: None,
            nozzle_temp: None,
            bed_temp: None,
            filament_was: Map::new(),
            was,
            summary,
            setup,
        };
        if let Some(f) = &view.setup.filament {
            let base = self.library.get(ProfileKind::Filament, &f.base)?;
            let mut own = user_profiles::read_fields(base);
            let info = FilamentInfo::from_profile(base);
            let now = |id: &str, bundled: f64| {
                f.values.get(id).and_then(Value::as_f64).unwrap_or(bundled)
            };
            view.nozzle_temp = Some(now("nozzle_temperature", info.nozzle_temp));
            view.bed_temp = Some(now("hot_plate_temp", info.bed_temp));
            view.material = Some(
                f.values
                    .get("filament_type")
                    .and_then(Value::as_str)
                    .map_or(info.material, str::to_owned),
            );
            own.retain(|k, _| f.values.contains_key(k));
            view.filament_was = own;
        }
        Ok(view)
    }

    pub fn setup_changes(
        &self,
        machine: &str,
        process: &str,
        overrides: &Overrides,
        filament: Option<&str>,
        tuning: &Tuning,
    ) -> Result<Changes, AppError> {
        let mut changes = community::changes(&self.library, machine, process, overrides, filament)
            .map_err(refuse)?;
        // What this print alone changed in the filament is part of how it came out.
        if let (Some(name), Some(shared)) = (filament, &mut changes.filament) {
            let printer = &self.library.get(ProfileKind::Machine, machine)?.values;
            let profile = self.library.get(ProfileKind::Filament, name)?;
            let shown = user_profiles::read_fields(profile);
            let mut values = profile.values.clone();
            use_nozzle_values(&mut values, printer);
            for (id, value) in changed(&values, printer, tuning) {
                if shown.contains_key(&id) {
                    shared.values.insert(id, value.into());
                }
            }
        }
        Ok(changes)
    }

    pub fn share_setup(&self, card: &Card, changes: Changes) -> Result<SharedSetup, AppError> {
        community::share(&self.library, card, changes).map_err(refuse)
    }

    /// Id of the shared setup behind a preset, when it is one.
    pub fn shared_from(&self, process: &str) -> Option<String> {
        let p = self.library.get(ProfileKind::Process, process).ok()?;
        p.get_str(COMMUNITY_KEY).map(str::to_owned)
    }

    /// Ids of the shared setups installed here (as they came, not edited since).
    pub fn installed_setups(&self) -> std::collections::HashSet<String> {
        self.library
            .of_user()
            .filter_map(|p| p.get_str(COMMUNITY_KEY).map(str::to_owned))
            .collect()
    }

    /// Saves a setup as a preset of the user's, and its filament as one of
    /// their filaments. Installing the same one again (`id`) updates both.
    pub fn install_shared(
        &mut self,
        id: Option<&str>,
        setup: &SharedSetup,
    ) -> Result<InstalledSetup, AppError> {
        community::check(setup, &self.library).map_err(refuse)?;
        let mut setup = setup.clone();
        community::keep_support_choice(&mut setup);
        let process = self.install_one(
            ProfileKind::Process,
            id,
            &setup.process.base,
            &setup.name,
            &serde_json::to_value(&setup.process.values)
                .ok()
                .and_then(|v| v.as_object().cloned())
                .unwrap_or_default(),
        )?;
        let filament = match &setup.filament {
            // Nothing changed in it: the bundled one is the filament to use.
            Some(f) if f.values.is_empty() => Some(f.base.clone()),
            Some(f) => Some(self.install_one(
                ProfileKind::Filament,
                id,
                &f.base,
                &setup.name,
                &f.values,
            )?),
            None => None,
        };
        Ok(InstalledSetup { process, filament })
    }

    fn install_one(
        &mut self,
        kind: ProfileKind,
        id: Option<&str>,
        base: &str,
        wanted: &str,
        values: &Map<String, Value>,
    ) -> Result<String, AppError> {
        let before = id.and_then(|id| {
            self.library
                .of_user()
                .find(|p| p.kind == kind && p.get_str(COMMUNITY_KEY) == Some(id))
                .map(|p| p.name.clone())
        });
        // Never over a profile the person made: a taken name gets a number.
        let taken = |name: &str| {
            self.library.get(kind, name).is_ok() || self.own_profile(kind, name).is_some()
        };
        let name = before.unwrap_or_else(|| {
            std::iter::once(wanted.to_owned())
                .chain((2..).map(|n| format!("{wanted} ({n})")))
                .find(|n| !taken(n))
                .unwrap_or_default()
        });
        self.save_user_profile(kind, base, &name, values)?;
        if let Some(id) = id {
            let mut saved = self.library.get(kind, &name)?.values.clone();
            saved.insert(COMMUNITY_KEY.to_owned(), Value::String(id.to_owned()));
            let dir = self.user_dir.clone().unwrap_or_default();
            let saved = user_profiles::save(&dir, kind, saved)
                .map_err(|e| AppError::new("profileSave", e))?;
            self.library.insert(saved);
        }
        Ok(name)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workspace::{DEFAULT_FILAMENT, DEFAULT_MACHINE, DEFAULT_PROCESS};
    use brixell_core::profiles::ProfileLibrary;
    use serde_json::json;
    use std::path::Path;

    fn workspace(dir: &Path) -> Workspace {
        let bundled = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../resources/profiles");
        let library = ProfileLibrary::load_dir(&bundled).unwrap();
        Workspace::new(library).with_user_profiles(dir.to_owned()).0
    }

    fn file(walls: u32) -> Vec<u8> {
        json!({
            "format": 1, "name": "Forte", "author": "maria",
            "description": "Quatro paredes para peças que levam carga.",
            "printer": DEFAULT_MACHINE,
            "process": {"base": DEFAULT_PROCESS, "values": {"wall_loops": walls}},
            "filament": {"base": DEFAULT_FILAMENT, "values": {"nozzle_temperature": 230}},
            "appVersion": "0.2.0"
        })
        .to_string()
        .into_bytes()
    }

    #[test]
    fn a_shared_setup_becomes_the_users_profiles() {
        let dir = tempfile::tempdir().unwrap();
        let mut w = workspace(dir.path());
        let view = w.read_shared(&file(4)).unwrap();
        assert_eq!(view.material.as_deref(), Some("PLA"));
        assert_eq!(view.nozzle_temp, Some(230.0));
        assert_eq!(view.summary["wall_loops"], SettingValue::Number(4.0));
        assert_ne!(view.was["wall_loops"], SettingValue::Number(4.0));
        assert!(view.filament_was.contains_key("nozzle_temperature"));

        let names = w.install_shared(Some("id-1"), &view.setup).unwrap();
        assert_eq!(names.process, "Forte");
        assert_eq!(names.filament.as_deref(), Some("Forte"));
        assert!(w.installed_setups().contains("id-1"));
        assert_eq!(w.shared_from("Forte").as_deref(), Some("id-1"));
        assert_eq!(w.shared_from(DEFAULT_PROCESS), None);
        let setup = w.printer_setup(DEFAULT_MACHINE).unwrap();
        let mine = setup.processes.iter().find(|p| p.name == "Forte").unwrap();
        assert_eq!(mine.values["wall_loops"], SettingValue::Number(4.0));
        let filament = setup.filaments.iter().find(|f| f.name == "Forte").unwrap();
        assert_eq!(filament.nozzle_temp, 230.0);

        // A newer version of the same one updates it, also after a restart.
        let mut w = workspace(dir.path());
        let newer = w.read_shared(&file(5)).unwrap().setup;
        assert_eq!(
            w.install_shared(Some("id-1"), &newer).unwrap().process,
            "Forte"
        );
        let p = w.library.get(ProfileKind::Process, "Forte").unwrap();
        assert_eq!(p.get_str("wall_loops"), Some("5"));
    }

    #[test]
    fn a_vase_says_it_is_one_hollow_wall() {
        let dir = tempfile::tempdir().unwrap();
        let examples = workspace(dir.path())
            .shared_examples(DEFAULT_MACHINE)
            .unwrap();
        let summary = |id: &str| &examples.iter().find(|(e, _)| e == id).unwrap().1.summary;
        assert_eq!(summary("vase")["wall_loops"], SettingValue::Number(1.0));
        assert_eq!(
            summary("vase")["sparse_infill_density"],
            SettingValue::Number(0.0)
        );
        assert_eq!(summary("strong")["wall_loops"], SettingValue::Number(5.0));
    }

    #[test]
    fn installing_never_replaces_what_the_person_made() {
        let dir = tempfile::tempdir().unwrap();
        let mut w = workspace(dir.path());
        let setup = w.read_shared(&file(4)).unwrap().setup;
        let walls = |n: u32| json!({"wall_loops": n}).as_object().unwrap().clone();
        w.save_user_profile(ProfileKind::Process, DEFAULT_PROCESS, "forte", &walls(7))
            .unwrap();
        assert_eq!(
            w.install_shared(Some("id-1"), &setup).unwrap().process,
            "Forte (2)"
        );

        // Edited and saved under the same name: now it is theirs.
        w.save_user_profile(ProfileKind::Process, "Forte (2)", "Forte (2)", &walls(9))
            .unwrap();
        assert_eq!(
            w.install_shared(Some("id-1"), &setup).unwrap().process,
            "Forte (3)"
        );
        let p = w.library.get(ProfileKind::Process, "Forte (2)").unwrap();
        assert_eq!(p.get_str("wall_loops"), Some("9"));
    }
}
