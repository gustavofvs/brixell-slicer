//! Every printer the app lists must slice with its own presets and get
//! G-code its firmware understands.

use brixell_core::engine::{CancelToken, PlacedObject, SliceJob};
use brixell_core::gcode;
use brixell_core::print_file::PrintFile;
use brixell_core::profiles::{
    MachineInfo, Profile, ProfileKind, ProfileLibrary, use_nozzle_values,
};
use brixell_engine::BrixellEngine;
use brixell_mesh::{Mesh, Vec3, read_3mf_extra};
use rayon::prelude::*;
use serde_json::Value;
use std::io::Cursor;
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

#[test]
fn a_bambu_lab_printer_can_leave_a_part_out() {
    let lib = library();
    let name = "Bambu Lab A1 0.4 nozzle";
    let m = lib.get(ProfileKind::Machine, name).expect("listed");
    let process = preset(&lib, ProfileKind::Process, m);
    let filament = preset(&lib, ProfileKind::Filament, m);
    let mut two = job(m, process, &[filament], 2);
    two.objects[1].filament = 1;
    let text = slice(&two).expect("slices");
    keep("two parts", &text);
    assert!(text.contains("; model label id: 1,2\n"));
    assert_eq!(gcode::printed_parts(text.as_bytes()).len(), 2);
    // Marks come in pairs, and what a part sets is set again for the next.
    let (mut open, mut seen) = (None, [0, 0]);
    let mut lines = text.lines();
    while let Some(l) = lines.next() {
        if let Some(id) = l.strip_prefix("; start printing object, unique label id: ") {
            assert!(open.is_none(), "one inside another");
            let id: usize = id.parse().unwrap();
            let mark = ["M624 AQAAAAAAAAA=", "M624 AgAAAAAAAAA="][id - 1];
            assert_eq!(lines.next(), Some(mark));
            let set = lines.by_ref().take_while(|l| !l.starts_with("G1 X"));
            assert!(
                set.into_iter().any(|l| l.starts_with("M204 S")),
                "part {id}"
            );
            seen[id - 1] += 1;
            open = Some(id);
        } else if l == "M625" {
            assert!(open.take().is_some());
        }
    }
    assert!(open.is_none() && seen.iter().all(|&n| n > 10), "{seen:?}");
    // Turned off in the settings, or alone on the plate: no marks.
    let mut off = two.clone();
    off.process.insert("exclude_object".into(), "0".into());
    let alone = job(m, process, &[filament], 1);
    for j in [off, alone] {
        let text = slice(&j).expect("slices");
        assert!(!text.contains("M624") && !text.contains("model label id"));
    }
}

/// A block small enough that every layer is slowed to cool.
/// The package each Bambu Lab printer, its screen and Bambu Connect read.
#[test]
fn every_bambu_lab_printer_gets_a_whole_package() {
    let lib = library();
    let printers: Vec<&Profile> = lib
        .of_kind(ProfileKind::Machine)
        .filter(|m| MachineInfo::from_profile(m).is_ok_and(|i| i.vendor == "Bambu Lab"))
        .collect();
    assert!(printers.len() > 10, "{}", printers.len());
    let wrong: Vec<String> = printers
        .par_iter()
        .filter_map(|m| {
            let mut two = job(
                m,
                preset(&lib, ProfileKind::Process, m),
                &[preset(&lib, ProfileKind::Filament, m)],
                2,
            );
            two.objects[1].filament = 1;
            whole_package(&two)
                .err()
                .map(|e| format!("{}: {e}", m.name))
        })
        .collect();
    assert!(wrong.is_empty(), "{wrong:#?}");
}

fn whole_package(job: &SliceJob) -> Result<(), String> {
    let text = slice(job)?;
    let file = PrintFile::new(job, |view, size| brixell_engine::picture(job, view, size))
        .ok_or("no package")?;
    let summary = gcode::summarize(&text);
    let mut out = Cursor::new(Vec::new());
    file.write(&mut out, &text, &summary, 0)
        .map_err(|e| e.to_string())?;
    let bytes = out.into_inner();
    let read = |name: &str| {
        read_3mf_extra(Cursor::new(&bytes), name)
            .filter(|b| !b.is_empty())
            .ok_or(format!("no {name}"))
    };
    let said = |name: &str| read(name).map(|b| String::from_utf8_lossy(&b).into_owned());
    if said("Metadata/plate_1.gcode")? != text {
        return Err("another G-code".into());
    }
    let info = said("Metadata/slice_info.config")?;
    let model = format!("key=\"printer_model_id\" value=\"{}\"", file.model_id());
    for part in [
        model.as_str(),
        "key=\"label_object_enabled\" value=\"true\"",
        "identify_id=\"1\"",
        "identify_id=\"2\"",
        "<filament id=\"1\"",
    ] {
        if file.model_id().is_empty() || !info.contains(part) {
            return Err(format!("no {part}"));
        }
    }
    for id in 1..=2 {
        if !text.contains(&format!("unique label id: {id}\n")) {
            return Err(format!("part {id} has no marks"));
        }
    }
    let count = |mark: &str| text.lines().filter(|l| l.starts_with(mark)).count();
    if count("M624 ") != count("M625") {
        return Err("a mark left open".into());
    }
    serde_json::from_str::<Value>(&said("Metadata/plate_1.json")?).map_err(|e| e.to_string())?;
    let setup = said("Metadata/model_settings.config")?;
    for name in ["Metadata/top_1.png", "Metadata/pick_1.png"] {
        read(name)?;
        if !setup.contains(name) {
            return Err(format!("{name} is not listed"));
        }
    }
    read("Metadata/plate_1.png").map(|_| ())
}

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

