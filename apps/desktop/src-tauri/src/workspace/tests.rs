use super::profiles::allow_printer;
use super::slicing::apply_flush;
use super::*;
use brixell_core::cost::CostInputs;
use brixell_core::engine::{SliceOutput, VolumeKind};
use brixell_core::profiles::{ProfileKind, ProfileLibrary};
use brixell_core::settings::{self, Overrides, SettingValue};
use brixell_mesh::{BoolOp, CutOptions, Mesh, Primitive, Transform, WriteItem};
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

fn library() -> ProfileLibrary {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../resources/profiles");
    ProfileLibrary::load_dir(&dir).unwrap()
}

fn write_cube(dir: &Path, name: &str, size: f32) -> PathBuf {
    use brixell_mesh::Vec3;
    let s = size;
    let v = |x: f32, y: f32, z: f32| Vec3::new(x, y, z);
    let mesh = Mesh {
        vertices: vec![
            v(0.0, 0.0, 0.0),
            v(s, 0.0, 0.0),
            v(s, s, 0.0),
            v(0.0, s, 0.0),
            v(0.0, 0.0, s),
            v(s, 0.0, s),
            v(s, s, s),
            v(0.0, s, s),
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
    };
    let path = dir.join(name);
    brixell_mesh::write_stl(&mesh, std::fs::File::create(&path).unwrap()).unwrap();
    path
}

fn translate(x: f32, y: f32, z: f32) -> [f32; 16] {
    [
        1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, x, y, z, 1.0,
    ]
}

fn request(objects: Vec<PlacedRequest>) -> SliceRequest {
    SliceRequest {
        tuning: Vec::new(),
        colors: Vec::new(),
        machine: DEFAULT_MACHINE.into(),
        process: DEFAULT_PROCESS.into(),
        overrides: Overrides::from([("wall_loops".into(), SettingValue::Number(3.0))]),
        filaments: vec![DEFAULT_FILAMENT.into()],
        nozzles: Vec::new(),
        objects,
        cost: CostInputs::default(),
        color_changes: Default::default(),
        manual_changes: false,
        calibration: Default::default(),
        flush: None,
    }
}

#[test]
fn each_filament_goes_to_the_nozzle_the_person_chose() {
    let dir = tempfile::tempdir().unwrap();
    let mut ws = Workspace::new(library());
    let id = ws.open(&write_cube(dir.path(), "c.stl", 10.0)).unwrap()[0].id;
    let mut req = request(vec![PlacedRequest {
        id,
        matrix: translate(150.0, 150.0, 0.0),
        filament: 1,
        extras: Default::default(),
    }]);
    let nozzles = |req: &SliceRequest| -> Vec<Option<String>> {
        let job = ws.build_job(req, dir.path().join("w")).unwrap();
        job.filaments
            .iter()
            .map(|f| Some(f.get("brixell_nozzle")?.as_str()?.to_owned()))
            .collect()
    };

    // One nozzle: nothing to choose, whatever the request says.
    req.nozzles = vec![Some(1)];
    assert_eq!(nozzles(&req), [None]);

    let h2d = "Bambu Lab H2D 0.4 nozzle";
    let setup = ws.printer_setup(h2d).unwrap();
    assert_eq!(setup.machine.each_nozzle.len(), 2);
    req.machine = h2d.into();
    req.process = setup.default_process.clone();
    req.filaments = vec![setup.default_filament.clone(); 3];
    req.nozzles = vec![Some(0), None, Some(1)];
    let s = |n: &str| Some(n.to_owned());
    assert_eq!(nozzles(&req), [s("0"), None, s("1")]);

    // Swapped by hand, they all pass through one.
    req.manual_changes = true;
    assert_eq!(nozzles(&req), [s("0"), s("0"), s("0")]);
    req.nozzles.clear();
    assert_eq!(nozzles(&req), [s("1"), s("1"), s("1")]);
}

#[test]
fn flush_volumes_go_into_the_process() {
    let mut values = Map::new();
    let flush = FlushRequest {
        volumes: vec![0.0, 150.4, 320.0, 0.0],
        multiplier: 1.2,
    };
    apply_flush(&mut values, &flush, 2);
    assert_eq!(
        values["flush_volumes_matrix"],
        serde_json::json!(["0", "150", "320", "0"])
    );
    assert_eq!(values["flush_multiplier"], serde_json::json!("1.2"));

    // A matrix that does not match the filaments sent is left out.
    let mut values = Map::new();
    apply_flush(&mut values, &flush, 3);
    apply_flush(&mut values, &flush, 1);
    assert!(values.is_empty());
}

#[test]
fn setup_lists_kobra_presets_and_defaults() {
    let ws = Workspace::new(library());
    let setup = ws.printer_setup(DEFAULT_MACHINE).unwrap();
    assert_eq!(setup.processes.len(), 16);
    assert_eq!(setup.default_process, DEFAULT_PROCESS);
    assert_eq!(setup.default_filament, DEFAULT_FILAMENT);
    let p = setup
        .processes
        .iter()
        .find(|p| p.name == DEFAULT_PROCESS)
        .unwrap();
    assert_eq!(p.values["wall_loops"], SettingValue::Number(2.0));
    assert_eq!(p.values.len(), settings::SETTINGS.len());
}

#[test]
fn abs_is_sliced_hot_and_with_little_fan() {
    let dir = tempfile::tempdir().unwrap();
    let mut ws = Workspace::new(library());
    let id = ws.open(&write_cube(dir.path(), "cubo.stl", 20.0)).unwrap()[0].id;
    let mut req = request(vec![PlacedRequest {
        id,
        matrix: translate(120.0, 120.0, 0.0),
        filament: 1,
        extras: Default::default(),
    }]);
    req.filaments = vec!["Anycubic ABS @Anycubic Kobra 4 0.4 nozzle".into()];
    let job = ws.build_job(&req, dir.path().to_owned()).unwrap();
    assert_eq!(job.filaments[0]["nozzle_temperature"][0], "270");
    assert_eq!(job.filaments[0]["fan_max_speed"][0], "40");
}

#[test]
fn a_print_changes_its_filament_a_little_and_the_profile_not_at_all() {
    let dir = tempfile::tempdir().unwrap();
    let mut ws = Workspace::new(library());
    let id = ws.open(&write_cube(dir.path(), "cubo.stl", 20.0)).unwrap()[0].id;
    let mut req = request(vec![PlacedRequest {
        id,
        matrix: translate(120.0, 120.0, 0.0),
        filament: 1,
        extras: Default::default(),
    }]);
    req.tuning = vec![[("nozzle_temperature".to_owned(), 225.0)].into()];
    let job = ws.build_job(&req, dir.path().to_owned()).unwrap();
    assert_eq!(job.filaments[0]["nozzle_temperature"][0], "225");
    // More than the filament takes stops at its limit.
    req.tuning[0].insert("nozzle_temperature".into(), 280.0);
    let job = ws.build_job(&req, dir.path().to_owned()).unwrap();
    assert_eq!(job.filaments[0]["nozzle_temperature"][0], "230");

    let setup = ws.printer_setup(DEFAULT_MACHINE).unwrap();
    let pla = setup
        .filaments
        .iter()
        .find(|f| f.name == DEFAULT_FILAMENT)
        .unwrap();
    assert_eq!(pla.tunables["nozzle_temperature"].value, 220.0);

    // Shared with the community, the setup takes the temperature along.
    let changes = ws
        .setup_changes(
            DEFAULT_MACHINE,
            &setup.default_process,
            &Default::default(),
            Some(DEFAULT_FILAMENT),
            &req.tuning[0],
        )
        .unwrap();
    let shared = changes.filament.unwrap().values;
    assert_eq!(shared["nozzle_temperature"], 230.0);
    assert_eq!(shared.len(), 1);
}

#[test]
fn opens_models_and_packs_meshes() {
    let dir = tempfile::tempdir().unwrap();
    let mut ws = Workspace::new(library());
    let infos = ws.open(&write_cube(dir.path(), "cubo.stl", 20.0)).unwrap();
    assert_eq!(infos.len(), 1);
    assert_eq!(infos[0].name, "cubo");
    assert!(infos[0].report.is_watertight);
    let bytes = Workspace::pack_mesh_bytes(&ws.clone_mesh(infos[0].id).unwrap());
    // Each of the 8 corners has a normal for each of its 3 faces.
    assert_eq!(&bytes[..4], &24u32.to_le_bytes());
    assert_eq!(bytes.len(), 8 + 24 * 16 + 12 * 12);
}

#[test]
fn reloads_replaces_and_simplifies_a_part() {
    let dir = tempfile::tempdir().unwrap();
    let mut ws = Workspace::new(library());
    let path = write_cube(dir.path(), "a.stl", 20.0);
    let id = ws.open(&path).unwrap()[0].id;
    // The file changes on disk: reload picks up the new size as a new model.
    write_cube(dir.path(), "a.stl", 30.0);
    let (source, name) = ws.source_of(id).unwrap();
    let mesh = Workspace::read_again(&source, &name).unwrap();
    let report = mesh.report();
    let info = ws.insert_reshaped(id, mesh, report).unwrap();
    assert_ne!(info.id, id);
    assert_eq!(info.name, "a");
    assert!((info.report.bounds.size().x - 30.0).abs() < 1e-4);
    // Undo needs the old shape: it is still there.
    let old = ws.model(id).unwrap().mesh.bounds().unwrap();
    assert!((old.size().x - 20.0).abs() < 1e-4);
    // Replace with another file: new name and shape.
    let other = write_cube(dir.path(), "b.stl", 5.0);
    let info = ws.insert(Workspace::read_replacement(&other).unwrap());
    assert_eq!(info.name, "b");
    assert!((info.report.bounds.size().x - 5.0).abs() < 1e-4);
    // A gone file says so.
    std::fs::remove_file(&other).unwrap();
    let gone = Workspace::read_again(&other, "b").unwrap_err();
    assert_eq!(gone.code, "sourceMissing");
    // A cube cannot get simpler than its 12 triangles' outline; it stays a closed box.
    let cube = ws.clone_mesh(info.id).unwrap();
    assert!(Workspace::simplified(&cube, 0.5).triangles.len() <= 12);
}

#[test]
fn builds_a_job_with_positions_and_overrides() {
    let dir = tempfile::tempdir().unwrap();
    let mut ws = Workspace::new(library());
    let id = ws.open(&write_cube(dir.path(), "a.stl", 20.0)).unwrap()[0].id;
    // Placed in the middle of the bed and lifted 5 mm: it must drop to the bed.
    let job = ws
        .build_job(
            &request(vec![PlacedRequest {
                id,
                matrix: translate(120.0, 120.0, 5.0),
                filament: 1,
                extras: Default::default(),
            }]),
            dir.path().join("w"),
        )
        .unwrap();
    let b = job.objects[0].mesh.bounds().unwrap();
    assert_eq!((b.min.x, b.min.y, b.min.z), (120.0, 120.0, 0.0));
    assert_eq!(job.process["wall_loops"], "3");
    assert_eq!(job.filaments.len(), 1);
}

#[test]
fn builds_a_job_with_object_settings_ranges_and_volumes() {
    let dir = tempfile::tempdir().unwrap();
    let mut ws = Workspace::new(library());
    let id = ws.open(&write_cube(dir.path(), "a.stl", 20.0)).unwrap()[0].id;
    let hole = ws.open(&write_cube(dir.path(), "b.stl", 5.0)).unwrap()[0].id;
    let extras = ExtrasRequest {
        settings: Overrides::from([("sparse_infill_density".into(), SettingValue::Number(40.0))]),
        ranges: vec![RangeRequest {
            from_z: 0.0,
            to_z: 4.0,
            settings: Overrides::from([("wall_loops".into(), SettingValue::Number(5.0))]),
        }],
        volumes: vec![VolumeRequest {
            id: hole,
            kind: VolumeKindRequest::Negative,
            matrix: translate(125.0, 125.0, 7.0),
            settings: Overrides::new(),
            filament: 0,
        }],
        layer_heights: Default::default(),
        paint: Default::default(),
        brim_ears: vec![(120.0, 140.0, 5.0)],
    };
    let job = ws
        .build_job(
            &request(vec![PlacedRequest {
                id,
                matrix: translate(120.0, 120.0, 5.0),
                filament: 1,
                extras,
            }]),
            dir.path().join("w"),
        )
        .unwrap();
    let e = &job.objects[0].extras;
    assert_eq!(e.settings["sparse_infill_density"], "40%");
    assert_eq!(e.ranges[0].settings["wall_loops"], "5");
    assert_eq!(e.volumes[0].kind, VolumeKind::Negative);
    assert_eq!((e.brim_ears[0].y, e.brim_ears[0].radius), (140.0, 5.0));
    // The object dropped 5 mm to the bed; its hole went with it.
    let b = e.volumes[0].mesh.bounds().unwrap();
    assert_eq!((b.min.x, b.min.z), (125.0, 2.0));
}

#[test]
fn suggests_adaptive_layers_for_a_part() {
    let dir = tempfile::tempdir().unwrap();
    let mut ws = Workspace::new(library());
    let id = ws.open(&write_cube(dir.path(), "a.stl", 20.0)).unwrap()[0].id;
    let p = ws
        .adaptive_layers(id, &translate(100.0, 100.0, 3.0), DEFAULT_MACHINE, 0.5)
        .unwrap();
    // A box has only flat faces and walls: thick layers all the way.
    assert!(p.iter().all(|&(_, h)| h > 0.2), "{p:?}");
    assert!((p.last().unwrap().0 - 20.0).abs() < 1e-3);
}

#[test]
fn refuses_objects_outside_the_bed_or_too_tall() {
    let dir = tempfile::tempdir().unwrap();
    let mut ws = Workspace::new(library());
    let id = ws.open(&write_cube(dir.path(), "a.stl", 20.0)).unwrap()[0].id;
    let err = ws
        .build_job(
            &request(vec![PlacedRequest {
                id,
                matrix: translate(250.0, 10.0, 0.0),
                filament: 1,
                extras: Default::default(),
            }]),
            dir.path().into(),
        )
        .unwrap_err();
    assert_eq!(err.code, "outsideBed");

    let tall = ws.open(&write_cube(dir.path(), "t.stl", 270.0)).unwrap()[0].id;
    let err = ws
        .build_job(
            &request(vec![PlacedRequest {
                id: tall,
                matrix: translate(0.0, 0.0, 0.0),
                filament: 1,
                extras: Default::default(),
            }]),
            dir.path().into(),
        )
        .unwrap_err();
    assert!(err.code == "tooTall" || err.code == "outsideBed");
}

#[test]
fn refuses_bad_settings_and_unknown_models() {
    let dir = tempfile::tempdir().unwrap();
    let ws = Workspace::new(library());
    let err = ws
        .build_job(
            &request(vec![PlacedRequest {
                id: 99,
                matrix: translate(0.0, 0.0, 0.0),
                filament: 1,
                extras: Default::default(),
            }]),
            dir.path().into(),
        )
        .unwrap_err();
    assert_eq!(err.code, "modelNotFound");

    let mut req = request(vec![]);
    req.overrides
        .insert("layer_height".into(), SettingValue::Number(3.0));
    assert_eq!(
        ws.build_job(&req, dir.path().into()).unwrap_err().code,
        "invalidSetting"
    );
}

#[test]
fn refuses_layers_thicker_than_the_nozzle() {
    let dir = tempfile::tempdir().unwrap();
    let mut ws = Workspace::new(library());
    let id = ws.open(&write_cube(dir.path(), "a.stl", 20.0)).unwrap()[0].id;
    let mut req = request(vec![PlacedRequest {
        id,
        matrix: translate(120.0, 120.0, 0.0),
        filament: 1,
        extras: Default::default(),
    }]);
    for (height, ok) in [(0.4, true), (0.41, false)] {
        req.overrides
            .insert("layer_height".into(), SettingValue::Number(height));
        let job = ws.build_job(&req, dir.path().join("w"));
        assert_eq!(
            job.map(|_| ()).map_err(|e| e.code),
            if ok { Ok(()) } else { Err("layerTooThick") }
        );
    }
}

#[test]
fn imports_orca_presets_onto_the_closest_profile() {
    let dir = tempfile::tempdir().unwrap();
    let (mut ws, _) = Workspace::new(library()).with_user_profiles(dir.path().join("profiles"));
    let file = dir.path().join("meu.json");
    std::fs::write(
        &file,
        r#"{"type": "process", "name": "0.12 fino", "inherits": "0.12mm Standard @BBL X1C",
            "layer_height": "0.12", "wall_loops": "4", "unknown_key": "1", "post_process": ["echo"]}"#,
    )
    .unwrap();
    let got = ws.import_profiles(&file, DEFAULT_MACHINE).unwrap();
    assert_eq!(got.len(), 1);
    assert_eq!(got[0].name, "0.12 fino");
    assert!(got[0].base.starts_with("0.12mm"), "{}", got[0].base);
    assert!(got[0].scripts_left_out);
    let p = ws.library.get(ProfileKind::Process, "0.12 fino").unwrap();
    assert_eq!(p.get_f64("wall_loops"), Some(4.0));
    assert!(p.user && !p.values.contains_key("unknown_key"));
    // Importing again keeps both.
    let again = ws.import_profiles(&file, DEFAULT_MACHINE).unwrap();
    assert_eq!(again[0].name, "0.12 fino (importado)");
    // A file with nothing usable says so.
    std::fs::write(&file, "{}").unwrap();
    assert_eq!(
        ws.import_profiles(&file, DEFAULT_MACHINE).unwrap_err().code,
        "profileImport"
    );
}

