//! Profile lists of a whole vendor (`resources/profiles/<vendor>/`).
//!
//! `scripts/import-printers.mjs` writes them: one list per kind, one profile
//! per line, still in the vendor's `inherits` tree. All of Bambu Lab is close
//! to 3000 profiles, and written out in full they would take some 100 MB of
//! memory for the few that one printer needs. So a list is read when something
//! asks for that kind, and each profile is put together when it is first used.

use crate::profiles::{Profile, ProfileError, ProfileKind, nozzle_refuses};
use crate::vendor_defaults as defaults;
use serde::Deserialize;
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// Facts from `printers.json` that a machine profile carries along, so a
/// printer the user made from it keeps them.
pub const VENDOR_KEY: &str = "brixell_vendor";
pub const CHANGER_KEY: &str = "brixell_changer";
pub const MODEL_ID_KEY: &str = "brixell_model_id";
pub const PLATE_KEY: &str = "brixell_plate";
pub const ORDER_KEY: &str = "brixell_order";
pub const ENCLOSED_KEY: &str = "brixell_enclosed";
/// On a filament of the plate: the nozzle it prints with, 0 the left one.
/// Without it, the main one.
pub const NOZZLE_KEY: &str = "brixell_nozzle";
/// What a profile says about the nozzle that is not the main one, as JSON:
/// `{key: [main nozzle's value, other nozzle's value]}`.
const OTHER_NOZZLE_KEY: &str = "brixell_other_nozzle";

/// Whether a setting is one of the notes above, which no printer knows.
pub fn is_ours(key: &str) -> bool {
    key.starts_with("brixell_")
}

const KINDS: [ProfileKind; 3] = [
    ProfileKind::Machine,
    ProfileKind::Process,
    ProfileKind::Filament,
];

/// The hotend every printer comes with. The presets also carry values for the
/// high-flow ones sold apart, which the app does not offer yet.
const HOTEND: &str = "Direct Drive Standard";
/// The same on a nozzle fed from afar: the right one of the X2D.
const BOWDEN: &str = "Bowden Standard";

/// Printer values with one entry per nozzle and hotend; the `machine_max_`
/// ones have two, for the normal and the silent mode.
const PER_HOTEND: &[&str] = &[
    "nozzle_volume",
    "retraction_length",
    "z_hop",
    "retract_lift_above",
    "retract_lift_below",
    "z_hop_types",
    "retraction_speed",
    "deretraction_speed",
    "retraction_minimum_travel",
    "retract_when_changing_layer",
    "wipe",
    "wipe_distance",
    "retract_before_wipe",
    "retract_length_toolchange",
    "retract_restart_extra",
    "retract_restart_extra_toolchange",
    "long_retractions_when_cut",
    "retraction_distances_when_cut",
    "hotend_cooling_rate",
    "hotend_cooling_rate_on_rack",
    "hotend_heating_rate",
    "nozzle_flush_dataset",
];

/// Filament values with one entry per hotend.
const FILAMENT_PER_HOTEND: &[&str] = &[
    "nozzle_temperature",
    "nozzle_temperature_initial_layer",
    "override_process_overhang_speed",
    "slow_down_min_speed",
    "volumetric_speed_coefficients",
    "long_retractions_when_ec",
    "retraction_distances_when_ec",
];

/// The rest of a filament's per-hotend lists share a prefix; the drying data
/// has it too, but is about the changer.
fn filament_per_hotend(key: &str) -> bool {
    FILAMENT_PER_HOTEND.contains(&key)
        || (key.starts_with("filament_") && !key.starts_with("filament_dev_"))
}

fn texts<'a>(values: &'a Map<String, Value>, key: &str) -> Vec<&'a str> {
    match values.get(key) {
        Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).collect(),
        Some(Value::String(s)) => vec![s],
        _ => Vec::new(),
    }
}

/// Which nozzle of a printer with two prints everything (0 is the left one):
/// the one its maker calls the master, where the filament changer feeds.
pub fn main_extruder(machine: &Map<String, Value>) -> usize {
    texts(machine, "master_extruder_id")
        .first()
        .and_then(|s| s.parse::<usize>().ok())
        .map_or(0, |n| n.saturating_sub(1))
}

