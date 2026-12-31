//! Printer, process and filament profiles in OrcaSlicer's JSON format.
//!
//! The JSON files are kept as they come from the vendor so the command-line
//! bridge can hand them over untouched. This module reads the few values the
//! app itself needs (bed size, layer height, filament density...) and finds
//! which profiles belong together.

use crate::tuning::{Tunable, tunables};
use crate::vendor::{self, Vendor};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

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
    /// Bed corners in mm, from the front left of its bounding box.
    pub bed_polygon: Vec<[f64; 2]>,
    /// Where the printer's own zero puts that front left (a delta has its
    /// zero in the middle). Only G-code uses it.
    pub bed_origin: [f64; 2],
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
    /// Fastest the head may go (mm/s) and speed up (mm/s²); 0 when the
    /// profile does not say.
    pub max_speed: f64,
    pub max_acceleration: f64,
    /// Feeds several filaments through one nozzle (Anycubic ACE, Bambu AMS).
    pub multi_material: bool,
    /// Brand, as the printer picker groups them ("" for one we don't ship).
    pub vendor: String,
    /// Name of the filament changer made for it, when there is one.
    pub changer: Option<String>,
    /// Boxes of the bed where nothing can print, as `[x0, y0, x1, y1]`: the
    /// corner of the filament cutter, the strip the main nozzle does not
    /// reach, the corners around a round bed.
    pub blocked: Vec<[f64; 4]>,
    /// Prints a `.gcode.3mf` project (Bambu Lab) instead of plain G-code.
    pub gcode_3mf: bool,
    /// Prints what the Anycubic cloud sends. The older ones have no network,
    /// and Bambu Lab's take files only from Bambu Lab's own programs.
    pub cloud: bool,
    /// Nozzles on its head.
    pub nozzles: usize,
    /// Which of them prints when nobody chooses (0 is the left one).
    pub main_nozzle: usize,
    /// What each nozzle reaches, the left one first; empty with only one.
    pub each_nozzle: Vec<NozzleInfo>,
    /// File name of its build plate among the app's bed models.
    pub plate: Option<String>,
    /// Place among the vendor's printers, newest line first.
    pub order: u32,
    /// Closed on all sides, so the air around the part stays warm. None when
    /// nothing says.
    pub enclosed: Option<bool>,
    /// Rockwell hardness of the nozzle; None when nothing says what it is
    /// made of. Fibres and glitter wear down a soft one.
    pub nozzle_hardness: Option<f64>,
    /// One the user saved.
    pub user: bool,
}

/// One of the nozzles of a printer with two.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NozzleInfo {
    /// Like [`MachineInfo::blocked`], when this nozzle prints.
    pub blocked: Vec<[f64; 4]>,
    pub max_height: f64,
    /// Materials its maker keeps out of it, as in `filament_type`.
    pub refuses: Vec<String>,
}

/// The materials the maker keeps out of nozzle `nozzle`.
pub fn nozzle_refuses(machine: &Map<String, Value>, nozzle: usize) -> Vec<String> {
    match machine.get("unprintable_filament_types") {
        Some(Value::Array(list)) => list
            .get(nozzle)
            .and_then(Value::as_str)
            .into_iter()
            .flat_map(|s| s.split(','))
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty())
            .collect(),
        _ => Vec::new(),
    }
}

/// How high nozzle `nozzle` prints; the two of a printer do not match.
pub fn nozzle_height(machine: &Map<String, Value>, nozzle: usize) -> Option<f64> {
    let list = machine.get("extruder_printable_height")?.as_array()?;
    list.get(nozzle)?.as_str()?.trim().parse().ok()
}

