//! The values the printers' custom G-code can ask for.
//!
//! A template may use any setting of the profiles, plus numbers only the
//! slicer knows: the size of the first layer, the filament a change goes to,
//! how much to flush. The names are the ones OrcaSlicer and Bambu Studio give
//! them, since the makers' profiles are written for those.

use crate::config::Config;
use crate::gcode::trim;
use crate::template;
use brixell_core::engine::SliceJob;
use serde_json::{Map, Value};
use std::collections::HashMap;

/// Hotend number in Bambu Lab's commands when the printer picks it itself.
const ANY_HOTEND: &str = "-1";
/// Bambu Lab printers flush in at most four goes of about this much, mm³.
const MAX_FLUSHES: usize = 4;
const FLUSH_AT_ONCE: f64 = 135.0;

/// Settings the scripts read that some presets do not have.
const LEFT_OUT: &[(&str, &str)] = &[
    ("additional_cooling_fan_speed", "0"),
    ("fins_extrude_safe_temp", "0"),
];

/// Printer settings the scripts look up by nozzle, not by filament.
const BY_NOZZLE: &[&str] = &[
    "hotend_cooling_rate",
    "hotend_cooling_rate_on_rack",
    "hotend_heating_rate",
    "nozzle_volume",
    "retract_length_toolchange",
];

/// What is known about the whole print when its text is written.
pub struct Facts<'a> {
    /// Filaments that print, as slots from 0.
    pub used: &'a [u8],
    pub first_tool: u8,
    /// The first filament of each nozzle, the left one first.
    pub first_of: Vec<Option<u8>>,
    /// Front-left and back-right corners of the first layer, tower included.
    pub first_layer: ((f64, f64), (f64, f64)),
    /// The same without the tower.
    pub parts: ((f64, f64), (f64, f64)),
    pub tower: Option<((f64, f64), (f64, f64))>,
    pub max_z: f64,
    pub layers: usize,
}

/// Where in the print a template stands.
#[derive(Default)]
pub struct Moment {
    /// Filament loaded, slot from 0.
    pub tool: u8,
    /// Layer from 0, its height and the highest one printed so far.
    pub layer: Option<(usize, f64, f64)>,
    extra: HashMap<&'static str, String>,
}

impl Moment {
    pub fn new(tool: u8, layer: Option<(usize, f64, f64)>) -> Self {
        Self {
            tool,
            layer,
            extra: HashMap::new(),
        }
    }
}

/// One filament change.
pub struct Change {
    pub from: u8,
    pub to: u8,
    /// Filament to flush, mm.
    pub purge: f64,
    pub at: (f64, f64, f64),
    /// Changes so far, this one included.
    pub count: usize,
}

pub struct Vars<'a> {
    job: &'a SliceJob,
    cfgs: &'a [Config],
    /// The settings with each filament in its nozzle, and the printer's for
    /// each nozzle. Empty with a single one, where the job's own do.
    own: Vec<SliceJob>,
    nozzles: Vec<Map<String, Value>>,
    first_tool: u8,
    /// One value for the print; a list is indexed by what the name says.
    print: HashMap<&'static str, Vec<String>>,
    /// One value per filament.
    filament: HashMap<&'static str, Vec<String>>,
}

fn flag(on: bool) -> String {
    if on { "1" } else { "0" }.to_owned()
}

/// The first item of a profile value, as text.
fn item(v: &Value, index: usize) -> Option<String> {
    match v {
        Value::Array(items) => match items.get(index).or(items.first())? {
            Value::Array(_) => None,
            one => item(one, 0),
        },
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(flag(*b)),
        _ => None,
    }
}

/// `["0x0", "18x0"]` as points.
fn points(v: Option<&Value>) -> Vec<(f64, f64)> {
    v.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter_map(|p| p.split_once('x'))
        .filter_map(|(x, y)| Some((x.trim().parse().ok()?, y.trim().parse().ok()?)))
        .collect()
}