/// `parts` blocks on a printer with two nozzles, `nozzles[i]` (0 the left one)
/// being the one of filament `i`.
fn two_nozzle_job(lib: &ProfileLibrary, m: &Profile, nozzles: &[usize]) -> SliceJob {
    let process = preset(lib, ProfileKind::Process, m);
    let filament = preset(lib, ProfileKind::Filament, m);
    let all = vec![filament; nozzles.len()];
    let mut job = job(m, process, &all, nozzles.len());
    for (f, n) in job.filaments.iter_mut().zip(nozzles) {
        f.insert("brixell_nozzle".into(), n.to_string().into());
    }
    job
}

/// How much each change asks the printer to flush, by the filament it goes to.
fn flushes(text: &str) -> Vec<(usize, f64)> {
    let mut asked = 0.0;
    let mut out = Vec::new();
    for line in text.lines() {
        let word = |c: char| {
            line.split_whitespace()
                .find_map(|w| w.strip_prefix(c)?.parse::<f64>().ok())
        };
        if line.starts_with("M620.10 A1 ") {
            asked = word('L').unwrap_or(-1.0);
        }
        // The start script loads the first filament with a `T` of its own.
        if let Some(t) = line.strip_prefix('T')
            && let Some(Ok(t)) = t.split_whitespace().next().map(str::parse::<usize>)
            && t < 16
        {
            out.push((t, asked));
        }
    }
    out
}

fn two_nozzle_machines(lib: &ProfileLibrary) -> Vec<(&Profile, MachineInfo)> {
    let all: Vec<_> = lib
        .of_kind(ProfileKind::Machine)
        .map(|m| (m, MachineInfo::from_profile(m).expect("printer reads")))
        .filter(|(_, info)| info.nozzles == 2)
        .collect();
    assert!(all.len() >= 12, "{}", all.len());
    all
}

