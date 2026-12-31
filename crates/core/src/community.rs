//! Print setups people share with everyone: the values they changed from a
//! bundled profile, as one small JSON file.
//!
//! The files come from strangers, so a setup is data and nothing else. It can
//! only hold settings the interface shows, inside their limits, for a printer
//! and profiles the app ships. G-code, post-processing scripts and printer
//! profiles have no place in the format, and unknown keys are refused.

use crate::profiles::{Profile, ProfileKind, ProfileLibrary};
use crate::settings::{self, Overrides, SettingValue};
use crate::user_profiles::{self, read_fields};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

/// Goes up when an older app could no longer read the files correctly.
pub const FORMAT: u32 = 1;

/// A whole file is far smaller; anything bigger is not a setup.
pub const MAX_FILE_BYTES: usize = 64 * 1024;
const MAX_NAME: usize = 50;
const MIN_DESCRIPTION: usize = 20;
const MAX_DESCRIPTION: usize = 600;
/// How far a shared filament may move from the bundled one it starts from.
const MAX_NOZZLE_SHIFT: f64 = 40.0;
const MAX_BED_SHIFT: f64 = 30.0;

/// Filament values that stay with their owner: a brand's price is personal.
const PRIVATE_FIELDS: &[&str] = &["filament_cost"];

/// Values changed from one bundled profile.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SharedProcess {
    pub base: String,
    pub values: Overrides,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SharedFilament {
    pub base: String,
    pub values: Map<String, Value>,
}

/// One shared setup, exactly as in its file.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SharedSetup {
    pub format: u32,
    pub name: String,
    /// Public name of who made it.
    pub author: String,
    pub description: String,
    pub printer: String,
    pub process: SharedProcess,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filament: Option<SharedFilament>,
    /// Version of the app it was made with.
    pub app_version: String,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CommunityError {
    #[error("not a shared setup: {0}")]
    Unreadable(String),
    #[error("made for a newer version of the app (format {0})")]
    Newer(u32),
    #[error("the name needs 3 to {MAX_NAME} characters a file name can have")]
    Name,
    #[error("the author must be a public name")]
    Author,
    #[error("the description needs {MIN_DESCRIPTION} to {MAX_DESCRIPTION} characters")]
    Description,
    #[error("unknown printer: {0}")]
    Printer(String),
    #[error("unknown profile for this printer: {0}")]
    Base(String),
    #[error("nothing differs from the bundled profile")]
    Nothing,
    #[error("{0}")]
    Value(String),
}

impl CommunityError {
    /// Key the interface turns into its own text.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Unreadable(_) => "communityUnreadable",
            Self::Newer(_) => "communityNewer",
            Self::Name => "communityName",
            Self::Author => "communityAuthor",
            Self::Description => "communityDescription",
            Self::Printer(_) => "communityPrinter",
            Self::Base(_) => "communityBase",
            Self::Nothing => "communityNothing",
            Self::Value(_) => "communityValue",
        }
    }
}

/// What the person writes when sharing.
#[derive(Debug, Clone, Deserialize)]
pub struct Card {
    pub name: String,
    pub author: String,
    pub description: String,
}

/// Reads a file and checks everything in it against the profiles the app ships.
pub fn read(bytes: &[u8], library: &ProfileLibrary) -> Result<SharedSetup, CommunityError> {
    let unreadable = |e: &dyn std::fmt::Display| CommunityError::Unreadable(e.to_string());
    if bytes.len() > MAX_FILE_BYTES {
        return Err(unreadable(&"file too big"));
    }
    let raw: Value = serde_json::from_slice(bytes).map_err(|e| unreadable(&e))?;
    // Looked at first: a newer format may have keys this version refuses.
    match raw.get("format").and_then(Value::as_u64) {
        Some(n) if n > u64::from(FORMAT) => {
            return Err(CommunityError::Newer(u32::try_from(n).unwrap_or(u32::MAX)));
        }
        Some(n) if n == u64::from(FORMAT) => {}
        _ => return Err(unreadable(&"missing `format`")),
    }
    let setup: SharedSetup = serde_json::from_value(raw).map_err(|e| unreadable(&e))?;
    check(&setup, library)?;
    Ok(setup)
}