/// The box `x0, y0, x1, y1` nozzle `nozzle` reaches, in the printer's own
/// coordinates. `None` with one nozzle, which reaches the whole bed.
pub fn nozzle_reach(machine: &Map<String, Value>, nozzle: usize) -> Option<[f64; 4]> {
    let areas = machine.get("extruder_printable_area")?.as_array()?;
    if areas.len() < 2 {
        return None;
    }
    let reach: Vec<_> = areas
        .get(nozzle)?
        .as_str()?
        .split(',')
        .filter_map(corner)
        .collect();
    (reach.len() > 2).then(|| {
        reach
            .iter()
            .fold([f64::MAX, f64::MAX, f64::MIN, f64::MIN], |b, c| {
                [
                    b[0].min(c[0]),
                    b[1].min(c[1]),
                    b[2].max(c[0]),
                    b[3].max(c[1]),
                ]
            })
    })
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
            .map(|v| corner(v.as_str()?))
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
        let model = p.get_str("printer_model").unwrap_or(&p.name).to_owned();
        let known = |key: &str| p.get_str(key).filter(|s| !s.is_empty()).map(str::to_owned);
        // The Kobra 4's files are Anycubic's own, without our keys.
        let ours = p.values.contains_key(vendor::VENDOR_KEY);
        let anycubic = !ours && model.starts_with("Anycubic ");
        let feeds_many = p.get_str("single_extruder_multi_material") == Some("1");
        let changer = known(vendor::CHANGER_KEY)
            .or_else(|| (anycubic && feeds_many).then(|| "ACE 2 Pro".to_owned()));
        let bed_size = [hi[0] - lo[0], hi[1] - lo[1]];
        let max_height = p
            .get_f64("printable_height")
            .ok_or_else(|| invalid("missing printable_height"))?;
        let nozzles = p
            .values
            .get("extruder_printable_area")
            .and_then(Value::as_array)
            .map_or(1, |a| a.len().max(1));
        let main_nozzle = vendor::main_extruder(&p.values);
        let each_nozzle: Vec<NozzleInfo> = (0..nozzles)
            .filter(|_| nozzles > 1)
            .map(|n| NozzleInfo {
                blocked: blocked_boxes(p, n, &bed_polygon, lo, hi),
                max_height: nozzle_height(&p.values, n).map_or(max_height, |h| h.min(max_height)),
                refuses: nozzle_refuses(&p.values, n),
            })
            .collect();
        let brand = known(vendor::VENDOR_KEY)
            .or_else(|| anycubic.then(|| "Anycubic".to_owned()))
            .unwrap_or_default();
        Ok(Self {
            name: p.name.clone(),
            blocked: blocked_boxes(p, main_nozzle, &bed_polygon, lo, hi),
            multi_material: changer.is_some() || (!ours && feeds_many),
            cloud: brand == "Anycubic" && p.get_str("gcode_flavor") == Some("klipper"),
            vendor: brand,
            changer,
            gcode_3mf: p.values.contains_key(vendor::MODEL_ID_KEY),
            nozzles,
            main_nozzle,
            plate: known(vendor::PLATE_KEY),
            order: known(vendor::ORDER_KEY)
                .and_then(|s| s.parse().ok())
                .unwrap_or(0),
            enclosed: enclosed(p),
            nozzle_hardness: nozzle_hardness(p),
            model,
            bed_size,
            bed_polygon: bed_polygon
                .iter()
                .map(|c| [c[0] - lo[0], c[1] - lo[1]])
                .collect(),
            bed_origin: lo,
            max_height: each_nozzle
                .get(main_nozzle)
                .map_or(max_height, |n| n.max_height),
            each_nozzle,
            nozzle_diameter: p
                .get_f64("nozzle_diameter")
                .ok_or_else(|| invalid("missing nozzle_diameter"))?,
            min_layer_height: p.get_f64("min_layer_height").unwrap_or(0.07),
            max_layer_height: p.get_f64("max_layer_height").unwrap_or(0.3),
            head_radius: p.get_f64("extruder_clearance_radius").unwrap_or(40.0),
            head_height: p
                .get_f64("extruder_clearance_height_to_rod")
                .unwrap_or(40.0),
            max_speed: slower_axis(p, "machine_max_speed"),
            max_acceleration: slower_axis(p, "machine_max_acceleration"),
            user: p.user,
        })
    }
}

/// Whether the printer is closed: what its maker's list says, else what its
/// frame tells. A bed that moves back and forth has no walls around it.
fn enclosed(p: &Profile) -> Option<bool> {
    match p.get_str(vendor::ENCLOSED_KEY) {
        Some("1") => return Some(true),
        Some("0") => return Some(false),
        _ => {}
    }
    match p.get_str("printer_structure") {
        Some("i3" | "delta") => Some(false),
        _ => (p.get_f64("support_chamber_temp_control") == Some(1.0)).then_some(true),
    }
}

/// From the profile's number, else from what the nozzle is made of.
fn nozzle_hardness(p: &Profile) -> Option<f64> {
    p.get_f64("nozzle_hrc")
        .filter(|h| *h > 0.0)
        .or_else(|| match p.get_str("nozzle_type")? {
            "hardened_steel" => Some(55.0),
            "stainless_steel" => Some(20.0),
            "tungsten_carbide" => Some(85.0),
            "brass" => Some(2.0),
            _ => None,
        })
}

/// The limit both X and Y take.
fn slower_axis(p: &Profile, key: &str) -> f64 {
    let axis = |a: &str| p.get_f64(&format!("{key}_{a}")).unwrap_or(0.0);
    axis("x").min(axis("y"))
}

/// A corner written "250x0". Some files have a space around it.
fn corner(text: &str) -> Option<[f64; 2]> {
    let (x, y) = text.split_once('x')?;
    Some([x.trim().parse().ok()?, y.trim().parse().ok()?])
}