#[test]
fn a_filament_on_each_nozzle_needs_no_flush() {
    let lib = library();
    let bad: Vec<String> = two_nozzle_machines(&lib)
        .par_iter()
        .flat_map_iter(|(m, info)| {
            let main = info.main_nozzle;
            let job = two_nozzle_job(&lib, m, &[main, 1 - main]);
            let mut bad = Vec::new();
            match slice(&job) {
                Ok(text) => {
                    keep(&format!("{} both nozzles", m.name), &text);
                    bad = complaints(info, &job, &text);
                    let map = format!("; filament_map = {},{}\n", main + 1, 2 - main);
                    if !text.contains(&map) {
                        bad.push(format!("no {map}"));
                    }
                    let print = text.split("; CHANGE_LAYER").skip(1).collect::<String>();
                    let changes = flushes(&print);
                    if changes.len() < 5 || changes.iter().any(|c| c.1 != 0.0) {
                        bad.push(format!("flushes {changes:?}"));
                    }
                    let s = gcode::summarize(&text);
                    let one = gcode::summarize(
                        &slice(&two_nozzle_job(&lib, m, &[main, main])).expect("slices"),
                    );
                    if s.purge_grams >= one.purge_grams || s.print_seconds >= one.print_seconds {
                        bad.push(format!("no better than one nozzle: {s:?} {one:?}"));
                    }
                }
                Err(e) => bad.push(e),
            }
            let name = m.name.clone();
            bad.into_iter().map(move |b| format!("{name}: {b}"))
        })
        .collect();
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

#[test]
fn a_nozzle_with_two_filaments_flushes_only_its_own() {
    let lib = library();
    let bad: Vec<String> = two_nozzle_machines(&lib)
        .par_iter()
        .filter(|(m, _)| m.name.contains("0.4"))
        .filter_map(|(m, info)| {
            let (main, other) = (info.main_nozzle, 1 - info.main_nozzle);
            let text = match slice(&two_nozzle_job(&lib, m, &[main, other, other])) {
                Ok(text) => text,
                Err(e) => return Some(format!("{}: {e}", m.name)),
            };
            let print = text.split("; CHANGE_LAYER").skip(1).collect::<String>();
            let changes = flushes(&print);
            let mut held = None;
            for &(to, asked) in &changes {
                // Filament 0 is alone in its nozzle. Another one is flushed
                // when its nozzle last held the third, also after a stop at
                // the first.
                let clean = to == 0 || held == Some(to);
                let unsure = to != 0 && held.is_none();
                if !unsure && clean != (asked == 0.0) {
                    return Some(format!("{}: {changes:?}", m.name));
                }
                if to != 0 {
                    held = Some(to);
                }
            }
            (!changes.iter().any(|c| c.1 > 0.0)).then(|| format!("{}: never flushes", m.name))
        })
        .collect();
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

#[test]
fn a_part_must_be_where_its_nozzle_reaches() {
    let lib = library();
    let name = "Bambu Lab H2D 0.4 nozzle";
    let m = lib.get(ProfileKind::Machine, name).expect("listed");
    let at = |x: f32, height: f32, nozzle: usize| {
        let mut job = two_nozzle_job(&lib, m, &[nozzle]);
        job.objects[0].mesh = block(x, 150.0, 10.0, height);
        slice(&job).map(|_| ())
    };
    assert_eq!(at(5.0, 1.0, 0), Ok(()));
    assert_eq!(at(335.0, 1.0, 1), Ok(()));
    let error = |code: &str| Err(format!("{code}: block 0"));
    assert_eq!(at(5.0, 1.0, 1), error("nozzleReach"));
    assert_eq!(at(335.0, 1.0, 0), error("nozzleReach"));
    assert_eq!(at(150.0, 323.0, 0), error("nozzleHeight"));

    // Each part in the zone of its own nozzle, the tower between them.
    let mut job = two_nozzle_job(&lib, m, &[0, 1]);
    job.objects[0].mesh = block(5.0, 150.0, 10.0, 1.0);
    job.objects[1].mesh = block(335.0, 150.0, 10.0, 1.0);
    let text = slice(&job).expect("slices");
    let tower: Vec<f32> = {
        let mut inside = false;
        text.lines()
            .filter_map(|l| {
                if let Some(f) = l.strip_prefix("; FEATURE: ") {
                    inside = f == "Prime tower";
                }
                let x = l.split_whitespace().find_map(|w| w.strip_prefix('X'))?;
                (inside && l.starts_with("G1 ") && l.contains(" E")).then(|| x.parse().ok())?
            })
            .collect()
    };
    assert!(!tower.is_empty());
    assert!(tower.iter().all(|x| (25.0..=325.0).contains(x)));
}

#[test]
fn a_nozzle_refuses_what_its_maker_keeps_out_of_it() {
    let lib = library();
    let name = "Bambu Lab H2C 0.4 nozzle";
    let m = lib.get(ProfileKind::Machine, name).expect("listed");
    let mut job = two_nozzle_job(&lib, m, &[0]);
    job.filaments[0].insert("filament_type".into(), "TPU".into());
    assert_eq!(slice(&job), Err("nozzleRefuses: TPU".into()));
    job.filaments[0].insert("brixell_nozzle".into(), "1".into());
    assert!(slice(&job).is_ok());
}

/// The right nozzle of the X2D is fed from afar: its maker prints slower with
/// it. What the person set by hand holds for both.
#[test]
fn the_other_nozzle_prints_with_its_own_settings() {
    let lib = library();
    let name = "Bambu Lab X2D 0.4 nozzle";
    let m = lib.get(ProfileKind::Machine, name).expect("listed");
    let retracts = |job: &SliceJob| {
        let text = slice(job).expect("slices");
        let print = text.split("; CHANGE_LAYER").nth(3).expect("has layers");
        let pulled: f64 = print
            .lines()
            .filter_map(|l| {
                l.split(" E-")
                    .nth(1)?
                    .split_whitespace()
                    .next()?
                    .parse()
                    .ok()
            })
            .fold(0.0, f64::max);
        pulled
    };
    let (left, right) = (
        retracts(&two_nozzle_job(&lib, m, &[0])),
        retracts(&two_nozzle_job(&lib, m, &[1])),
    );
    assert!(left < 1.0 && right > 1.0, "{left} {right}");

    // What a person sets by hand holds for both nozzles.
    let mut own = two_nozzle_job(&lib, m, &[1]);
    let speed = |job: &SliceJob| job.process["outer_wall_speed"].clone();
    let profile = speed(&own);
    let use_right = |job: &mut SliceJob| {
        let f = &mut job.filaments[0];
        brixell_core::vendor::use_nozzle(&mut job.machine, &mut job.process, f);
    };
    let mut plain = own.clone();
    use_right(&mut plain);
    assert_ne!(speed(&plain), profile);
    own.process.insert("outer_wall_speed".into(), "33".into());
    use_right(&mut own);
    assert_eq!(speed(&own), "33");
}