/// Checks a setup from top to bottom. Nothing is installed or published without this.
pub fn check(setup: &SharedSetup, library: &ProfileLibrary) -> Result<(), CommunityError> {
    if setup.format != FORMAT {
        return Err(CommunityError::Newer(setup.format));
    }
    check_name(&setup.name)?;
    check_author(&setup.author)?;
    check_description(&setup.description)?;
    let version_ok = (1..=20).contains(&setup.app_version.len())
        && setup
            .app_version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+'));
    if !version_ok {
        return Err(CommunityError::Value("bad appVersion".to_owned()));
    }

    let known_printer = library
        .get(ProfileKind::Machine, &setup.printer)
        .is_ok_and(|p| !p.user);
    if !known_printer {
        return Err(CommunityError::Printer(setup.printer.clone()));
    }
    let filament_values = setup.filament.as_ref().map_or(0, |f| f.values.len());
    if setup.process.values.is_empty() && filament_values == 0 {
        return Err(CommunityError::Nothing);
    }

    let process = bundled(
        library,
        ProfileKind::Process,
        &setup.process.base,
        &setup.printer,
    )?;
    settings::apply(process, &setup.process.values)
        .map_err(|e| CommunityError::Value(e.to_string()))?;
    if let Some(f) = &setup.filament {
        let base = bundled(library, ProfileKind::Filament, &f.base, &setup.printer)?;
        check_filament(base, &f.values)?;
    }
    Ok(())
}

/// Setups made before there were automatic supports asked for them by hand,
/// over presets that now decide by themselves: they stay as they were shared.
pub fn keep_support_choice(setup: &mut SharedSetup) {
    let values = &mut setup.process.values;
    if values.get("enable_support") == Some(&SettingValue::Bool(true)) {
        values
            .entry("brixell_support_auto".to_owned())
            .or_insert(SettingValue::Bool(false));
    }
}

fn check_filament(base: &Profile, values: &Map<String, Value>) -> Result<(), CommunityError> {
    if let Some(key) = values.keys().find(|k| PRIVATE_FIELDS.contains(&k.as_str())) {
        return Err(CommunityError::Value(format!("{key} is not shared")));
    }
    if let Some(vendor) = values.get("filament_vendor").and_then(Value::as_str)
        && (vendor.chars().count() > 40 || vendor.chars().any(char::is_control))
    {
        return Err(CommunityError::Value("filament_vendor: too long".into()));
    }
    let mut merged = base.values.clone();
    user_profiles::apply_fields(&mut merged, ProfileKind::Filament, values)
        .map_err(CommunityError::Value)?;
    // The editor lets its owner go up to 350 °C for any plastic. In a file from
    // someone else that would be a mistake or a prank that ruins a nozzle.
    let own = read_fields(base);
    for (key, limit) in [
        ("nozzle_temperature", MAX_NOZZLE_SHIFT),
        ("nozzle_temperature_initial_layer", MAX_NOZZLE_SHIFT),
        ("hot_plate_temp", MAX_BED_SHIFT),
        ("hot_plate_temp_initial_layer", MAX_BED_SHIFT),
    ] {
        if let (Some(new), Some(old)) = (
            values.get(key).and_then(Value::as_f64),
            own.get(key).and_then(Value::as_f64),
        ) && (new - old).abs() > limit
        {
            return Err(CommunityError::Value(format!(
                "{key}: {new} °C is more than {limit} °C away from {old} °C"
            )));
        }
    }
    Ok(())
}

fn bundled<'a>(
    library: &'a ProfileLibrary,
    kind: ProfileKind,
    name: &str,
    printer: &str,
) -> Result<&'a Profile, CommunityError> {
    library
        .get(kind, name)
        .ok()
        .filter(|p| !p.user && p.is_compatible_with(printer))
        .ok_or_else(|| CommunityError::Base(name.to_owned()))
}

fn check_name(name: &str) -> Result<(), CommunityError> {
    let n = name.chars().count();
    let ok = (3..=MAX_NAME).contains(&n) && user_profiles::check_name(name) == Ok(name);
    if ok {
        Ok(())
    } else {
        Err(CommunityError::Name)
    }
}

/// The account server's rule for public names: 3 to 24 lowercase letters,
/// digits and single inner hyphens.
fn check_author(author: &str) -> Result<(), CommunityError> {
    if is_username(author) {
        Ok(())
    } else {
        Err(CommunityError::Author)
    }
}

pub fn is_username(name: &str) -> bool {
    (3..=24).contains(&name.len())
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && !name.starts_with('-')
        && !name.ends_with('-')
        && !name.contains("--")
}

