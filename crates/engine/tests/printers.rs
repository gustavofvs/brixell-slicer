//! Every printer the app lists must slice with its own presets and get
//! G-code its firmware understands.

use brixell_core::engine::{CancelToken, PlacedObject, SliceJob};
use brixell_core::gcode;
use brixell_core::profiles::{
    MachineInfo, Profile, ProfileKind, ProfileLibrary, use_nozzle_values,
};
use brixell_engine::BrixellEngine;
use brixell_mesh::{Mesh, Vec3};
use rayon::prelude::*;
use serde_json::Value;
use std::path::Path;

fn library() -> ProfileLibrary {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../resources/profiles");
    ProfileLibrary::load_dir(&dir).expect("bundled profiles load")
}

fn block(x: f32, y: f32, side: f32, height: f32) -> Mesh {
    let v = |a: f32, b: f32, c: f32| Vec3::new(x + a * side, y + b * side, c * height);
    Mesh {
        vertices: vec![
            v(0.0, 0.0, 0.0),
            v(1.0, 0.0, 0.0),
            v(1.0, 1.0, 0.0),
            v(0.0, 1.0, 0.0),
            v(0.0, 0.0, 1.0),
            v(1.0, 0.0, 1.0),
            v(1.0, 1.0, 1.0),
            v(0.0, 1.0, 1.0),
        ],
        triangles: vec![
            [0, 2, 1],
            [0, 3, 2],
            [4, 5, 6],
            [4, 6, 7],
            [0, 1, 5],
            [0, 5, 4],
            [1, 2, 6],
            [1, 6, 5],
            [2, 3, 7],
            [2, 7, 6],
            [3, 0, 4],
            [3, 4, 7],
        ],
    }
}

fn as_text(v: &Value) -> Option<&str> {
    match v {
        Value::Array(items) => items.first()?.as_str(),
        v => v.as_str(),
    }
}

/// The maker's own choice when it names one that exists, else the first.
fn preset<'a>(lib: &'a ProfileLibrary, kind: ProfileKind, machine: &Profile) -> &'a Profile {
    let key = match kind {
        ProfileKind::Process => "default_print_profile",
        _ => "default_filament_profile",
    };
    let wanted = machine.values.get(key).and_then(as_text);
    let all: Vec<&Profile> = lib.compatible(kind, &machine.name).collect();
    all.iter()
        .find(|p| Some(p.name.as_str()) == wanted)
        .or(all.first())
        .unwrap_or_else(|| panic!("{} has no {kind:?}", machine.name))
}

/// `parts` small blocks near the middle of the bed, each in the next filament.
fn job(machine: &Profile, process: &Profile, filaments: &[&Profile], parts: usize) -> SliceJob {
    let info = MachineInfo::from_profile(machine).expect("printer reads");
    let (cx, cy) = (info.bed_size[0] as f32 / 2.0, info.bed_size[1] as f32 / 2.0);
    SliceJob {
        objects: (0..parts)
            .map(|i| PlacedObject {
                name: format!("block {i}"),
                mesh: block(cx - 20.0 + 14.0 * i as f32, cy, 8.0, 3.0),
                filament: i as u8 + 1,
                extras: Default::default(),
            })
            .collect(),
        machine: machine.values.clone(),
        process: process.values.clone(),
        filaments: filaments
            .iter()
            .map(|f| {
                let mut values = f.values.clone();
                use_nozzle_values(&mut values, &machine.values);
                values
            })
            .collect(),
        work_dir: Default::default(),
        plate: Default::default(),
    }
}