#[test]
fn saves_edits_and_deletes_user_profiles() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let (mut ws, errors) =
        Workspace::new(library()).with_user_profiles(dir.path().join("profiles"));
    assert!(errors.is_empty());
    let changes = |v: Value| v.as_object().unwrap().clone();

    // A printer with a taller frame keeps the Kobra 4's filaments and processes.
    let saved = ws
        .save_user_profile(
            ProfileKind::Machine,
            DEFAULT_MACHINE,
            "Minha Kobra",
            &changes(json!({"printable_height": 300})),
        )
        .unwrap();
    assert!(saved.user);
    assert_eq!(saved.base.as_deref(), Some(DEFAULT_MACHINE));
    let setup = ws.printer_setup("Minha Kobra").unwrap();
    assert_eq!(setup.machine.max_height, 300.0);
    assert!(setup.machine.user);
    assert_eq!(setup.default_filament, DEFAULT_FILAMENT);
    assert!(ws.printers().iter().any(|p| p.name == "Minha Kobra"));

    // Filament edits, then saving again under the same name updates it.
    ws.save_user_profile(
        ProfileKind::Filament,
        DEFAULT_FILAMENT,
        "Meu PLA",
        &changes(json!({"nozzle_temperature": 210})),
    )
    .unwrap();
    let again = ws
        .save_user_profile(
            ProfileKind::Filament,
            "Meu PLA",
            "Meu PLA",
            &changes(json!({"nozzle_temperature": 215})),
        )
        .unwrap();
    assert_eq!(again.values["nozzle_temperature"], json!(215.0));
    // Another spelling is the same file on macOS and Windows: still one profile.
    let spelled = ws
        .save_user_profile(ProfileKind::Filament, "Meu PLA", "meu pla", &Map::new())
        .unwrap();
    assert_eq!(spelled.name, "Meu PLA");
    assert_eq!(ws.own_profile(ProfileKind::Process, "Meu PLA"), None);
    assert_eq!(again.base.as_deref(), Some(DEFAULT_FILAMENT));

    // The settings panel's values become a process preset.
    let process = ws
        .save_user_profile(
            ProfileKind::Process,
            DEFAULT_PROCESS,
            "Minha 0.20",
            &changes(json!({"wall_loops": 4})),
        )
        .unwrap();
    assert!(process.user);
    let setup = ws.printer_setup("Minha Kobra").unwrap();
    let mine = setup
        .processes
        .iter()
        .find(|p| p.name == "Minha 0.20")
        .unwrap();
    assert_eq!(mine.values["wall_loops"], SettingValue::Number(4.0));

    // Orca must accept the bundled process for the user's printer.
    let req = SliceRequest {
        tuning: Vec::new(),
        colors: Vec::new(),
        machine: "Minha Kobra".into(),
        process: DEFAULT_PROCESS.into(),
        overrides: Overrides::new(),
        filaments: vec!["Meu PLA".into()],
        nozzles: Vec::new(),
        objects: vec![],
        cost: CostInputs::default(),
        color_changes: Default::default(),
        manual_changes: false,
        calibration: Default::default(),
        flush: None,
    };
    let mut values = ws
        .library
        .get(ProfileKind::Process, &req.process)
        .unwrap()
        .values
        .clone();
    allow_printer(&mut values, &req.machine);
    assert!(
        values["compatible_printers"]
            .as_array()
            .unwrap()
            .contains(&json!("Minha Kobra"))
    );

    // The engine gets them as system profiles listing the user's printer.
    let dir2 = tempfile::tempdir().unwrap();
    let id = ws.open(&write_cube(dir2.path(), "c.stl", 10.0)).unwrap()[0].id;
    let mut req = req;
    req.objects = vec![PlacedRequest {
        id,
        matrix: translate(100.0, 100.0, 0.0),
        filament: 1,
        extras: Default::default(),
    }];
    let job = ws.build_job(&req, dir2.path().join("w")).unwrap();
    assert_eq!(job.machine["from"], json!("system"));
    assert_eq!(job.filaments[0]["from"], json!("system"));
    assert!(
        job.process["compatible_printers"]
            .as_array()
            .unwrap()
            .contains(&json!("Minha Kobra"))
    );

    // Reloading finds them; bundled names and bad values are refused.
    let (reloaded, errors) =
        Workspace::new(library()).with_user_profiles(dir.path().join("profiles"));
    assert!(errors.is_empty(), "{errors:?}");
    assert!(
        reloaded
            .profile_detail(ProfileKind::Filament, "Meu PLA")
            .unwrap()
            .user
    );
    let err = ws
        .save_user_profile(
            ProfileKind::Filament,
            DEFAULT_FILAMENT,
            DEFAULT_FILAMENT,
            &Map::new(),
        )
        .unwrap_err();
    assert_eq!(err.code, "profileNameTaken");
    let err = ws
        .save_user_profile(
            ProfileKind::Filament,
            DEFAULT_FILAMENT,
            "Quente",
            &changes(json!({"nozzle_temperature": 999})),
        )
        .unwrap_err();
    assert_eq!(err.code, "invalidSetting");

    ws.delete_user_profile(ProfileKind::Filament, "Meu PLA")
        .unwrap();
    assert!(ws.profile_detail(ProfileKind::Filament, "Meu PLA").is_err());
    assert!(!dir.path().join("profiles/filament/Meu PLA.json").exists());
    assert!(
        ws.delete_user_profile(ProfileKind::Filament, DEFAULT_FILAMENT)
            .is_err()
    );
}