/// How many nozzles the head has.
pub fn nozzles(machine: &Map<String, Value>) -> usize {
    match machine.get("physical_extruder_map") {
        Some(Value::Array(list)) => list.len().max(1),
        _ => 1,
    }
}

/// Which nozzle (0 is the left one) a filament of the plate prints with.
pub fn nozzle_of(machine: &Map<String, Value>, filament: &Map<String, Value>) -> usize {
    texts(filament, NOZZLE_KEY)
        .first()
        .and_then(|s| s.parse::<usize>().ok())
        .filter(|n| *n < nozzles(machine))
        .unwrap_or_else(|| {
            let main = main_extruder(machine);
            let kind = texts(filament, "filament_type");
            let refused = |n| {
                let banned = nozzle_refuses(machine, n);
                kind.first().is_some_and(|k| banned.iter().any(|b| b == k))
            };
            // Nobody chose: the one that takes the material.
            match nozzles(machine) {
                2 if refused(main) && !refused(1 - main) => 1 - main,
                _ => main,
            }
        })
}

/// Settings compare as the numbers or words they hold: `200` is `["200"]`.
fn same_value(a: &Value, b: &Value) -> bool {
    fn words(v: &Value) -> Vec<String> {
        match v {
            Value::Array(items) => items.iter().flat_map(words).collect(),
            Value::String(s) => vec![s.trim().parse::<f64>().map_or(s.clone(), |n| n.to_string())],
            Value::Number(n) => vec![n.as_f64().map_or(n.to_string(), |n| n.to_string())],
            Value::Bool(b) => vec![if *b { "1" } else { "0" }.to_owned()],
            _ => Vec::new(),
        }
    }
    words(a) == words(b)
}

/// The values of a profile for the nozzle that is not the main one. A value
/// the person changed stays: it was meant for the whole print.
fn on_other_nozzle(values: &mut Map<String, Value>) {
    let Some(Value::String(note)) = values.get(OTHER_NOZZLE_KEY) else {
        return;
    };
    let note: HashMap<String, [Value; 2]> = serde_json::from_str(note).unwrap_or_default();
    for (key, [main, other]) in note {
        if values.get(&key).is_some_and(|now| same_value(now, &main)) {
            values.insert(key, other);
        }
    }
}

/// Puts the settings of one filament's nozzle in place of the main one's.
pub fn use_nozzle(
    machine: &mut Map<String, Value>,
    process: &mut Map<String, Value>,
    filament: &mut Map<String, Value>,
) {
    if nozzle_of(machine, filament) == main_extruder(machine) {
        return;
    }
    let bowden = |m: &Map<String, Value>| texts(m, "printer_extruder_variant") == [BOWDEN];
    let before = bowden(machine);
    on_other_nozzle(machine);
    on_other_nozzle(process);
    // Filaments only tell one way of feeding from the other.
    if bowden(machine) != before {
        on_other_nozzle(filament);
    }
}

/// One value per nozzle, for what the printer's scripts look up by nozzle.
pub fn each_nozzle(machine: &Map<String, Value>) -> Vec<Map<String, Value>> {
    let main = main_extruder(machine);
    (0..nozzles(machine))
        .map(|n| {
            let mut values = machine.clone();
            if n != main {
                on_other_nozzle(&mut values);
            }
            values
        })
        .collect()
}

/// Place of the standard hotend of nozzle `extruder` in the lists of a
/// profile, by its lists of nozzles (`ids`) and hotends (`names`).
fn hotend_at(ids: &[&str], names: &[&str], extruder: usize, kind: &str) -> Option<usize> {
    let id = (extruder + 1).to_string();
    (0..names.len()).find(|&i| names[i] == kind && ids.get(i).is_none_or(|x| *x == id))
}

/// Keeps entry `at` of the lists `per_hotend` picks, which have one entry for
/// each of the `count` hotends (or a multiple of it). Where entry `other`
/// differs, a note keeps both.
fn keep_hotend(
    values: &mut Map<String, Value>,
    count: usize,
    (at, other): (usize, Option<usize>),
    per_hotend: impl Fn(&str) -> bool,
) {
    let mut note = Map::new();
    for (key, value) in values.iter_mut() {
        if let Value::Array(list) = value
            && count > 1
            && !list.is_empty()
            && list.len() % count == 0
            && per_hotend(key)
        {
            let each = list.len() / count;
            let of = |i: usize| list[i * each..(i + 1) * each].to_vec();
            let kept = of(at);
            if let Some(other) = other.map(of).filter(|o| *o != kept) {
                note.insert(
                    key.clone(),
                    Value::Array(vec![kept.clone().into(), other.into()]),
                );
            }
            *list = kept;
        }
    }
    if !note.is_empty() {
        values.insert(
            OTHER_NOZZLE_KEY.to_owned(),
            Value::Object(note).to_string().into(),
        );
    }
}