/// What is wrong with a printer's G-code, if anything.
fn complaints(info: &MachineInfo, job: &SliceJob, text: &str) -> Vec<String> {
    let mut bad = Vec::new();
    let mut check = |ok: bool, what: String| {
        if !ok {
            bad.push(what);
        }
    };
    let flavor = job.machine.get("gcode_flavor").and_then(as_text);
    let commands = || text.lines().map(str::trim).filter(|l| !l.starts_with(';'));
    if flavor != Some("klipper") {
        for word in ["EXCLUDE_OBJECT", "SET_VELOCITY_LIMIT"] {
            check(
                !commands().any(|l| l.starts_with(word)),
                format!("{word} on a printer without Klipper"),
            );
        }
    }
    if let Some(l) = commands().find(|l| l.split(';').next().unwrap_or("").contains(['{', '}'])) {
        check(false, format!("template left in `{l}`"));
    }
    let hot = |l: &str| {
        ["M104 S", "M109 S"]
            .iter()
            .any(|c| l.strip_prefix(c).is_some_and(|t| !t.starts_with('0')))
    };
    check(
        info.vendor == "Bambu Lab" || commands().any(hot),
        "never heats the nozzle".into(),
    );
    let layers = gcode::toolpaths(text);
    let top = layers.last().map_or(0.0, |l| l.z);
    check((2.6..=3.4).contains(&top), format!("ends at {top} mm"));
    let (w, d) = (info.bed_size[0] as f32, info.bed_size[1] as f32);
    // Some printers wipe the nozzle on the rim of the plate.
    let out = layers.iter().flat_map(|l| l.segments.chunks(2)).find(|p| {
        let near = |v: f32, max: f32| v < -3.0 || v > max + 3.0;
        near(p[0], w) || near(p[1], d)
    });
    check(out.is_none(), format!("prints off the bed at {out:?}"));
    let bambu = text.contains("; EXECUTABLE_BLOCK_START") && text.contains("; FEATURE: Outer wall");
    check(bambu == info.gcode_3mf, format!("Bambu marks: {bambu}"));
    let summary = gcode::summarize(text);
    check(summary.print_seconds > 20, format!("{summary:?}"));
    bad
}

fn slice(job: &SliceJob) -> Result<String, String> {
    BrixellEngine::new()
        .slice_to_string(job, &CancelToken::default())
        .map(|(text, _)| text)
        .map_err(|e| e.to_string())
}

fn keep(name: &str, text: &str) {
    if let Some(dir) = std::env::var_os("KEEP_GCODE") {
        let _ = std::fs::write(Path::new(&dir).join(format!("{name}.gcode")), text);
    }
}