/// Slices with the OrcaSlicer or Anycubic Slicer Next installed on this
/// computer, using a printer and a filament the user saved: the CLI must
/// accept them. Run on the Mac with `cargo test -p brixell-desktop -- --ignored`.
#[test]
#[ignore = "needs OrcaSlicer or Anycubic Slicer Next installed"]
fn installed_slicer_accepts_user_profiles() {
    use brixell_core::engine::{CancelToken, SlicerEngine};
    use serde_json::json;
    let install = brixell_orca_bridge::find_installations(None)
        .into_iter()
        .next()
        .expect("no slicer installed");
    let dir = tempfile::tempdir().unwrap();
    let (mut ws, _) = Workspace::new(library()).with_user_profiles(dir.path().join("profiles"));
    let changes = |v: Value| v.as_object().unwrap().clone();
    ws.save_user_profile(
        ProfileKind::Machine,
        DEFAULT_MACHINE,
        "Minha Kobra",
        &changes(json!({"z_hop": 0.2})),
    )
    .unwrap();
    ws.save_user_profile(
        ProfileKind::Filament,
        DEFAULT_FILAMENT,
        "Meu PLA",
        &changes(json!({"nozzle_temperature": 211})),
    )
    .unwrap();
    let id = ws.open(&write_cube(dir.path(), "cubo.stl", 20.0)).unwrap()[0].id;
    let mut req = request(vec![PlacedRequest {
        id,
        matrix: translate(120.0, 120.0, 0.0),
        filament: 1,
        extras: Default::default(),
    }]);
    req.machine = "Minha Kobra".into();
    req.filaments = vec!["Meu PLA".into()];
    let job = ws.build_job(&req, dir.path().join("w")).unwrap();
    let out = brixell_orca_bridge::OrcaEngine::new(install)
        .slice(&job, &CancelToken::default())
        .expect("the slicer refused the user's profiles");
    let gcode = std::fs::read_to_string(&out.gcode_path).unwrap();
    assert!(
        // Kobra 4 heats with its own G9111 line; the config block at the end lists it too.
        gcode.contains("M104 S211")
            || gcode.contains("M109 S211")
            || gcode.contains("extruderTemp=211")
            || gcode.contains("nozzle_temperature = 211"),
        "filament temperature not used"
    );
    assert!(out.summary.print_seconds > 0);
}

