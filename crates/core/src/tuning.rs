//! Filament values the app may change for one print: temperatures, fan and
//! cooling, a little at a time and never past what the filament and the
//! printer take. The profile itself stays as it is.

use serde::Serialize;
use serde_json::{Map, Value};
use std::collections::BTreeMap;

/// One filament value as the profile has it and how far a print may take it.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Tunable {
    pub value: f64,
    pub min: f64,
    pub max: f64,
}

/// New values by id (see [`FIELDS`]).
pub type Tuning = BTreeMap<String, f64>;

struct Field {
    /// What the interface calls it, and the key a value is written to.
    id: &'static str,
    /// Where the printer keeps it when the filament does not say.
    machine: Option<&'static str>,
    /// Other keys that hold the same thing and move along with it.
    also: &'static [&'static str],
    room: Room,
}

enum Room {
    /// Within this many degrees and the filament's own range.
    Nozzle(f64),
    /// Up to this many degrees over the profile, never under it.
    Bed(f64),
    /// Between these two, whatever the profile says.
    Between(f64, f64),
    /// From the profile's value up to this much more.
    Longer(f64),
    /// Shown, never changed: only a measurement of the spool can.
    Fixed,
}

const fn field(id: &'static str, room: Room) -> Field {
    Field {
        id,
        machine: None,
        also: &[],
        room,
    }
}

const fn printers(id: &'static str, machine: &'static str, room: Room) -> Field {
    Field {
        id,
        machine: Some(machine),
        also: &[],
        room,
    }
}

const FIELDS: &[Field] = &[
    field("nozzle_temperature_initial_layer", Room::Nozzle(10.0)),
    field("nozzle_temperature", Room::Nozzle(10.0)),
    Field {
        id: "hot_plate_temp_initial_layer",
        machine: None,
        also: &["textured_plate_temp_initial_layer"],
        room: Room::Bed(5.0),
    },
    Field {
        id: "hot_plate_temp",
        machine: None,
        also: &["textured_plate_temp"],
        room: Room::Bed(5.0),
    },
    field("chamber_temperatures", Room::Fixed),
    field("fan_min_speed", Room::Between(0.0, 100.0)),
    field("fan_max_speed", Room::Between(0.0, 100.0)),
    field("overhang_fan_speed", Room::Between(0.0, 100.0)),
    field("close_fan_the_first_x_layers", Room::Longer(3.0)),
    field("fan_cooling_layer_time", Room::Fixed),
    field("slow_down_layer_time", Room::Longer(6.0)),
    field("slow_down_min_speed", Room::Fixed),
    field("filament_flow_ratio", Room::Fixed),
    field("filament_max_volumetric_speed", Room::Fixed),
    field("pressure_advance", Room::Fixed),
    printers(
        "filament_retraction_length",
        "retraction_length",
        Room::Fixed,
    ),
    printers("filament_retraction_speed", "retraction_speed", Room::Fixed),
    printers(
        "filament_retraction_minimum_travel",
        "retraction_minimum_travel",
        Room::Fixed,
    ),
    printers("filament_z_hop", "z_hop", Room::Between(0.0, 0.6)),
    printers("filament_wipe_distance", "wipe_distance", Room::Fixed),
];

/// Hotter than this a hot end without a metal throat gives off fumes, and few
/// printers go past it. A profile already over it keeps its own.
const NOZZLE_CEILING: f64 = 300.0;

fn first(map: &Map<String, Value>, key: &str) -> Option<f64> {
    let v = match map.get(key)? {
        Value::Array(a) => a.first()?,
        v => v,
    };
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().trim_end_matches('%').parse().ok(),
        _ => None,
    }
    .filter(|n: &f64| n.is_finite())
}

/// What `filament` prints with on `machine`, by id. Values per nozzle must be
/// in place already (`profiles::use_nozzle_values`).
pub fn tunables(
    filament: &Map<String, Value>,
    machine: &Map<String, Value>,
) -> BTreeMap<String, Tunable> {
    FIELDS
        .iter()
        .filter_map(|f| {
            let value =
                first(filament, f.id).or_else(|| f.machine.and_then(|k| first(machine, k)))?;
            let (min, max) = match f.room {
                Room::Nozzle(by) => {
                    // Without a range in the profile there is no telling what is safe.
                    let low = first(filament, "nozzle_temperature_range_low").unwrap_or(value);
                    let high = first(filament, "nozzle_temperature_range_high").unwrap_or(value);
                    (
                        (value - by).max(low).min(value),
                        (value + by).min(high).min(NOZZLE_CEILING).max(value),
                    )
                }
                // 0 is a plate this filament does not stick to.
                Room::Bed(by) if value > 0.0 => (value, value + by),
                Room::Bed(_) | Room::Fixed => (value, value),
                Room::Between(a, b) => (a.min(value), b.max(value)),
                Room::Longer(by) => (value, value + by),
            };
            Some((f.id.to_owned(), Tunable { value, min, max }))
        })
        .collect()
}