fn number(values: &Map<String, Value>, key: &str) -> Option<f64> {
    let text = *texts(values, key).first()?;
    text.trim().trim_end_matches('%').parse().ok()
}

/// Names and habits of Bambu Studio that differ from OrcaSlicer's.
fn complete_bambu_machine(values: &mut Map<String, Value>) {
    if let Some(radius) = values.get("extruder_clearance_max_radius").cloned() {
        values.insert("extruder_clearance_radius".to_owned(), radius);
    }
    // Bambu Studio always writes the machine's limits at the top.
    values.insert("emit_machine_limits_to_gcode".to_owned(), "1".into());
}

/// The app has one bed temperature, `hot_plate_temp`. Bambu Lab's printers and
/// some of Anycubic's come with a textured plate, which has its own; on the
/// other Anycubic ones that value is only a leftover from the common profile.
fn use_textured_plate(values: &mut Map<String, Value>) {
    for end in ["", "_initial_layer"] {
        if let Some(t) = values.get(&format!("textured_plate_temp{end}")).cloned() {
            values.insert(format!("hot_plate_temp{end}"), t);
        }
    }
}

/// Fills in what a process leaves out and writes each value the way the app's
/// settings and the engine read it.
fn complete_process(values: &mut Map<String, Value>, bambu: bool) {
    // The current OrcaSlicer's name for the ribs of the prime tower.
    if let Some(wall) = values.remove("wipe_tower_wall_type") {
        let rib = wall.as_str() == Some("rib");
        values.insert(
            "prime_tower_rib_wall".to_owned(),
            if rib { "1" } else { "0" }.into(),
        );
    }
    let ours: &[(&str, &str)] = if bambu { defaults::BAMBU } else { &[] };
    for (key, value) in ours.iter().chain(defaults::ORCA) {
        if !values.contains_key(*key) {
            values.insert((*key).to_owned(), (*value).into());
        }
    }

    // Three Anycubic processes ask for it, from an old OrcaSlicer preset. The
    // engine does not slow down for curled edges yet, and the app has no
    // switch for it that the user could be told about.
    values.insert("slowdown_for_curled_perimeters".to_owned(), "0".into());

    // Percentages of another setting, for the ones the app shows as a plain
    // number. The first layer's speeds are plain numbers written with a "%".
    const PARTS: [(&str, Option<&str>); 8] = [
        ("bridge_acceleration", Some("outer_wall_acceleration")),
        (
            "internal_solid_infill_acceleration",
            Some("default_acceleration"),
        ),
        ("sparse_infill_acceleration", Some("default_acceleration")),
        ("scarf_joint_speed", Some("outer_wall_speed")),
        ("support_interface_speed", Some("support_speed")),
        ("support_object_xy_distance", Some("outer_wall_line_width")),
        ("initial_layer_speed", None),
        ("initial_layer_infill_speed", None),
    ];
    for (key, whole) in PARTS {
        let percent = texts(values, key).first().is_some_and(|s| s.ends_with('%'));
        let Some(n) = number(values, key).filter(|_| percent) else {
            continue;
        };
        let plain = match whole {
            Some(whole) => number(values, whole).unwrap_or(0.0) * n / 100.0,
            None => n,
        };
        // Whole numbers for speeds, hundredths for the distance.
        let plain = (plain * 100.0).round() / 100.0;
        values.insert(key.to_owned(), plain.to_string().into());
    }

    // Zero means the general width.
    let general = texts(values, "line_width").first().map(|s| (*s).to_owned());
    if let Some(general) = general.filter(|w| w != "0") {
        for (key, value) in values.iter_mut() {
            if key.ends_with("_line_width") && value.as_str() == Some("0") {
                *value = general.clone().into();
            }
        }
    }

    let mut swap = |key: &str, from: &[&str], to: &str| {
        if texts(values, key).first().is_some_and(|v| from.contains(v)) {
            values.insert(key.to_owned(), to.into());
        }
    };
    swap("internal_solid_infill_pattern", &["zig-zag"], "rectilinear");
    // "The part's own filament" and "as many as needed".
    for key in [
        "wall_filament",
        "sparse_infill_filament",
        "solid_infill_filament",
    ] {
        swap(key, &["0"], "1");
    }
    swap("tree_support_wall_count", &["-1"], "0");
    swap("prime_tower_brim_width", &["-1"], "3");
    crate::profiles::support_by_itself(values);
}