#[test]
fn splits_loose_pieces_into_parts() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("dois.stl");
    let mut both = brixell_mesh::Primitive::Cube.mesh(10.0);
    let far = both.transformed(&Transform {
        m: [
            [1.0, 0.0, 0.0, 30.0],
            [0.0, 1.0, 0.0, 0.0],
            [0.0, 0.0, 1.0, 0.0],
        ],
    });
    both.append(&far);
    brixell_mesh::write_stl(&both, std::fs::File::create(&path).unwrap()).unwrap();
    let mut ws = Workspace::new(library());
    let id = ws.open(&path).unwrap()[0].id;
    let parts = Workspace::split(ws.model(id).unwrap(), &translate(100.0, 100.0, 0.0)).unwrap();
    assert_eq!(parts.len(), 2);
    assert_eq!(parts[0].name, "dois 1");
    assert!(parts.iter().all(|p| p.report.is_watertight));
    // The cube is centred on x = 0, so in plate coordinates it starts at 95.
    assert!((parts[0].report.bounds.min.x - 95.0).abs() < 1e-3);

    let single = ws.open(&write_cube(dir.path(), "um.stl", 10.0)).unwrap()[0].id;
    assert_eq!(
        Workspace::split(ws.model(single).unwrap(), &translate(0.0, 0.0, 0.0))
            .unwrap_err()
            .code,
        "splitOnePiece"
    );
}