fn check_description(text: &str) -> Result<(), CommunityError> {
    let n = text.trim().chars().count();
    let ok = (MIN_DESCRIPTION..=MAX_DESCRIPTION).contains(&n)
        && !text.chars().any(|c| c.is_control() && c != '\n');
    if ok {
        Ok(())
    } else {
        Err(CommunityError::Description)
    }
}

/// What of a person's settings would be shared.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Changes {
    pub printer: String,
    pub process: SharedProcess,
    pub filament: Option<SharedFilament>,
}

/// Every shown value of the preset plus the unsaved changes, and of the
/// filament when they include it, that differs from the bundled profile it all
/// started from.
pub fn changes(
    library: &ProfileLibrary,
    machine: &str,
    process: &str,
    overrides: &Overrides,
    filament: Option<&str>,
) -> Result<Changes, CommunityError> {
    let origin = |kind, name: &str| -> Result<(&Profile, &Profile), CommunityError> {
        let missing = |_| CommunityError::Base(name.to_owned());
        let mine = library.get(kind, name).map_err(missing)?;
        let base = library
            .get(kind, mine.base().unwrap_or(name))
            .map_err(missing)?;
        Ok((mine, base))
    };
    let (_, printer) = origin(ProfileKind::Machine, machine)?;
    let (mine, base) = origin(ProfileKind::Process, process)?;
    let values = settings::SETTINGS
        .iter()
        .filter_map(|d| {
            let value = overrides.get(d.id).cloned().or_else(|| d.read(mine))?;
            let same = d.read(base).is_some_and(|v| same(&v, &value));
            (!same).then(|| (d.id.to_owned(), value))
        })
        .collect();
    let filament = match filament {
        None => None,
        Some(name) => {
            let (mine, base) = origin(ProfileKind::Filament, name)?;
            let was = read_fields(base);
            Some(SharedFilament {
                base: base.name.clone(),
                values: read_fields(mine)
                    .into_iter()
                    .filter(|(k, v)| !PRIVATE_FIELDS.contains(&k.as_str()) && was.get(k) != Some(v))
                    .collect(),
            })
        }
    };
    Ok(Changes {
        printer: printer.name.clone(),
        process: SharedProcess {
            base: base.name.clone(),
            values,
        },
        filament,
    })
}

/// Makes the file to share, checked like one from a stranger.
pub fn share(
    library: &ProfileLibrary,
    card: &Card,
    changes: Changes,
) -> Result<SharedSetup, CommunityError> {
    let setup = SharedSetup {
        format: FORMAT,
        name: card.name.trim().to_owned(),
        author: card.author.clone(),
        description: card.description.trim().replace("\r\n", "\n"),
        printer: changes.printer,
        process: changes.process,
        filament: changes.filament,
        app_version: crate::product::VERSION.to_owned(),
    };
    check(&setup, library)?;
    Ok(setup)
}

fn same(a: &SettingValue, b: &SettingValue) -> bool {
    match (a, b) {
        (SettingValue::Number(a), SettingValue::Number(b)) => (a - b).abs() < 1e-6,
        _ => a == b,
    }
}

/// A setup of ours that shows how to make one. It holds for any printer: the
/// values that depend on the nozzle are kept as a part of its size.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Example {
    pub id: String,
    /// In English; the interface has its own words for each `id`.
    pub name: String,
    pub description: String,
    pub values: Overrides,
    #[serde(default)]
    pub times_nozzle: BTreeMap<String, f64>,
}

/// Public name on our examples. The account server gives nobody a name with it.
pub const OURS: &str = "brixell";

pub fn examples() -> Vec<Example> {
    serde_json::from_str(include_str!("../../../resources/community/examples.json"))
        .unwrap_or_default()
}