impl<'a> Vars<'a> {
    pub fn new(job: &'a SliceJob, cfgs: &'a [Config], facts: &Facts) -> Self {
        let mut v = Self {
            job,
            cfgs,
            own: Vec::new(),
            nozzles: Vec::new(),
            first_tool: facts.first_tool,
            print: HashMap::new(),
            filament: HashMap::new(),
        };
        if cfgs[0].extruders > 1 {
            let own = |f| crate::objects::settings_only(job, f);
            v.own = job.filaments.iter().map(own).collect();
            v.nozzles = brixell_core::vendor::each_nozzle(&job.machine);
        }
        v.of_filaments();
        v.of_print(facts);
        v
    }

    fn cfg(&self) -> &'a Config {
        &self.cfgs[usize::from(self.first_tool).min(self.cfgs.len() - 1)]
    }

    /// A number of filament `slot`, of the print or of the printer.
    fn number(&self, name: &str, slot: usize) -> Option<f64> {
        self.setting(name, Some(slot), slot)?
            .trim()
            .trim_end_matches('%')
            .parse()
            .ok()
    }

    fn of_filaments(&mut self) {
        let per = |f: &dyn Fn(usize, &Config) -> String| -> Vec<String> {
            self.cfgs.iter().enumerate().map(|(i, c)| f(i, c)).collect()
        };
        let first_nozzle = per(&|_, c| trim(c.first_layer_nozzle_temp, 0));
        let nozzle = per(&|_, c| trim(c.nozzle_temp, 0));
        let first_bed = per(&|_, c| trim(c.first_layer_bed_temp, 0));
        let mut all = vec![
            ("bed_temperature", per(&|_, c| trim(c.bed_temp, 0))),
            ("temperature", nozzle.clone()),
            ("nozzle_temperature", nozzle),
            ("first_layer_temperature", first_nozzle.clone()),
            ("nozzle_temperature_initial_layer", first_nozzle),
            ("first_layer_bed_temperature", first_bed.clone()),
            ("bed_temperature_initial_layer", first_bed),
            ("filament_type", per(&|_, c| c.filament_type.clone())),
            ("filament_map", per(&|_, c| (c.nozzle_at + 1).to_string())),
            (
                "filament_ids",
                per(&|i, _| self.setting("filament_id", Some(i), i).unwrap_or_default()),
            ),
            (
                "during_print_exhaust_fan_speed_num",
                per(&|i, _| {
                    let share = self
                        .number("during_print_exhaust_fan_speed", i)
                        .unwrap_or(0.0);
                    trim((share / 100.0 * 255.0).trunc(), 0)
                }),
            ),
            (
                "flush_volumetric_speeds",
                per(&|i, c| {
                    let own = self.number("filament_flush_volumetric_speed", i);
                    trim(own.filter(|v| *v > 0.0).unwrap_or(c.max_volumetric), 4)
                }),
            ),
            (
                "flush_temperatures",
                per(&|i, c| {
                    let own = self.number("filament_flush_temp", i);
                    let high = self.number("nozzle_temperature_range_high", i);
                    let t = own.filter(|v| *v > 0.0).or(high);
                    trim(t.unwrap_or(c.nozzle_temp), 0)
                }),
            ),
        ];
        self.filament.extend(all.drain(..));
    }

    fn of_print(&mut self, facts: &Facts) {
        let cfg = self.cfg();
        let (ox, oy) = cfg.origin;
        let point = |p: (f64, f64)| vec![trim(p.0 + ox, 3), trim(p.1 + oy, 3)];
        let size =
            |b: ((f64, f64), (f64, f64))| vec![trim(b.1.0 - b.0.0, 3), trim(b.1.1 - b.0.1, 3)];
        let one = |s: String| vec![s];
        let used = |f: &dyn Fn(usize) -> f64, pick: fn(f64, f64) -> f64, from: f64| {
            facts
                .used
                .iter()
                .map(|&t| f(usize::from(t)))
                .fold(from, pick)
        };
        let of = |name: &'static str, missing: f64| {
            move |v: &Self, slot: usize| v.number(name, slot).unwrap_or(missing)
        };
        let chamber = {
            let get = of("chamber_temperatures", 0.0);
            used(&|t| get(self, t), f64::max, 0.0)
        };
        let vitrification = {
            let get = of("temperature_vitrification", 100.0);
            used(&|t| get(self, t), f64::min, f64::MAX)
        };
        let aux_fan = {
            let get = of("additional_cooling_fan_speed", 0.0);
            used(&|t| get(self, t), f64::max, 0.0)
        };
        let maker = |t: &u8| {
            let t = usize::from(*t);
            self.setting("filament_vendor", Some(t), t)
        };
        let bambu_only = facts
            .used
            .iter()
            .all(|t| maker(t).as_deref() == Some("Bambu Lab"));
        let tpu = facts
            .used
            .iter()
            .any(|&t| self.cfgs[usize::from(t)].filament_type == "TPU");
        let first = facts.first_tool.to_string();
        // Bambu Lab's scripts ask for the first filament of each nozzle, by
        // its place on the head.
        let place = self.place(facts.first_tool);
        let nozzles = cfg.extruders.max(place + 1);
        let mut by_nozzle = vec!["-1".to_owned(); nozzles];
        for t in facts.first_of.iter().flatten() {
            if let Some(slot) = by_nozzle.get_mut(self.place(*t)) {
                *slot = t.to_string();
            }
        }
        by_nozzle[place].clone_from(&first);
        let centre = (
            (facts.parts.0.0 + facts.parts.1.0) / 2.0,
            (facts.parts.0.1 + facts.parts.1.1) / 2.0,
        );
        // Beside the tower, on the side with more bed.
        let beside = facts.tower.map(|(lo, hi)| {
            let mid = (cfg.bed_min.0 + cfg.bed_max.0) / 2.0;
            let x = if (lo.0 + hi.0) / 2.0 < mid {
                hi.0 + 2.0
            } else {
                lo.0 - 2.0
            };
            (x.clamp(cfg.bed_min.0, cfg.bed_max.0), (lo.1 + hi.1) / 2.0)
        });
        let wall = {
            let area = Config::line_area(cfg.outer_wall_width, cfg.layer_height);
            let flow = cfg.outer_wall_speed * area;
            if cfg.max_volumetric > 0.0 {
                flow.min(cfg.max_volumetric)
            } else {
                flow
            }
        };
        let nozzle = trim(cfg.nozzle, 3);
        let setting = |name: &str, or: &str| {
            let t = usize::from(facts.first_tool);
            self.setting(name, None, t).unwrap_or_else(|| or.to_owned())
        };
        let all = vec![
            ("initial_tool", one(first.clone())),
            ("initial_extruder", one(first.clone())),
            ("initial_filament_id", one(first.clone())),
            ("initial_no_support_tool", one(first.clone())),
            ("initial_no_support_extruder", one(first.clone())),
            ("initial_no_support_filament_id", one(first)),
            ("first_filaments", by_nozzle.clone()),
            ("first_tools", by_nozzle.clone()),
            ("first_non_support_tools", by_nozzle.clone()),
            ("first_non_support_filaments", by_nozzle),
            ("first_non_support_hotend", vec![ANY_HOTEND.into(); nozzles]),
            ("initial_hotend", one(ANY_HOTEND.into())),
            ("initial_no_support_hotend", one(ANY_HOTEND.into())),
            ("current_hotend", one(ANY_HOTEND.into())),
            ("next_hotend", one(ANY_HOTEND.into())),
            ("initial_nozzle_id", one("0".into())),
            ("initial_no_support_nozzle_id", one("0".into())),
            ("current_nozzle_id", one("0".into())),
            ("next_nozzle_id", one("0".into())),
            ("nozzle_diameter_at_nozzle_id", one(nozzle)),
            ("nozzle_volume_types", one("Standard".into())),
            ("most_used_physical_extruder_id", one(place.to_string())),
            (
                "curr_bed_type",
                one(setting("curr_bed_type", "Textured PEI Plate")),
            ),
            (
                "bed_temperature_initial_layer_single",
                one(trim(cfg.first_layer_bed_temp, 0)),
            ),
            ("chamber_temperature", one(trim(chamber, 0))),
            ("overall_chamber_temperature", one(trim(chamber, 0))),
            (
                "min_vitrification_temperature",
                one(trim(vitrification.min(1000.0), 0)),
            ),
            ("max_additional_fan", one(trim(aux_fan, 0))),
            ("is_all_bbl_filament", one(flag(bambu_only))),
            ("has_tpu_in_first_layer", one(flag(tpu))),
            ("outer_wall_volumetric_speed", one(trim(wall, 4))),
            ("print_bed_min", point(cfg.bed_min)),
            ("print_bed_max", point(cfg.bed_max)),
            ("print_bed_size", size((cfg.bed_min, cfg.bed_max))),
            ("first_layer_print_min", point(facts.first_layer.0)),
            ("first_layer_print_max", point(facts.first_layer.1)),
            ("first_layer_print_size", size(facts.first_layer)),
            ("first_layer_center_no_wipe_tower", point(centre)),
            ("first_layer_height", one(trim(cfg.first_layer_height, 3))),
            (
                "initial_layer_print_height",
                one(trim(cfg.first_layer_height, 3)),
            ),
            ("max_layer_z", one(trim(facts.max_z, 3))),
            ("max_print_z", one(trim(facts.max_z.ceil(), 0))),
            ("max_print_height", one(trim(cfg.max_height, 0))),
            ("total_layer_count", one(facts.layers.to_string())),
            ("z_offset", one("0".into())),
            ("has_wipe_tower", one(flag(facts.tower.is_some()))),
            (
                "wipe_tower_center_pos_valid",
                one(flag(facts.tower.is_some())),
            ),
            (
                "wipe_tower_center_pos_x",
                one(trim(beside.map_or(0.0, |p| p.0 + ox), 3)),
            ),
            (
                "wipe_tower_center_pos_y",
                one(trim(beside.map_or(0.0, |p| p.1 + oy), 3)),
            ),
            (
                "in_head_wrap_detect_zone",
                one(flag(self.in_wrap_zone(facts))),
            ),
            // Only for a one-layer print that covers the whole bed.
            ("hold_chamber_temp_for_flat_print", one("0".into())),
            // The camera takes its picture wherever the head is.
            ("has_timelapse_safe_pos", one("0".into())),
            ("timelapse_pos_x", one("0".into())),
            ("timelapse_pos_y", one("0".into())),
            ("timelapse_inline_photo", one("0".into())),
            ("farthest_point_timelapse_enabled", one("0".into())),
            ("clear_to_x0", one("0".into())),
            // No limit worked out from the weight on the bed.
            ("curr_y_acceleration_limit", one("-1".into())),
        ];
        self.print.extend(all);
        let way = self.way_to_the_bin(facts);
        for (name, v) in [
            ("travel_point_1_x", way[0].0),
            ("travel_point_1_y", way[0].1),
            ("travel_point_2_x", way[1].0),
            ("travel_point_2_y", way[1].1),
            ("travel_point_3_x", way[2].0),
            ("travel_point_3_y", way[2].1),
        ] {
            self.print.insert(name, vec![trim(v, 3)]);
        }
    }

    /// Where on the head the nozzle of filament `tool` sits, as Bambu Lab's
    /// firmware counts: 0 on the right.
    fn place(&self, tool: u8) -> usize {
        let at = self.cfgs[usize::from(tool).min(self.cfgs.len() - 1)].nozzle_at;
        let map = self.job.machine.get("physical_extruder_map");
        map.and_then(|v| item(v, at))
            .and_then(|s| s.trim().parse().ok())
            .unwrap_or(0)
    }

    /// The X1 and P1 cut the filament at the front left and drop it at the
    /// back. Three points that lead there down a column with nothing printed
    /// in it, as near the bin as there is one.
    fn way_to_the_bin(&self, facts: &Facts) -> [(f64, f64); 3] {
        const CUTTER_X: f64 = 30.0;
        const BIN: (f64, f64) = (54.0, 245.0);
        const RIGHT: f64 = 255.0;
        const ROOM: f64 = 2.0;
        let corner = points(self.job.machine.get("bed_exclude_area"));
        // Only the printers with a cutter in the corner name it.
        let [_, _, corner, _] = corner[..] else {
            return [(BIN.0, 0.0), (BIN.0, 0.0), BIN];
        };
        let front = corner.1 + ROOM;
        let parts = self.job.objects.iter().filter_map(|o| {
            let b = o.mesh.bounds()?;
            Some((f64::from(b.min.x), f64::from(b.max.x), f64::from(b.min.y)))
        });
        let mut taken: Vec<_> = parts
            .chain(facts.tower.map(|(lo, hi)| (lo.0, hi.0, lo.1)))
            .collect();
        taken.sort_by(|a, b| a.0.total_cmp(&b.0));
        // A part beside the cutter keeps the head from leaving to the left.
        let left_shut = taken.iter().any(|t| t.0 < CUTTER_X && t.2 < front);
        let mut free = Vec::new();
        let mut from = 0.0f64;
        for (lo, hi, _) in taken {
            if lo - ROOM > from {
                free.push((from, lo - ROOM));
            }
            from = from.max(hi + ROOM);
        }
        free.push((from.min(RIGHT), RIGHT));
        let x = free
            .into_iter()
            .filter(|(_, to)| !left_shut || *to >= CUTTER_X)
            .map(|(from, to)| BIN.0.clamp(from, to))
            .min_by(|a, b| (a - BIN.0).abs().total_cmp(&(b - BIN.0).abs()))
            .unwrap_or(RIGHT);
        if x < CUTTER_X {
            [(CUTTER_X, front), (x, front), (x, BIN.1)]
        } else {
            [(x, 0.0), (x, 0.0), (x, BIN.1)]
        }
    }

    /// Whether something prints where the A1's head looks for a wrapped
    /// nozzle, judged by the box around everything (staying away is safe).
    fn in_wrap_zone(&self, facts: &Facts) -> bool {
        let zone = points(self.job.machine.get("head_wrap_detect_zone"));
        if zone.len() < 3 {
            return false;
        }
        let edge = |f: fn(f64, f64) -> f64, from: f64, y: bool| {
            zone.iter().map(|p| if y { p.1 } else { p.0 }).fold(from, f)
        };
        let (x0, x1) = (
            edge(f64::min, f64::MAX, false),
            edge(f64::max, f64::MIN, false),
        );
        let (y0, y1) = (
            edge(f64::min, f64::MAX, true),
            edge(f64::max, f64::MIN, true),
        );
        [facts.first_layer, facts.parts]
            .iter()
            .any(|(lo, hi)| lo.0 < x1 && hi.0 > x0 && lo.1 < y1 && hi.1 > y0)
    }

    /// A value as the profiles have it, `slot` being the filament meant when
    /// there is no index.
    fn setting(&self, name: &str, index: Option<usize>, slot: usize) -> Option<String> {
        if BY_NOZZLE.contains(&name) && !self.nozzles.is_empty() {
            let own = self.cfgs[slot.min(self.cfgs.len() - 1)].nozzle_at;
            let machine = self.nozzles.get(index.unwrap_or(own));
            return item(machine?.get(name)?, 0);
        }
        // `nozzle_temperature[1]`: the value of the plate's second filament.
        let at = index.unwrap_or(slot);
        let filament = |at: usize| match self.own.get(at) {
            Some(own) => own.filaments.first(),
            None => self.job.filaments.get(at),
        };
        let job = self.own.get(at).unwrap_or(self.job);
        filament(at)
            .into_iter()
            .chain(filament(0))
            .find_map(|f| f.get(name))
            .and_then(|v| item(v, 0))
            .or_else(|| {
                [&job.process, &job.machine]
                    .into_iter()
                    .find_map(|m| m.get(name))
                    .and_then(|v| item(v, index.unwrap_or(0)))
            })
    }

    fn get(&self, name: &str, index: Option<usize>, now: &Moment) -> Option<String> {
        if let Some(v) = now.extra.get(name) {
            return Some(v.clone());
        }
        let tool = usize::from(now.tool);
        if let Some((n, z, top)) = now.layer {
            match name {
                "layer_num" => return Some(n.to_string()),
                "layer_z" => return Some(trim(z, 3)),
                "max_layer_z" => return Some(trim(top, 3)),
                _ => {}
            }
        }
        if let "current_extruder" | "current_filament_id" = name {
            return Some(now.tool.to_string());
        }
        if name == "curr_physical_extruder_id" {
            return Some(self.place(now.tool).to_string());
        }
        // Settings per filament, also written without the "s" for the loaded one.
        for (one, list) in [
            (
                "retraction_distance_when_cut",
                "retraction_distances_when_cut",
            ),
            ("long_retraction_when_cut", "long_retractions_when_cut"),
            (
                "retraction_distance_when_ec",
                "retraction_distances_when_ec",
            ),
            ("long_retraction_when_ec", "long_retractions_when_ec"),
        ] {
            if name == one && self.setting(name, None, tool).is_none() {
                return self.setting(list, None, tool);
            }
        }
        if let Some(list) = self.filament.get(name) {
            return list.get(index.unwrap_or(tool)).or(list.first()).cloned();
        }
        if let Some(list) = self.print.get(name) {
            return list.get(index.unwrap_or(0)).or(list.first()).cloned();
        }
        if name == "filament_cooling_before_tower"
            && (!self.has_tower() || now.layer.is_none_or(|l| l.0 == 0))
        {
            return Some("0".into());
        }
        self.setting(name, index, tool).or_else(|| {
            // What the makers' slicers assume when a preset leaves it out.
            let found = LEFT_OUT.iter().find(|(key, _)| *key == name)?;
            Some(found.1.to_owned())
        })
    }

    fn has_tower(&self) -> bool {
        self.print
            .get("has_wipe_tower")
            .is_some_and(|v| v[0] == "1")
    }

    pub fn fill(&self, text: &str, now: &Moment) -> Result<String, String> {
        template::expand(text, &|name: &str, index: Option<usize>| {
            self.get(name, index, now)
        })
    }

    /// The printer's filament change script for one change.
    pub fn change(&self, text: &str, change: &Change, mut now: Moment) -> Result<String, String> {
        let (from, to) = (usize::from(change.from), usize::from(change.to));
        let (old, new) = (&self.cfgs[from], &self.cfgs[to]);
        now.tool = change.to;
        let first = now.layer.is_none_or(|l| l.0 == 0);
        let temp = |c: &Config| {
            trim(
                if first {
                    c.first_layer_nozzle_temp
                } else {
                    c.nozzle_temp
                },
                0,
            )
        };
        let area = |c: &Config| std::f64::consts::PI * (c.filament_diameter / 2.0).powi(2);
        let feed = |c: &Config| {
            let f = (60.0 * c.max_volumetric / area(c)).trunc();
            trim(if f > 0.0 { f } else { 100.0 }, 0)
        };
        let text_of = |name: &str, slot: usize| {
            self.setting(name, Some(slot), slot)
                .unwrap_or_else(|| "0".into())
        };
        let (ox, oy) = new.origin;
        let (x, y, z) = change.at;
        let purge = change.purge;
        let volume = purge * area(new);
        let goes = if volume > 0.0 {
            ((volume / FLUSH_AT_ONCE).round() as usize).clamp(1, MAX_FLUSHES)
        } else {
            0
        };
        let go = |n: usize| {
            if n < goes {
                trim(purge / goes as f64, 4)
            } else {
                "0".to_owned()
            }
        };
        now.extra.extend([
            ("next_extruder", to.to_string()),
            ("next_filament_id", to.to_string()),
            ("current_extruder", from.to_string()),
            ("new_filament", to.to_string()),
            ("previous_extruder", from.to_string()),
            ("old_filament", from.to_string()),
            // While the change runs, the current filament is still the old one.
            ("current_filament_id", from.to_string()),
            ("flush_length", trim(purge, 4)),
            ("first_flush_volume", trim(purge / 2.0, 4)),
            ("second_flush_volume", trim(purge / 2.0, 4)),
            ("flush_length_1", go(0)),
            ("flush_length_2", go(1)),
            ("flush_length_3", go(2)),
            ("flush_length_4", go(3)),
            ("toolchange_z", trim(z, 3)),
            ("layer_z", trim(z, 3)),
            ("x_after_toolchange", trim(x + ox, 3)),
            ("y_after_toolchange", trim(y + oy, 3)),
            ("z_after_toolchange", trim(z, 3)),
            ("toolchange_count", change.count.to_string()),
            ("old_filament_temp", temp(old)),
            ("new_filament_temp", temp(new)),
            ("old_filament_e_feedrate", feed(old)),
            ("new_filament_e_feedrate", feed(new)),
            ("old_retract_length", trim(old.retract_length, 3)),
            ("new_retract_length", trim(new.retract_length, 3)),
            (
                "old_retract_length_toolchange",
                text_of("retract_length_toolchange", from),
            ),
            (
                "new_retract_length_toolchange",
                text_of("retract_length_toolchange", to),
            ),
            (
                "filament_retract_length_nc",
                text_of("filament_retract_length_nc", from),
            ),
            ("new_extruder_retracted_length", "0".into()),
            ("fan_speed", "0".into()),
            ("wipe_avoid_perimeter", "0".into()),
            ("wipe_avoid_pos_x", "110".into()),
            ("is_prime_tower_interface", "0".into()),
            ("filament_tower_interface_purge_volume", "0".into()),
            ("filament_tower_interface_print_temp", "-1".into()),
        ]);
        self.fill(text, &now)
    }
}