#[test]
fn cuts_a_placed_part_in_two() {
    let mut ws = Workspace::new(library());
    let cube = ws.add_primitive(Primitive::Cube, 20.0).unwrap();
    // Lifted 5 mm: the cut at z = 15 is 10 mm up the cube.
    let opts = |z: f32| CutOptions {
        origin: [0.0, 0.0, z],
        rotation: [0.0, 0.0, 0.0, 1.0],
        upper: Some(brixell_mesh::Placing::OnCut),
        lower: Some(brixell_mesh::Placing::Keep),
        joint: brixell_mesh::Joint::None,
    };
    let part = ws.model(cube.id).unwrap();
    let parts = Workspace::cut(part, &translate(0.0, 0.0, 5.0), &opts(15.0), "pino").unwrap();
    assert_eq!(parts.len(), 2);
    assert_eq!(parts[0].1.name, "Cubo (B)");
    for (_, p) in &parts {
        assert!(p.report.is_watertight);
        assert!(
            (p.report.volume_mm3 - 4000.0).abs() < 0.1,
            "{}",
            p.report.volume_mm3
        );
    }
    assert!(Workspace::cut(part, &translate(0.0, 0.0, 0.0), &opts(50.0), "pino").is_err());
}

#[test]
fn only_the_scripts_of_the_printer_run() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let mut ws = Workspace::new(library());
    let id = ws.add_primitive(Primitive::Cube, 20.0).unwrap().id;
    let req = request(vec![PlacedRequest {
        id,
        matrix: translate(120.0, 120.0, 0.0),
        filament: 1,
        extras: Default::default(),
    }]);
    let mut job = ws.build_job(&req, dir.path().join("w")).unwrap();
    job.machine
        .insert("post_process".into(), json!(["one\n two ", ""]));
    job.process.insert("post_process".into(), json!(["three"]));
    assert_eq!(take_post_process(&mut job), ["one", "two"]);
    assert!(!job.machine.contains_key("post_process"));
    assert!(!job.process.contains_key("post_process"));
}