impl Example {
    /// The example as a setup for `printer`, starting from `base`. What the
    /// base already has stays out, so what is left is what really changes.
    pub fn for_printer(
        &self,
        library: &ProfileLibrary,
        printer: &str,
        base: &str,
    ) -> Result<SharedSetup, CommunityError> {
        let machine = library
            .get(ProfileKind::Machine, printer)
            .map_err(|_| CommunityError::Printer(printer.to_owned()))?;
        let profile = bundled(library, ProfileKind::Process, base, printer)?;
        let nozzle = machine.get_f64("nozzle_diameter").unwrap_or(0.4);
        let sized = self.times_nozzle.iter().map(|(id, times)| {
            let mm = (times * nozzle * 100.0).round() / 100.0;
            (id.clone(), SettingValue::Number(mm))
        });
        let values = self.values.clone().into_iter().chain(sized);
        let values = values
            .filter(|(id, value)| {
                let was = settings::find(id).and_then(|d| d.read(profile));
                !was.is_some_and(|was| same(&was, value))
            })
            .collect();
        let card = Card {
            name: self.name.clone(),
            author: OURS.to_owned(),
            description: self.description.clone(),
        };
        let changes = Changes {
            printer: printer.to_owned(),
            process: SharedProcess {
                base: base.to_owned(),
                values,
            },
            filament: None,
        };
        share(library, &card, changes)
    }
}