fn corners(list: &[Value]) -> Vec<[f64; 2]> {
    list.iter().filter_map(|v| corner(v.as_str()?)).collect()
}

/// The strips of the bed `lo..hi` outside the box `x0, y0, x1, y1`.
fn strips_around(lo: [f64; 2], hi: [f64; 2], keep: [f64; 4]) -> Vec<[f64; 4]> {
    [
        [lo[0], lo[1], keep[0], hi[1]],
        [keep[2], lo[1], hi[0], hi[1]],
        [lo[0], lo[1], hi[0], keep[1]],
        [lo[0], keep[3], hi[0], hi[1]],
    ]
    .into_iter()
    .filter(|b| b[2] - b[0] > 1e-6 && b[3] - b[1] > 1e-6)
    .collect()
}

fn blocked_boxes(
    p: &Profile,
    nozzle: usize,
    bed: &[[f64; 2]],
    lo: [f64; 2],
    hi: [f64; 2],
) -> Vec<[f64; 4]> {
    let list = |key: &str| p.values.get(key).and_then(Value::as_array);
    let mut out = Vec::new();

    let excluded = corners(list("bed_exclude_area").map_or(&[][..], Vec::as_slice));
    let range = |values: &mut dyn Iterator<Item = f64>| {
        values.fold((f64::MAX, f64::MIN), |(a, b), v| (a.min(v), b.max(v)))
    };
    match excluded.len() {
        0..=3 => {}
        4 => {
            let (x0, x1) = range(&mut excluded.iter().map(|c| c[0]));
            let (y0, y1) = range(&mut excluded.iter().map(|c| c[1]));
            out.push([x0, y0, x1, y1]);
        }
        // A frame along the edges: what is inside its inner corners prints.
        _ => {
            let inner = |i: usize| {
                let (a, b) = range(
                    &mut excluded
                        .iter()
                        .map(|c| c[i])
                        .filter(|v| *v > lo[i] && *v < hi[i]),
                );
                if a < b { (a, b) } else { (lo[i], hi[i]) }
            };
            let ((x0, x1), (y0, y1)) = (inner(0), inner(1));
            out.extend(strips_around(lo, hi, [x0, y0, x1, y1]));
        }
    }

    // On a printer with two nozzles, what this one does not reach.
    if let Some(reach) = nozzle_reach(&p.values, nozzle) {
        out.extend(strips_around(lo, hi, reach));
    }

    // A round bed: steps that follow the circle in each corner.
    if bed.len() > 8 {
        const STEPS: usize = 16;
        let (cx, cy, r) = (
            (lo[0] + hi[0]) / 2.0,
            (lo[1] + hi[1]) / 2.0,
            (hi[0] - lo[0]) / 2.0,
        );
        for i in 0..STEPS {
            let from = r * (i as f64) / STEPS as f64;
            let to = r * (i + 1) as f64 / STEPS as f64;
            let y = (r * r - from * from).sqrt();
            for (x0, x1) in [(cx - to, cx - from), (cx + from, cx + to)] {
                if hi[1] - (cy + y) > 1e-6 {
                    out.push([x0, cy + y, x1, hi[1]]);
                    out.push([x0, lo[1], x1, cy - y]);
                }
            }
        }
    }
    out.iter()
        .map(|b| [b[0] - lo[0], b[1] - lo[1], b[2] - lo[0], b[3] - lo[1]])
        .collect()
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
    /// Coldest and hottest the maker says it prints at; `None` when the profile does not tell.
    pub nozzle_range: Option<[f64; 2]>,
    pub bed_temp: f64,
    /// Rockwell hardness the nozzle needs; 0 when any will do.
    pub needs_hardness: f64,
    /// Made to hold parts up and let go of them.
    pub for_supports: bool,
    /// What a print may change in it, and how far. Depends on the printer:
    /// empty until [`Self::for_machine`].
    pub tunables: BTreeMap<String, Tunable>,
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
            nozzle_range: p
                .get_f64("nozzle_temperature_range_low")
                .zip(p.get_f64("nozzle_temperature_range_high"))
                .filter(|(low, high)| *low > 0.0 && low < high)
                .map(|(low, high)| [low, high]),
            bed_temp: p.get_f64("hot_plate_temp").unwrap_or(0.0),
            needs_hardness: p.get_f64("required_nozzle_HRC").unwrap_or(0.0),
            for_supports: p.get_str("filament_is_support") == Some("1"),
            tunables: BTreeMap::new(),
            user: p.user,
        }
    }

    /// The same, with what this printer lets a print change.
    pub fn for_machine(p: &Profile, machine: &Profile) -> Self {
        let mut values = p.values.clone();
        use_nozzle_values(&mut values, &machine.values);
        Self {
            tunables: tunables(&values, &machine.values),
            ..Self::from_profile(p)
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
    /// The Kobra 4's and the user's, sorted by name.
    profiles: Vec<Profile>,
    vendors: Vec<Arc<Vendor>>,
}

/// The makers' presets come with supports off, and whoever forgets to turn them
/// on prints in the air. Ours start on automatic: the engine looks at the part
/// and puts them only where it would fall, or nowhere.
pub(crate) fn support_by_itself(values: &mut Map<String, Value>) {
    if values.get("enable_support").and_then(Value::as_str) == Some("1") {
        return;
    }
    for key in ["enable_support", "brixell_support_auto"] {
        values.insert(key.to_owned(), "1".into());
    }
}

impl ProfileLibrary {
    /// Loads every `*.json` under `dir`, recursively. A folder with a
    /// `printers.json` is a vendor's, read as it is needed.
    pub fn load_dir(dir: &Path) -> Result<Self, ProfileError> {
        let mut lib = Self::default();
        lib.load_into(dir)?;
        lib.profiles.sort_by(|a, b| a.name.cmp(&b.name));
        lib.vendors.sort_by_key(|a| a.name().to_lowercase());
        Ok(lib)
    }

    fn load_into(&mut self, dir: &Path) -> Result<(), ProfileError> {
        let io = |source| ProfileError::Io {
            path: dir.to_owned(),
            source,
        };
        if let Some(vendor) = Vendor::open(dir)? {
            self.vendors.push(Arc::new(vendor));
            return Ok(());
        }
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
                if let Some(mut p) = Profile::from_json(&path, &text)? {
                    if p.kind == ProfileKind::Process {
                        support_by_itself(&mut p.values);
                    }
                    self.profiles.push(p);
                }
            }
        }
        Ok(())
    }

    /// The user's own profiles, of every kind.
    pub fn of_user(&self) -> impl Iterator<Item = &Profile> {
        self.profiles.iter().filter(|p| p.user)
    }

    /// Every profile of a kind. For processes and filaments prefer
    /// `compatible`: this one puts together thousands.
    pub fn of_kind(&self, kind: ProfileKind) -> impl Iterator<Item = &Profile> {
        self.profiles
            .iter()
            .filter(move |p| p.kind == kind)
            .chain(self.vendors.iter().flat_map(move |v| v.of_kind(kind)))
    }

    pub fn get(&self, kind: ProfileKind, name: &str) -> Result<&Profile, ProfileError> {
        self.profiles
            .iter()
            .find(|p| p.kind == kind && p.name == name)
            .or_else(|| self.vendors.iter().find_map(|v| v.get(kind, name)))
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
        let shipped = base.clone().unwrap_or_else(|| machine.clone());
        self.profiles
            .iter()
            .filter(move |p| {
                p.kind == kind
                    && (p.is_compatible_with(&machine)
                        || base.as_deref().is_some_and(|b| p.is_compatible_with(b)))
            })
            .chain(
                self.vendors
                    .iter()
                    .flat_map(move |v| v.compatible(kind, &shipped)),
            )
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

        assert_eq!(lib.compatible(ProfileKind::Process, KOBRA4).count(), 16);
        let pla = lib
            .get(
                ProfileKind::Filament,
                "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle",
            )
            .unwrap();
        let f = FilamentInfo::from_profile(pla);
        assert_eq!(f.material, "PLA");
        assert!(f.density > 1.0 && f.density < 1.5);
        assert_eq!(info.enclosed, Some(false));
        assert_eq!(info.nozzle_hardness, Some(55.0));
    }

    #[test]
    fn every_printer_says_whether_it_is_closed() {
        let lib = bundled();
        for p in lib.of_kind(ProfileKind::Machine) {
            let info = MachineInfo::from_profile(p).unwrap();
            assert!(info.enclosed.is_some(), "{} does not say", p.name);
        }
        let closed = |name: &str| {
            MachineInfo::from_profile(lib.get(ProfileKind::Machine, name).unwrap())
                .unwrap()
                .enclosed
        };
        assert_eq!(closed("Bambu Lab P1S 0.4 nozzle"), Some(true));
        assert_eq!(closed("Bambu Lab P1P 0.4 nozzle"), Some(false));
        assert_eq!(closed("Anycubic Kobra S1 0.4 nozzle"), Some(true));
        assert_eq!(closed("Anycubic Vyper 0.4 nozzle"), Some(false));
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
            .filter(|p| p.name.contains("Recommended") || p.name.contains("Extreme"))
            .collect();
        assert_eq!(recommended.len(), 7);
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