#[test]
fn post_process_scripts_get_the_gcode_path() {
    let dir = tempfile::tempdir().unwrap();
    let gcode = dir.path().join("a b.gcode");
    std::fs::write(&gcode, "G1 X1\n").unwrap();
    let (edit, fail) = if cfg!(windows) {
        ("echo G1 X2>", "exit 1 &")
    } else {
        ("sed -i.bak 's/X1/X2/'", "false")
    };
    run_post_process(&[edit.to_owned()], &gcode).unwrap();
    assert_eq!(std::fs::read_to_string(&gcode).unwrap().trim(), "G1 X2");
    let err = run_post_process(&[fail.to_owned()], &gcode).unwrap_err();
    assert_eq!(err.code, "postProcessFailed");
}

#[test]
fn compares_two_profiles() {
    let ws = Workspace::new(library());
    let names: Vec<String> = ws
        .library
        .of_kind(ProfileKind::Filament)
        .take(2)
        .map(|p| p.name.clone())
        .collect();
    let diff = ws
        .compare_profiles(ProfileKind::Filament, &names[0], &names[1])
        .unwrap();
    assert!(diff.iter().all(|d| d.a != d.b && d.key != "name"));
    assert!(
        ws.compare_profiles(ProfileKind::Filament, &names[0], &names[0])
            .unwrap()
            .is_empty()
    );
}

#[test]
fn subtracts_one_placed_part_from_another() {
    let mut ws = Workspace::new(library());
    let a = ws.add_primitive(Primitive::Cube, 20.0).unwrap();
    let b = ws.add_primitive(Primitive::Cube, 20.0).unwrap();
    // The second cube 10 mm over: half of the first is left.
    let part = |id| ws.model(id).unwrap().clone();
    let out = Workspace::boolean(
        (&part(a.id), &translate(0.0, 0.0, 0.0)),
        &[(part(b.id), translate(10.0, 0.0, 0.0), BoolOp::Subtract)],
    )
    .unwrap();
    assert!(
        (out.report.volume_mm3 - 4000.0).abs() < 1.0,
        "{}",
        out.report.volume_mm3
    );
    let empty = Workspace::boolean(
        (&part(a.id), &translate(0.0, 0.0, 0.0)),
        &[(part(b.id), translate(100.0, 0.0, 0.0), BoolOp::Intersect)],
    );
    assert_eq!(empty.unwrap_err().code, "booleanEmpty");
}

#[test]
fn reads_only_gcode_it_sliced() {
    use brixell_core::cost::CostInputs;
    use brixell_core::engine::EngineInfo;
    let mut ws = Workspace::new(library());
    assert!(ws.gcode(None).is_err());
    let out = |p: &str| SliceOutput {
        gcode_path: PathBuf::from(p),
        summary: Default::default(),
        engine: EngineInfo {
            id: "test".into(),
            name: "Test".into(),
            version: None,
        },
    };
    ws.finish_slice(
        out("/slices/1/plate_1.gcode"),
        None,
        &CostInputs::default(),
        true,
    )
    .unwrap();
    ws.finish_slice(
        out("/slices/2/plate_1.gcode"),
        None,
        &CostInputs::default(),
        true,
    )
    .unwrap();
    assert_eq!(
        ws.gcode(None).unwrap(),
        Path::new("/slices/2/plate_1.gcode")
    );
    assert_eq!(
        ws.gcode(Some("/slices/1/plate_1.gcode")).unwrap(),
        Path::new("/slices/1/plate_1.gcode")
    );
    assert!(ws.gcode(Some("/etc/passwd")).is_err());
}

#[test]
fn primitives_and_duplicates_get_new_ids() {
    let mut ws = Workspace::new(library());
    let cube = ws.add_primitive(Primitive::Cube, 20.0).unwrap();
    assert_eq!(cube.name, "Cubo");
    assert!(cube.report.is_watertight);
    let copy = ws.duplicate(cube.id).unwrap();
    assert_ne!(copy.id, cube.id);
    assert_eq!(copy.report, cube.report);
    assert!(ws.add_primitive(Primitive::Sphere, 0.0).is_err());
}