/// Puts `tuning` into `filament`, held to the limits above. Unknown ids and
/// values that are not numbers change nothing.
pub fn tune(filament: &mut Map<String, Value>, machine: &Map<String, Value>, tuning: &Tuning) {
    let own = tunables(filament, machine);
    for f in FIELDS {
        let (Some(&wanted), Some(own)) = (tuning.get(f.id), own.get(f.id)) else {
            continue;
        };
        if !wanted.is_finite() {
            continue;
        }
        let value = wanted.clamp(own.min, own.max);
        let by = value - own.value;
        if by == 0.0 {
            continue;
        }
        // Some printers keep one value per nozzle: all of them move together.
        let moved = |v: &Value| {
            let n = match v {
                Value::Number(n) => n.as_f64(),
                Value::String(s) => s.trim().parse::<f64>().ok(),
                _ => None,
            };
            Value::String(trim(n.map_or(value, |n| n + by)))
        };
        for key in std::iter::once(&f.id).chain(f.also) {
            let new = match filament.get(*key) {
                Some(Value::Array(a)) => Value::Array(a.iter().map(moved).collect()),
                Some(v) => Value::Array(vec![moved(v)]),
                None if *key == f.id => Value::Array(vec![Value::String(trim(value))]),
                None => continue,
            };
            filament.insert((*key).to_owned(), new);
        }
    }
}

/// What `tuning` changes in `filament`, by key, already held to the limits.
pub fn changed(
    filament: &Map<String, Value>,
    machine: &Map<String, Value>,
    tuning: &Tuning,
) -> BTreeMap<String, f64> {
    let mut tuned = filament.clone();
    tune(&mut tuned, machine, tuning);
    FIELDS
        .iter()
        .flat_map(|f| std::iter::once(&f.id).chain(f.also))
        .filter(|key| tuned.get(**key) != filament.get(**key))
        .filter_map(|key| Some(((*key).to_owned(), first(&tuned, key)?)))
        .collect()
}

fn trim(n: f64) -> String {
    format!("{}", (n * 1000.0).round() / 1000.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profiles::tests::bundled;
    use crate::profiles::{ProfileKind, use_nozzle_values};
    use serde_json::json;

    const KOBRA: &str = "Anycubic Kobra 4 0.4 nozzle";

    fn load(filament: &str) -> (Map<String, Value>, Map<String, Value>) {
        let lib = bundled();
        let machine = lib.get(ProfileKind::Machine, KOBRA).unwrap().values.clone();
        let mut f = lib
            .get(ProfileKind::Filament, &format!("{filament} @{KOBRA}"))
            .unwrap()
            .values
            .clone();
        use_nozzle_values(&mut f, &machine);
        (f, machine)
    }

    #[test]
    fn temperatures_stay_inside_what_the_filament_takes() {
        let (mut pla, machine) = load("Anycubic PLA");
        tune(
            &mut pla,
            &machine,
            &BTreeMap::from([
                ("nozzle_temperature".into(), 400.0),
                ("hot_plate_temp".into(), 120.0),
            ]),
        );
        assert_eq!(pla["nozzle_temperature"], json!(["230"]));
        assert_eq!(pla["hot_plate_temp"], json!(["65"]));
        assert_eq!(pla["textured_plate_temp"], json!(["65"]));

        // The PETG already prints at the top of its range.
        let (petg, machine) = load("Anycubic PETG");
        let t = tunables(&petg, &machine)["nozzle_temperature"];
        assert_eq!((t.value, t.max), (250.0, 250.0));
    }

    #[test]
    fn what_only_a_measurement_can_change_stays() {
        let (mut pla, machine) = load("Anycubic PLA");
        let before = pla.clone();
        tune(
            &mut pla,
            &machine,
            &BTreeMap::from([
                ("filament_flow_ratio".into(), 1.4),
                ("filament_max_volumetric_speed".into(), 40.0),
                ("machine_start_gcode".into(), 1.0),
                ("nozzle_temperature".into(), f64::NAN),
            ]),
        );
        assert_eq!(pla, before);
    }

    #[test]
    fn a_value_the_printer_holds_is_written_to_the_filament() {
        let (mut pla, machine) = load("Anycubic PLA");
        let own = tunables(&pla, &machine)["filament_z_hop"].value;
        tune(
            &mut pla,
            &machine,
            &BTreeMap::from([("filament_z_hop".into(), 0.55)]),
        );
        assert_ne!(own, 0.55);
        assert_eq!(pla["filament_z_hop"], json!(["0.55"]));
    }

    #[test]
    fn every_nozzle_of_the_printer_moves_together() {
        let mut f = json!({
            "nozzle_temperature": ["220", "225"],
            "nozzle_temperature_range_low": ["190"],
            "nozzle_temperature_range_high": ["240"],
        })
        .as_object()
        .unwrap()
        .clone();
        tune(
            &mut f,
            &Map::new(),
            &BTreeMap::from([("nozzle_temperature".into(), 225.0)]),
        );
        assert_eq!(f["nozzle_temperature"], json!(["225", "230"]));
    }

    #[test]
    fn every_filament_has_room_that_holds_its_own_value() {
        let lib = bundled();
        for p in lib.of_kind(ProfileKind::Filament) {
            for (id, t) in tunables(&p.values, &Map::new()) {
                assert!(
                    t.min <= t.value && t.value <= t.max,
                    "{} {id}: {t:?}",
                    p.name
                );
            }
        }
    }
}