/// Text of every setting, for the comment block that lets Bambu Studio and
/// OrcaSlicer read the print's settings back.
pub fn config_block(job: &SliceJob) -> String {
    let mut all: std::collections::BTreeMap<&str, String> = Default::default();
    let text = |v: &Value| match v {
        Value::Array(items) => items
            .iter()
            .filter_map(|i| item(i, 0))
            .collect::<Vec<_>>()
            .join(","),
        other => item(other, 0).unwrap_or_default(),
    };
    for map in [&job.machine, &job.process] {
        for (k, v) in map {
            all.insert(k, text(v));
        }
    }
    if let Some(first) = job.filaments.first() {
        for k in first.keys() {
            let each: Vec<String> = job
                .filaments
                .iter()
                .map(|f| f.get(k).and_then(|v| item(v, 0)).unwrap_or_default())
                .collect();
            let several = each.iter().any(|v| v.contains([';', '\n', ',']));
            all.insert(k, each.join(if several { ";" } else { "," }));
        }
    }
    all.retain(|k, _| !brixell_core::vendor::is_ours(k));
    if brixell_core::vendor::nozzles(&job.machine) > 1 {
        let each: Vec<String> = job
            .filaments
            .iter()
            .map(|f| (brixell_core::vendor::nozzle_of(&job.machine, f) + 1).to_string())
            .collect();
        all.insert("filament_map", each.join(","));
    }
    let mut out = String::from("; CONFIG_BLOCK_START\n");
    for (k, v) in all {
        let ours = k.starts_with("brixell_");
        let tree = matches!(k, "name" | "type" | "inherits" | "from" | "include");
        if !ours && !tree && !k.starts_with("compatible_") {
            out.push_str("; ");
            out.push_str(k);
            out.push_str(" = ");
            out.push_str(
                &v.replace('\\', "\\\\")
                    .replace('\n', "\\n")
                    .replace('\r', ""),
            );
            out.push('\n');
        }
    }
    out.push_str("; CONFIG_BLOCK_END\n");
    out
}

/// Whether the G-code itself sets one of `codes` (such as `M104`) to a value.
pub fn sets(text: &str, codes: &[&str]) -> bool {
    text.lines().any(|l| {
        let code = l.split(';').next().unwrap_or("").trim();
        codes.iter().any(|c| {
            code.strip_prefix(c)
                .is_some_and(|rest| rest.starts_with(' ') && rest.contains('S'))
        })
    })
}