#[test]
fn saves_and_reopens_a_project_with_parts_in_their_own_coordinates() {
    let dir = tempfile::tempdir().unwrap();
    let mut ws = Workspace::new(library());
    let cube = ws.add_primitive(Primitive::Cube, 20.0).unwrap();
    let mut matrix = translate(100.0, 80.0, 0.0);
    matrix[0] = -1.0; // mirrored on X
    let path = dir.path().join("plate.3mf");
    let app = serde_json::json!({ "process": "0.20", "objects": [{ "filament": 2 }] });
    let placed = |ws: &Workspace, matrix| {
        ws.placed(&[ProjectObject {
            id: cube.id,
            matrix,
        }])
        .unwrap()
    };
    Workspace::save_project(&path, &placed(&ws, matrix), app.clone()).unwrap();
    assert!(!dir.path().join("plate.3mf.part").exists());

    let (saved, models) = Workspace::read_project(&path).unwrap().unwrap();
    let models = ws.insert_all(models);
    assert_eq!(saved, app);
    assert_eq!(models.len(), 1);
    assert_eq!(models[0].name, "Cubo");
    let back = ws.model(models[0].id).unwrap().mesh.bounds().unwrap();
    let orig = ws.model(cube.id).unwrap().mesh.bounds().unwrap();
    assert!((back.min - orig.min).length() < 1e-3 && (back.max - orig.max).length() < 1e-3);
    assert!(models[0].report.is_watertight);

    // A plain 3MF is not a project.
    let plain = dir.path().join("plain.3mf");
    let mesh = ws.model(cube.id).unwrap().mesh.clone();
    brixell_mesh::write_3mf(
        std::fs::File::create(&plain).unwrap(),
        &[WriteItem {
            name: "x",
            mesh: &mesh,
            transform: Transform::IDENTITY,
        }],
        &[],
    )
    .unwrap();
    assert!(Workspace::read_project(&plain).unwrap().is_none());

    // Exporting as STL merges the parts where they sit.
    let stl = dir.path().join("plate.stl");
    Workspace::export_plate(&stl, &placed(&ws, translate(100.0, 0.0, 0.0))).unwrap();
    let loaded = brixell_mesh::load(&stl).unwrap();
    let b = loaded[0].mesh.bounds().unwrap();
    assert!(
        (b.center().x - 100.0 - ws.model(cube.id).unwrap().mesh.bounds().unwrap().center().x).abs()
            < 1e-3
    );
    assert!(Workspace::export_plate(&stl, &[]).is_err());
    assert!(
        brixell_mesh::load(&stl).is_ok(),
        "a refused export leaves the file alone"
    );
}

#[test]
fn lists_printers_by_brand_newest_first() {
    let ws = Workspace::new(library());
    let list = ws.printers();
    assert_eq!(list.len(), 101);
    assert_eq!(list[0].name, DEFAULT_MACHINE);
    assert!(list[0].cloud);
    let first_bambu = list.iter().position(|p| p.vendor == "Bambu Lab").unwrap();
    assert!(list[..first_bambu].iter().all(|p| p.vendor == "Anycubic"));
    assert_eq!(first_bambu, 37);
    // The nozzle it comes with stands for the model.
    assert_eq!(list[first_bambu].nozzle_diameter, 0.4);
}

#[test]
fn every_printer_opens_with_presets_of_its_own() {
    let ws = Workspace::new(library());
    for p in ws.printers() {
        let setup = ws.printer_setup(&p.name).unwrap();
        assert!(!setup.default_process.is_empty(), "{}", p.name);
        assert!(!setup.default_filament.is_empty(), "{}", p.name);
        for process in &setup.processes {
            let lacks = setup
                .settings
                .iter()
                .find(|d| !process.values.contains_key(d.id));
            assert!(lacks.is_none(), "{} lacks {lacks:?}", process.name);
        }
    }
}

#[test]
fn a_damaged_file_opens_ready_to_print() {
    let mut mesh = Primitive::Cylinder.mesh(20.0);
    let whole = mesh.report();
    mesh.triangles.remove(7);
    mesh.triangles[20].swap(1, 2);
    mesh.triangles.push([0, 0, 1]);
    assert!(!mesh.report().is_watertight);

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("damaged.stl");
    brixell_mesh::write_stl(&mesh, std::fs::File::create(&path).unwrap()).unwrap();

    let opened = Workspace::read_file_models(&path).unwrap().remove(0).model;
    assert!(opened.report.is_watertight, "{:?}", opened.report);
    assert!((opened.report.volume_mm3 - whole.volume_mm3).abs() < 0.01 * whole.volume_mm3);
    // Reading it again from disk gives the same part.
    let again = Workspace::read_again(&path, &opened.name).unwrap();
    assert_eq!(again.report(), opened.report);
    assert!(
        !Workspace::inspect_file(&path, 0.4, 45.0)
            .unwrap()
            .needs_repair
    );
}