#[derive(Debug, Deserialize)]
struct Index {
    vendor: String,
    models: Vec<Model>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Model {
    model: String,
    model_id: Option<String>,
    changer: Option<String>,
    plate: String,
    order: u32,
    enclosed: Option<bool>,
}

/// What finding a profile takes; the rest of its line waits.
#[derive(Debug, Deserialize)]
struct Header {
    name: String,
    #[serde(default)]
    inherits: String,
    #[serde(default)]
    include: Vec<String>,
    /// "true" for the ones a person picks, the others are just parents.
    #[serde(default)]
    instantiation: String,
    compatible_printers: Option<Vec<String>>,
}

#[derive(Debug)]
struct Entry {
    header: Header,
    line: String,
    full: OnceLock<Option<Profile>>,
}

impl Entry {
    fn usable(&self) -> bool {
        self.header.instantiation == "true"
    }
}

#[derive(Debug, Default)]
struct List {
    entries: Vec<Entry>,
    by_name: HashMap<String, usize>,
}

impl List {
    fn read(path: &Path) -> Result<Self, ProfileError> {
        let text = std::fs::read_to_string(path).map_err(|source| ProfileError::Io {
            path: path.to_owned(),
            source,
        })?;
        let mut list = Self::default();
        for line in text.lines() {
            let line = line.trim().trim_end_matches(',');
            if !line.starts_with('{') {
                continue;
            }
            let header: Header = serde_json::from_str(line).map_err(|e| ProfileError::Invalid {
                path: path.to_owned(),
                reason: e.to_string(),
            })?;
            list.by_name.insert(header.name.clone(), list.entries.len());
            list.entries.push(Entry {
                header,
                line: line.to_owned(),
                full: OnceLock::new(),
            });
        }
        Ok(list)
    }

    fn entry(&self, name: &str) -> Option<&Entry> {
        self.by_name.get(name).map(|&at| &self.entries[at])
    }

    /// Printers a profile names, itself or through a parent (empty: any).
    fn printers_of<'a>(&'a self, entry: &'a Entry) -> &'a [String] {
        let mut at = Some(entry);
        // A tree deeper than this is a loop in the file.
        for _ in 0..32 {
            let Some(e) = at else { break };
            if let Some(list) = &e.header.compatible_printers {
                return list;
            }
            at = self.entry(&e.header.inherits);
        }
        &[]
    }

    /// Every value of a profile: its parent's, then its templates', then its own.
    fn values(&self, entry: &Entry, depth: usize) -> Result<Map<String, Value>, String> {
        if depth > 32 {
            return Err(format!("{} inherits from itself", entry.header.name));
        }
        let parent = |name: &str| {
            let e = self
                .entry(name)
                .ok_or_else(|| format!("{} needs {name}", entry.header.name))?;
            self.values(e, depth + 1)
        };
        let mut out = match entry.header.inherits.as_str() {
            "" => Map::new(),
            name => parent(name)?,
        };
        const NOT_FROM_TEMPLATES: [&str; 4] = ["name", "type", "from", "instantiation"];
        for name in &entry.header.include {
            let part = parent(name)?;
            out.extend(
                part.into_iter()
                    .filter(|(k, _)| !NOT_FROM_TEMPLATES.contains(&k.as_str())),
            );
        }
        let own: Map<String, Value> =
            serde_json::from_str(&entry.line).map_err(|e| e.to_string())?;
        out.extend(own);
        out.remove("inherits");
        out.remove("include");
        Ok(out)
    }
}

/// One vendor's printers and the presets for them.
#[derive(Debug)]
pub struct Vendor {
    dir: PathBuf,
    index: Index,
    lists: [OnceLock<List>; 3],
}

impl Vendor {
    /// The vendor in `dir`, or `None` when the folder is not a vendor's.
    pub fn open(dir: &Path) -> Result<Option<Self>, ProfileError> {
        let path = dir.join("printers.json");
        if !path.is_file() {
            return Ok(None);
        }
        let text = std::fs::read_to_string(&path).map_err(|source| ProfileError::Io {
            path: path.clone(),
            source,
        })?;
        let index = serde_json::from_str(&text).map_err(|e| ProfileError::Invalid {
            path,
            reason: e.to_string(),
        })?;
        Ok(Some(Self {
            dir: dir.to_owned(),
            index,
            lists: Default::default(),
        }))
    }