#[test]
fn every_printer_slices_with_its_own_presets() {
    let lib = library();
    let machines: Vec<&Profile> = lib.of_kind(ProfileKind::Machine).collect();
    assert!(machines.len() > 100, "{}", machines.len());
    let bad: Vec<String> = machines
        .par_iter()
        .flat_map_iter(|m| {
            let info = MachineInfo::from_profile(m).expect("printer reads");
            let process = preset(&lib, ProfileKind::Process, m);
            let filament = preset(&lib, ProfileKind::Filament, m);
            let job = job(m, process, &[filament], 1);
            let found = match slice(&job) {
                Ok(text) => {
                    keep(&m.name, &text);
                    complaints(&info, &job, &text)
                }
                Err(e) => vec![e],
            };
            let name = m.name.clone();
            found.into_iter().map(move |b| format!("{name}: {b}"))
        })
        .collect();
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

#[test]
fn every_filament_and_quality_of_a_printer_slices() {
    let lib = library();
    let bad: Vec<String> = lib
        .of_kind(ProfileKind::Machine)
        .collect::<Vec<_>>()
        .par_iter()
        .flat_map_iter(|m| {
            let qualities: Vec<&Profile> = lib.compatible(ProfileKind::Process, &m.name).collect();
            let filaments: Vec<&Profile> = lib.compatible(ProfileKind::Filament, &m.name).collect();
            let pairs = qualities.len().max(filaments.len());
            (0..pairs)
                .filter_map(|i| {
                    let q = qualities[i % qualities.len()];
                    let f = filaments[i % filaments.len()];
                    let e = slice(&job(m, q, &[f], 1)).err()?;
                    Some(format!("{} / {} / {}: {e}", m.name, q.name, f.name))
                })
                .collect::<Vec<_>>()
        })
        .collect();
    // The same cause tends to stop many presets: show one of each.
    let mut causes = std::collections::BTreeMap::new();
    for line in &bad {
        let cause = line.split_once(": ").map_or(line.as_str(), |(_, e)| e);
        causes.entry(cause).or_insert(line.as_str());
    }
    let some: Vec<_> = causes.into_values().collect();
    assert!(bad.is_empty(), "{} fail\n{}", bad.len(), some.join("\n"));
}

#[test]
fn printers_with_a_changer_print_two_colours() {
    let lib = library();
    let machines: Vec<(&Profile, MachineInfo)> = lib
        .of_kind(ProfileKind::Machine)
        .map(|m| (m, MachineInfo::from_profile(m).expect("printer reads")))
        .filter(|(_, info)| info.multi_material)
        .collect();
    assert!(machines.len() > 70, "{}", machines.len());
    let bad: Vec<String> = machines
        .par_iter()
        .flat_map_iter(|(m, info)| {
            let process = preset(&lib, ProfileKind::Process, m);
            let filament = preset(&lib, ProfileKind::Filament, m);
            let job = job(m, process, &[filament, filament], 2);
            let found = match slice(&job) {
                Ok(text) => {
                    keep(&format!("{} 2 colours", m.name), &text);
                    let mut bad = complaints(info, &job, &text);
                    let s = gcode::summarize(&text);
                    if s.filament_changes == 0 || s.purge_grams <= 0.0 {
                        bad.push(format!("no changes: {s:?}"));
                    }
                    bad
                }
                Err(e) => vec![e],
            };
            let name = m.name.clone();
            found.into_iter().map(move |b| format!("{name}: {b}"))
        })
        .collect();
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

#[test]
fn the_cut_filament_goes_around_the_parts() {
    let lib = library();
    let name = "Bambu Lab X1 Carbon 0.4 nozzle";
    let m = lib.get(ProfileKind::Machine, name).expect("listed");
    let process = preset(&lib, ProfileKind::Process, m);
    let filament = preset(&lib, ProfileKind::Filament, m);
    let mut job = job(m, process, &[filament, filament], 2);
    // Right on the straight way to the bin, which is at x = 54.
    job.objects[0].mesh = block(40.0, 100.0, 20.0, 3.0);
    let text = slice(&job).expect("slices");
    for way in ["X62 Y0 F21000 P0", "X62 Y245 F21000 P2"] {
        assert!(text.contains(&format!("M620.1 {way}")), "{way}");
    }
    assert!(text.contains("; filament: 1,2\n"));
}

/// A block small enough that every layer is slowed to cool.
#[test]
fn a_quick_layer_prints_at_one_speed_and_the_time_counts_the_preparation() {
    let lib = library();
    let name = "Bambu Lab A1 0.4 nozzle";
    let m = lib.get(ProfileKind::Machine, name).expect("listed");
    let process = preset(&lib, ProfileKind::Process, m);
    let filament = preset(&lib, ProfileKind::Filament, m);
    let mut job = job(m, process, &[filament], 1);
    job.objects[0].mesh = block(118.0, 118.0, 20.0, 6.0);
    let text = slice(&job).expect("slices");

    let middle = text.split("; CHANGE_LAYER").nth(15).expect("has layers");
    let mut speeds = std::collections::BTreeMap::new();
    let (mut feature, mut feed) = ("", "");
    for line in middle.lines() {
        if let Some(f) = line.strip_prefix("; FEATURE: ") {
            feature = f;
        }
        if let Some(f) = line.split(" F").nth(1).filter(|_| line.starts_with('G')) {
            feed = f;
        }
        let word = line.split_whitespace().find_map(|w| w.strip_prefix('E'));
        if line.contains(" X") && word.is_some_and(|e| !e.starts_with('-')) {
            speeds.insert(feature, feed);
        }
    }
    assert!(speeds.contains_key("Sparse infill"), "{speeds:?}");
    assert_eq!(speeds["Outer wall"], speeds["Inner wall"], "{speeds:?}");
    assert_eq!(speeds["Outer wall"], speeds["Sparse infill"], "{speeds:?}");

    // 30 layers of at least 6 s, and more than 4 minutes to get ready.
    let summary = gcode::summarize(&text);
    assert!(
        (30 * 6 + 260..30 * 9 + 420).contains(&summary.print_seconds),
        "{}",
        summary.print_seconds
    );
}