#[test]
fn a_project_of_another_slicer_keeps_its_parts_colours_and_settings() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("sign.3mf");
    let object = |id: u32, paint: &str| {
        let mesh = Primitive::Cube.mesh(10.0);
        let vertices: String = mesh
            .vertices
            .iter()
            .map(|v| format!(r#"<vertex x="{}" y="{}" z="{}"/>"#, v.x, v.y, v.z))
            .collect();
        let triangles: String = mesh
            .triangles
            .iter()
            .map(|t| {
                let [a, b, c] = t;
                format!(r#"<triangle v1="{a}" v2="{b}" v3="{c}"{paint}/>"#)
            })
            .collect();
        format!(
            r#"<object id="{id}"><mesh><vertices>{vertices}</vertices><triangles>{triangles}</triangles></mesh></object>"#
        )
    };
    let root = format!(
        r#"<model unit="millimeter"><resources>{}{}<object id="3"><components><component objectid="1"/><component objectid="2" transform="1 0 0 0 1 0 0 0 1 20 0 0"/></components></object></resources><build><item objectid="3"/></build></model>"#,
        object(1, r#" paint_color="0C""#),
        object(2, "")
    );
    let setup = r#"<config><object id="3"><metadata key="name" value="Sign"/><metadata key="extruder" value="2"/><metadata key="wall_loops" value="4"/><metadata key="nobody_knows" value="1"/><part id="1" subtype="normal_part"/><part id="2" subtype="modifier_part"><metadata key="name" value="Strong"/><metadata key="sparse_infill_density" value="80%"/></part></object></config>"#;
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
    for (name, text) in [
        ("3D/3dmodel.model", root.as_str()),
        ("Metadata/model_settings.config", setup),
    ] {
        zip.start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        std::io::Write::write_all(&mut zip, text.as_bytes()).unwrap();
    }
    zip.finish().unwrap();

    let mut ws = Workspace::default();
    let opened = Workspace::read_file_models(&path).unwrap();
    let (models, details) = ws.insert_opened(opened);
    assert_eq!((models.len(), details.len()), (1, 1));
    let sign = &details[0];
    assert_eq!((sign.id, sign.filament), (models[0].id, 2));
    assert_eq!(models[0].report.triangle_count, sign.paint.color.len());
    assert_eq!(sign.settings.keys().collect::<Vec<_>>(), ["wall_loops"]);
    let part = &sign.volumes[0];
    assert_eq!(part.model.name, "Strong");
    assert_eq!(part.kind, brixell_mesh::PartKind::Modifier);
    assert!(part.settings.contains_key("sparse_infill_density"));
    assert!(part.model.report.bounds.min.x > models[0].report.bounds.max.x);
    // Reading it again from disk gives the part without what is attached to it.
    let again = Workspace::read_again(&path, "Sign").unwrap();
    assert_eq!(again.report(), models[0].report);
}

#[test]
fn a_made_sign_goes_to_the_plate_with_its_letters_and_loose_feet() {
    let piece = brixell_mesh::make(&brixell_mesh::MakerOptions {
        kind: brixell_mesh::MakerKind::DeskSign,
        text: "Ana".into(),
        second: String::new(),
        font: "Fredoka".into(),
        size: 120.0,
        holes: false,
    })
    .unwrap();
    let (feet, opened): (Vec<_>, Vec<_>) = Workspace::made_to_open(piece, "Ana", "foot")
        .into_iter()
        .unzip();
    assert_eq!(feet, [false, true, true]);
    let mut ws = Workspace::default();
    let (models, details) = ws.insert_opened(opened);
    let names: Vec<_> = models.iter().map(|m| m.name.as_str()).collect();
    assert_eq!(names, ["Ana", "Ana · foot", "Ana · foot"]);
    let letters = &details[0].volumes[0];
    assert_eq!((details[0].filament, letters.filament), (1, 2));
    assert!(letters.model.report.bounds.max.z > models[0].report.bounds.max.z);
    assert!(models.iter().all(|m| m.report.is_watertight));
}

#[test]
fn the_rings_of_a_secret_key_ring_are_one_object_in_two_colors() {
    let piece = brixell_mesh::make(&brixell_mesh::MakerOptions {
        kind: brixell_mesh::MakerKind::Secret,
        text: "Ana".into(),
        second: String::new(),
        font: "Lilita One".into(),
        size: 58.0,
        holes: false,
    })
    .unwrap();
    let opened = Workspace::made_to_open(piece, "Ana", "foot");
    assert_eq!(opened.len(), 1);
    let mut ws = Workspace::default();
    let (models, details) = ws.insert_opened(opened.into_iter().map(|(_, o)| o).collect());
    let (base, letters) = (ws.model(models[0].id).unwrap(), &details[0].volumes);
    assert_eq!(brixell_mesh::split_parts(&base.mesh).len(), 4);
    assert_eq!((letters.len(), letters[0].filament), (1, 2));
}

#[test]
fn the_picture_of_a_project_is_its_first_plate_in_its_colours() {
    let dir = tempfile::tempdir().unwrap();
    let mut ws = Workspace::new(library());
    let cube = ws.add_primitive(Primitive::Cube, 20.0).unwrap();
    let at = |x| ProjectObject {
        id: cube.id,
        matrix: translate(x, 80.0, 0.0),
    };
    let picture = |name: &str, objects: &[ProjectObject], app| {
        let path = dir.path().join(name);
        Workspace::save_project(&path, &ws.placed(objects).unwrap(), app).unwrap();
        file_picture(&path).unwrap()
    };
    let slots = serde_json::json!([{ "color": "#ff0000" }, { "color": "#0000ff" }]);
    let part = |filament, plate| serde_json::json!({ "filament": filament, "plate": plate });
    let alone = picture(
        "one.3mf",
        &[at(100.0)],
        serde_json::json!({ "slots": slots, "objects": [part(2, 0)] }),
    );
    // Another plate and a volume, which comes after the parts, don't show.
    let many = picture(
        "many.3mf",
        &[at(400.0), at(100.0), at(130.0)],
        serde_json::json!({ "slots": slots, "objects": [part(1, 2), part(2, 1)] }),
    );
    assert!(alone == many);
    let red = picture(
        "red.3mf",
        &[at(100.0)],
        serde_json::json!({ "slots": slots, "objects": [part(1, 0)] }),
    );
    assert!(red != alone);
}