    pub fn name(&self) -> &str {
        &self.index.vendor
    }

    fn file(&self, kind: ProfileKind) -> PathBuf {
        self.dir.join(match kind {
            ProfileKind::Machine => "machine.json",
            ProfileKind::Process => "process.json",
            ProfileKind::Filament => "filament.json",
        })
    }

    fn list(&self, kind: ProfileKind) -> &List {
        let slot = KINDS.iter().position(|k| *k == kind).unwrap_or(0);
        self.lists[slot].get_or_init(|| {
            List::read(&self.file(kind)).unwrap_or_else(|e| {
                eprintln!("skipped vendor profiles: {e}");
                List::default()
            })
        })
    }

    fn build<'a>(&'a self, kind: ProfileKind, entry: &'a Entry) -> Option<&'a Profile> {
        let build = || {
            let mut values = self
                .list(kind)
                .values(entry, 0)
                .map_err(|e| eprintln!("skipped vendor profile: {e}"))
                .ok()?;
            self.pick_hotend(kind, entry, &mut values)?;
            match kind {
                ProfileKind::Machine => {
                    self.describe(&mut values);
                    if self.is_bambu() {
                        complete_bambu_machine(&mut values);
                    }
                }
                ProfileKind::Process => complete_process(&mut values, self.is_bambu()),
                ProfileKind::Filament => {
                    if self.is_bambu() || self.prints_on_textured(entry) {
                        use_textured_plate(&mut values);
                    }
                }
            }
            Some(Profile {
                name: entry.header.name.clone(),
                kind,
                path: self.file(kind),
                values,
                user: false,
            })
        };
        entry.full.get_or_init(build).as_ref()
    }

    /// Whether the printers of a filament come with a textured plate, by
    /// their own profile.
    fn prints_on_textured(&self, filament: &Entry) -> bool {
        self.list(ProfileKind::Filament)
            .printers_of(filament)
            .iter()
            .find_map(|p| self.get(ProfileKind::Machine, p))
            .is_some_and(|m| texts(&m.values, "default_bed_type") == ["Textured PEI Plate"])
    }

    /// Written for Bambu Studio, whose settings differ here and there.
    fn is_bambu(&self) -> bool {
        self.index.models.iter().any(|m| m.model_id.is_some())
    }

    /// Bambu Lab lists some values once per nozzle and hotend. The main
    /// nozzle's stay, with a note of what differs on the other one. `None`: a
    /// filament for a special hotend only.
    fn pick_hotend(
        &self,
        kind: ProfileKind,
        entry: &Entry,
        values: &mut Map<String, Value>,
    ) -> Option<()> {
        let (ids, names) = match kind {
            ProfileKind::Machine => ("printer_extruder_id", "printer_extruder_variant"),
            ProfileKind::Process => ("print_extruder_id", "print_extruder_variant"),
            ProfileKind::Filament => ("", "filament_extruder_variant"),
        };
        let extruder = match kind {
            ProfileKind::Machine => main_extruder(values),
            ProfileKind::Process => self
                .list(kind)
                .printers_of(entry)
                .iter()
                .find_map(|p| self.get(ProfileKind::Machine, p))
                .map_or(0, |m| main_extruder(&m.values)),
            ProfileKind::Filament => 0,
        };
        let names_list = texts(values, names);
        let count = names_list.len();
        if count == 0 {
            return Some(());
        }
        let ids_list = texts(values, ids);
        let at = hotend_at(&ids_list, &names_list, extruder, HOTEND)?;
        // A filament has no list of nozzles, only of ways to feed them.
        let other = if kind == ProfileKind::Filament {
            hotend_at(&[], &names_list, 0, BOWDEN)
        } else {
            let other = 1 - extruder.min(1);
            [HOTEND, BOWDEN]
                .iter()
                .find_map(|kind| hotend_at(&ids_list, &names_list, other, kind))
        };
        keep_hotend(values, count, (at, other), |key| {
            key == ids
                || key == names
                || match kind {
                    ProfileKind::Machine => {
                        PER_HOTEND.contains(&key) || key.starts_with("machine_max_")
                    }
                    ProfileKind::Process => {
                        !key.starts_with("compatible_") && key != "post_process"
                    }
                    ProfileKind::Filament => filament_per_hotend(key),
                }
        });
        Some(())
    }