/// The file's text.
pub fn to_text(setup: &SharedSetup) -> String {
    let mut text = serde_json::to_string_pretty(setup).unwrap_or_default();
    text.push('\n');
    text
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profiles::tests::bundled as library;
    use serde_json::json;

    const KOBRA4: &str = "Anycubic Kobra 4 0.4 nozzle";
    const STANDARD: &str = "0.20mm Standard @Anycubic Kobra 4 0.4 nozzle";
    const PLA: &str = "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle";

    fn sample() -> Value {
        json!({
            "format": 1,
            "name": "PLA forte e rápido",
            "author": "maria-3d",
            "description": "Peças funcionais em PLA, sem suporte.",
            "printer": KOBRA4,
            "process": {"base": STANDARD, "values": {"wall_loops": 4, "sparse_infill_pattern": "gyroid"}},
            "filament": {"base": PLA, "values": {"nozzle_temperature": 225}},
            "appVersion": "0.2.0"
        })
    }

    fn read_value(v: &Value) -> Result<SharedSetup, CommunityError> {
        read(v.to_string().as_bytes(), &library())
    }

    #[test]
    fn a_good_file_survives_a_round_trip() {
        let setup = read_value(&sample()).unwrap();
        assert_eq!(read(to_text(&setup).as_bytes(), &library()).unwrap(), setup);
    }

    #[test]
    fn refuses_what_a_stranger_could_abuse() {
        let edits: Vec<(&str, Value)> = vec![
            ("/process/values/post_process", json!("rm -rf ~")),
            ("/process/values/machine_start_gcode", json!("M104 S400")),
            ("/process/values/wall_loops", json!(9000)),
            ("/process/values/wall_loops", json!("four")),
            ("/process/base", json!("../../etc/passwd")),
            ("/filament/values/nozzle_temperature", json!(320)),
            ("/filament/values/hot_plate_temp", json!(110)),
            ("/filament/values/filament_start_gcode", json!("M104 S400")),
            ("/filament/values/filament_cost", json!(80)),
            ("/filament/values/filament_vendor", json!("x".repeat(41))),
            ("/filament/base", json!(STANDARD)),
            ("/printer", json!("Some printer")),
            ("/machine", json!({"machine_start_gcode": "M104 S400"})),
            ("/name", json!("../evil")),
            ("/name", json!(" ab ")),
            ("/author", json!("not a name")),
            ("/description", json!("short")),
            ("/appVersion", json!("<b>1</b>")),
        ];
        for (path, value) in edits {
            let mut v = sample();
            let (parent, key) = path.rsplit_once('/').unwrap();
            v.pointer_mut(parent)
                .and_then(Value::as_object_mut)
                .unwrap()
                .insert(key.to_owned(), value.clone());
            assert!(read_value(&v).is_err(), "{path} = {value} accepted");
        }
        assert!(read(&vec![b' '; MAX_FILE_BYTES + 1], &library()).is_err());
    }

    #[test]
    fn a_newer_format_says_so_and_an_empty_setup_is_refused() {
        let mut v = sample();
        v["format"] = json!(2);
        v["brandNew"] = json!(true);
        assert_eq!(read_value(&v), Err(CommunityError::Newer(2)));

        let mut v = sample();
        v["process"]["values"] = json!({});
        v["filament"]["values"] = json!({});
        assert_eq!(read_value(&v), Err(CommunityError::Nothing));
    }

    #[test]
    fn shares_only_what_differs_from_the_bundled_profile() {
        let mut lib = library();
        // The person's own preset (4 walls), with one more change not saved yet.
        let base = lib.get(ProfileKind::Process, STANDARD).unwrap().clone();
        let four = Overrides::from([("wall_loops".into(), SettingValue::Number(4.0))]);
        let values = settings::apply(&base, &four).unwrap();
        lib.insert(Profile {
            name: "Meu".into(),
            values: user_profiles::finish(&base, "Meu", values),
            user: true,
            ..base.clone()
        });
        // Their filament: hotter, and with what they paid for it.
        let pla = lib.get(ProfileKind::Filament, PLA).unwrap().clone();
        let mut values = pla.values.clone();
        let edit = json!({"nozzle_temperature": 228, "filament_cost": 79});
        user_profiles::apply_fields(
            &mut values,
            ProfileKind::Filament,
            edit.as_object().unwrap(),
        )
        .unwrap();
        lib.insert(Profile {
            name: "Meu PLA".into(),
            values: user_profiles::finish(&pla, "Meu PLA", values),
            user: true,
            ..pla
        });

        let same_as_base = settings::find("layer_height").unwrap().read(&base).unwrap();
        let unsaved = Overrides::from([
            ("enable_support".into(), SettingValue::Bool(false)),
            ("layer_height".into(), same_as_base),
        ]);
        let card = Card {
            name: " Forte ".into(),
            author: "maria".into(),
            description: "Quatro paredes para peças que levam carga.".into(),
        };
        let found = changes(&lib, KOBRA4, "Meu", &unsaved, Some("Meu PLA")).unwrap();
        let setup = share(&lib, &card, found).unwrap();
        assert_eq!(setup.author, "maria");
        assert_eq!(setup.process.base, STANDARD);
        assert_eq!(
            setup.process.values,
            Overrides::from([
                ("wall_loops".into(), SettingValue::Number(4.0)),
                ("enable_support".into(), SettingValue::Bool(false)),
            ])
        );
        let filament = setup.filament.unwrap();
        assert_eq!(filament.base, PLA);
        assert_eq!(
            Value::Object(filament.values),
            json!({"nozzle_temperature": 228.0})
        );

        let none = Overrides::new();
        assert_eq!(
            share(
                &lib,
                &card,
                changes(&lib, KOBRA4, STANDARD, &none, None).unwrap()
            ),
            Err(CommunityError::Nothing)
        );
    }

    #[test]
    fn supports_asked_for_before_automatic_stay_by_hand() {
        let lib = library();
        let auto = |raw: Value| {
            let mut setup = read_value(&raw).unwrap();
            keep_support_choice(&mut setup);
            check(&setup, &lib).unwrap();
            setup.process.values.get("brixell_support_auto").cloned()
        };
        let mut raw = sample();
        raw["process"]["values"] = json!({"enable_support": true});
        assert_eq!(auto(raw.clone()), Some(SettingValue::Bool(false)));
        raw["process"]["values"] = json!({"enable_support": true, "brixell_support_auto": true});
        assert_eq!(auto(raw.clone()), Some(SettingValue::Bool(true)));
        raw["process"]["values"] = json!({"wall_loops": 5});
        assert_eq!(auto(raw), None);
    }

    #[test]
    fn our_examples_fit_every_printer_and_every_value_changes_something() {
        let lib = library();
        let all = examples();
        assert_eq!(all.len(), 6);
        let mut printers = 0;
        for m in lib.of_kind(ProfileKind::Machine) {
            let base = m.get_str("default_print_profile").unwrap_or_default();
            let base = lib
                .compatible(ProfileKind::Process, &m.name)
                .find(|p| p.name == base)
                .or_else(|| lib.compatible(ProfileKind::Process, &m.name).next())
                .unwrap();
            printers += 1;
            for e in &all {
                let setup = e
                    .for_printer(&lib, &m.name, &base.name)
                    .unwrap_or_else(|why| panic!("{} on {}: {why}", e.id, m.name));
                let was = |id: &str| settings::find(id).unwrap().read(base);
                for (id, value) in &setup.process.values {
                    assert!(!was(id).is_some_and(|w| same(&w, value)), "{id}");
                }
                let limit = m.get_f64("max_layer_height").unwrap_or(f64::MAX);
                if let Some(SettingValue::Number(mm)) = setup.process.values.get("layer_height")
                    && limit > 0.0
                {
                    assert!(*mm <= limit + 1e-9, "{} on {}: {mm}", e.id, m.name);
                }
            }
        }
        assert!(printers > 20, "{printers}");
    }
}