    fn describe(&self, machine: &mut Map<String, Value>) {
        let name = machine.get("printer_model").and_then(Value::as_str);
        let Some(m) = self
            .index
            .models
            .iter()
            .find(|m| Some(m.model.as_str()) == name)
        else {
            return;
        };
        let mut set = |key: &str, value: &str| {
            machine.insert(key.to_owned(), Value::String(value.to_owned()));
        };
        set(VENDOR_KEY, &self.index.vendor);
        set(CHANGER_KEY, m.changer.as_deref().unwrap_or(""));
        set(PLATE_KEY, &m.plate);
        set(ORDER_KEY, &m.order.to_string());
        if let Some(closed) = m.enclosed {
            set(ENCLOSED_KEY, if closed { "1" } else { "0" });
        }
        if let Some(id) = &m.model_id {
            set(MODEL_ID_KEY, id);
        }
    }

    pub fn of_kind(&self, kind: ProfileKind) -> impl Iterator<Item = &Profile> {
        self.list(kind)
            .entries
            .iter()
            .filter(|e| e.usable())
            .filter_map(move |e| self.build(kind, e))
    }

    pub fn get(&self, kind: ProfileKind, name: &str) -> Option<&Profile> {
        let entry = self.list(kind).entry(name).filter(|e| e.usable())?;
        self.build(kind, entry)
    }

    /// The vendor's presets for one of its own printers. One that names no
    /// printer is for all of them.
    pub fn compatible(
        &self,
        kind: ProfileKind,
        machine: &str,
    ) -> impl Iterator<Item = &Profile> + use<'_> {
        let ours = self
            .list(ProfileKind::Machine)
            .entry(machine)
            .is_some_and(Entry::usable);
        let machine = machine.to_owned();
        let list = ours.then(|| self.list(kind));
        list.into_iter()
            .flat_map(|l| l.entries.iter().map(move |e| (l, e)))
            .filter(move |(l, e)| {
                let printers = l.printers_of(e);
                e.usable() && (printers.is_empty() || printers.contains(&machine))
            })
            .filter_map(move |(_, e)| self.build(kind, e))
    }
}

#[cfg(test)]
mod tests {
    use crate::profiles::tests::{bundled, bundled_dir};
    use crate::profiles::{FilamentInfo, MachineInfo, ProfileKind};
    use std::collections::BTreeSet;

    #[test]
    fn every_printer_of_both_vendors_is_there() {
        let lib = bundled();
        let infos: Vec<MachineInfo> = lib
            .of_kind(ProfileKind::Machine)
            .map(|p| MachineInfo::from_profile(p).unwrap())
            .collect();
        let models = |vendor: &str| -> BTreeSet<&str> {
            infos
                .iter()
                .filter(|m| m.vendor == vendor)
                .map(|m| m.model.as_str())
                .collect()
        };
        assert_eq!(models("Bambu Lab").len(), 16);
        assert_eq!(models("Anycubic").len(), 23);
        assert_eq!(infos.iter().filter(|m| m.vendor.is_empty()).count(), 0);

        let named = |name: &str| infos.iter().find(|m| m.name == name).unwrap();
        let mini = named("Bambu Lab A1 mini 0.4 nozzle");
        assert_eq!(mini.bed_size, [180.0, 180.0]);
        assert_eq!(mini.changer.as_deref(), Some("AMS lite"));
        assert!(mini.gcode_3mf && !mini.cloud);
        let vyper = named("Anycubic Vyper 0.4 nozzle");
        assert!(!vyper.multi_material && !vyper.gcode_3mf && !vyper.cloud);
    }

    #[test]
    fn every_printer_has_its_own_presets() {
        let lib = bundled();
        for m in lib.of_kind(ProfileKind::Machine) {
            for (kind, key) in [
                (ProfileKind::Process, "default_print_profile"),
                (ProfileKind::Filament, "default_filament_profile"),
            ] {
                let names: Vec<&str> = lib
                    .compatible(kind, &m.name)
                    .map(|p| p.name.as_str())
                    .collect();
                assert!(!names.is_empty(), "{} has no {kind:?}", m.name);
                let default = m.get_str(key).unwrap_or("");
                if !names.contains(&default) {
                    println!("{}: default {default:?} not in its list", m.name);
                }
            }
        }
        // Another vendor's generic filaments stay out of the Kobra 4.
        assert!(
            lib.compatible(ProfileKind::Filament, "Anycubic Kobra 4 0.4 nozzle")
                .all(|p| !p.compatible_printers().is_empty())
        );
    }

    #[test]
    fn a_profile_gets_its_parents_and_templates() {
        let lib = bundled();
        let a1 = lib
            .get(ProfileKind::Machine, "Bambu Lab A1 0.4 nozzle")
            .unwrap();
        assert!(a1.get_str("machine_start_gcode").unwrap().len() > 1000);
        assert!(a1.values.get("inherits").is_none() && a1.values.get("include").is_none());
        let pla = lib
            .get(ProfileKind::Filament, "Bambu PLA Basic @BBL A1")
            .unwrap();
        let f = FilamentInfo::from_profile(pla);
        assert_eq!((f.material.as_str(), f.nozzle_temp), ("PLA", 220.0));
    }

    #[test]
    fn two_nozzle_printers_use_the_main_one() {
        let lib = bundled();
        let info = |name: &str| {
            MachineInfo::from_profile(lib.get(ProfileKind::Machine, name).unwrap()).unwrap()
        };
        let h2d = info("Bambu Lab H2D 0.4 nozzle");
        assert_eq!(h2d.bed_size, [350.0, 320.0]);
        assert_eq!(h2d.blocked, [[0.0, 0.0, 25.0, 320.0]]);
        let x2d = lib
            .get(ProfileKind::Machine, "Bambu Lab X2D 0.4 nozzle")
            .unwrap();
        // The left nozzle is direct drive; the right one, a bowden, wants 2 mm.
        assert_eq!(x2d.values["retraction_length"], serde_json::json!(["0.8"]));
        assert!(info("Bambu Lab A1 0.4 nozzle").blocked.is_empty());
    }

    #[test]
    fn the_places_a_printer_cannot_reach_are_blocked() {
        let lib = bundled();
        let info = |name: &str| {
            MachineInfo::from_profile(lib.get(ProfileKind::Machine, name).unwrap()).unwrap()
        };
        let cutter = info("Bambu Lab X1 Carbon 0.4 nozzle").blocked;
        assert_eq!(cutter, [[0.0, 0.0, 18.0, 28.0]]);
        assert_eq!(info("Anycubic Kobra 3 0.4 nozzle").blocked.len(), 4);

        let delta = info("Anycubic Predator 0.4 nozzle");
        assert_eq!(delta.bed_size, [370.0, 370.0]);
        assert_eq!(delta.bed_origin, [-185.0, -185.0]);
        let free = |x: f64, y: f64| {
            !delta
                .blocked
                .iter()
                .any(|b| x > b[0] && x < b[2] && y > b[1] && y < b[3])
        };
        assert!(free(185.0, 185.0) && free(185.0, 5.0) && free(60.0, 60.0));
        assert!(!free(20.0, 20.0) && !free(350.0, 350.0) && !free(20.0, 350.0));
    }

    /// Every line of the lists builds, not just what a screen happens to open.
    #[test]
    fn every_vendor_profile_builds() {
        let lib = bundled();
        // 14 of Bambu Lab's filaments need a hotend sold apart.
        for (folder, count) in [("bambu-lab", 2576 - 14), ("anycubic", 414)] {
            let made = [
                ProfileKind::Machine,
                ProfileKind::Process,
                ProfileKind::Filament,
            ]
            .into_iter()
            .flat_map(|k| lib.of_kind(k))
            .filter(|p| p.path.parent() == Some(&bundled_dir().join(folder)))
            .count();
            assert_eq!(made, count, "{folder}");
        }
    }
}
