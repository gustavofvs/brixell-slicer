//! The slicer's functions run end to end without a window: the same workspace
//! calls the app makes, then a real slice with the Brixell engine, and checks on
//! the G-code that comes out. This is the test the Mac would do by hand.

use std::path::{Path, PathBuf};

use brixell_core::engine::CancelToken;
use brixell_core::profiles::{ProfileKind, ProfileLibrary};
use brixell_core::settings::SettingValue;
use brixell_engine::BrixellEngine;
use brixell_mesh::{
    BoolOp, CalibrationShape, Connector, ConnectorKind, ConnectorShape, CutOptions, Joint, Placing,
    Primitive, TextOptions,
};

use crate::workspace::{
    DEFAULT_MACHINE, ExtrasRequest, PaintRequest, PlacedRequest, SliceRequest, VolumeKindRequest,
    VolumeRequest, Workspace,
};

const PROCESS: &str = "0.20mm Standard @Anycubic Kobra 4 0.4 nozzle";
const FILAMENT: &str = "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle";

fn workspace() -> Workspace {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../resources/profiles");
    Workspace::new(ProfileLibrary::load_dir(&dir).unwrap())
}

/// Column-major, like three.js: scale, then move.
fn matrix(x: f32, y: f32, z: f32, scale_z: f32) -> [f32; 16] {
    [
        1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, scale_z, 0.0, x, y, z, 1.0,
    ]
}

fn placed(id: u32, m: [f32; 16], extras: ExtrasRequest) -> PlacedRequest {
    PlacedRequest {
        id,
        matrix: m,
        filament: 1,
        extras,
    }
}

fn request(objects: Vec<PlacedRequest>) -> SliceRequest {
    SliceRequest {
        tuning: Vec::new(),
        colors: Vec::new(),
        machine: DEFAULT_MACHINE.into(),
        process: PROCESS.into(),
        overrides: Default::default(),
        filaments: vec![FILAMENT.into()],
        nozzles: Vec::new(),
        objects,
        cost: Default::default(),
        color_changes: Default::default(),
        manual_changes: false,
        calibration: Default::default(),
        flush: None,
    }
}

fn slice(ws: &Workspace, req: &SliceRequest, dir: &Path) -> String {
    let job = ws.build_job(req, dir.join("w")).unwrap();
    BrixellEngine::new()
        .slice_to_string(&job, &CancelToken::default())
        .expect("the engine refused the plate")
        .0
}

fn work_dir() -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().to_path_buf();
    (dir, path)
}

/// The layer whose `;Z:` is closest to `z`.
fn layer_at(gcode: &str, z: f64) -> &str {
    gcode
        .split(";LAYER_CHANGE")
        .skip(1)
        .min_by(|a, b| {
            let dz = |l: &str| {
                let v: f64 = l
                    .lines()
                    .find_map(|s| s.strip_prefix(";Z:"))
                    .and_then(|s| s.trim().parse().ok())
                    .unwrap_or(f64::MAX);
                (v - z).abs()
            };
            dz(a).total_cmp(&dz(b))
        })
        .unwrap()
}

/// Where the nozzle lays plastic in one layer.
fn extrusion_points(layer: &str) -> Vec<(f64, f64)> {
    let (mut x, mut y) = (0.0, 0.0);
    let mut out = Vec::new();
    for line in layer.lines() {
        let line = line.split(';').next().unwrap_or("");
        if !(line.starts_with("G1 ") || line.starts_with("G2 ") || line.starts_with("G3 ")) {
            continue;
        }
        let mut e = 0.0;
        for word in line.split_whitespace().skip(1) {
            let (k, v) = word.split_at(1);
            let v: f64 = v.parse().unwrap_or(0.0);
            match k {
                "X" => x = v,
                "Y" => y = v,
                "E" => e = v,
                _ => {}
            }
        }
        if e > 0.0 {
            out.push((x, y));
        }
    }
    out
}

#[test]
fn a_negative_cylinder_makes_a_hole() {
    let (_d, dir) = work_dir();
    let mut ws = workspace();
    let block = ws.add_primitive(Primitive::Cube, 30.0).unwrap();
    let rod = ws.add_primitive(Primitive::Cylinder, 10.0).unwrap();
    let b = block.report.bounds;
    let (cx, cy) = (
        100.0 + (b.min.x + b.max.x) / 2.0,
        100.0 + (b.min.y + b.max.y) / 2.0,
    );
    let r = rod.report.bounds;
    let (rx, ry) = ((r.min.x + r.max.x) / 2.0, (r.min.y + r.max.y) / 2.0);
    let extras = ExtrasRequest {
        volumes: vec![VolumeRequest {
            id: rod.id,
            kind: VolumeKindRequest::Negative,
            // Through the whole block: 10 mm tall rod stretched to 40.
            matrix: matrix(cx - rx, cy - ry, -5.0 - b.min.z, 4.0),
            settings: Default::default(),
            filament: 0,
        }],
        ..Default::default()
    };
    let req = request(vec![placed(
        block.id,
        matrix(100.0, 100.0, -b.min.z, 1.0),
        extras,
    )]);
    let gcode = slice(&ws, &req, &dir);
    let pts = extrusion_points(layer_at(&gcode, 15.0));
    assert!(pts.len() > 20, "middle layer is empty");
    let (cx, cy) = (f64::from(cx), f64::from(cy));
    let inside = pts
        .iter()
        .filter(|(x, y)| ((x - cx).powi(2) + (y - cy).powi(2)).sqrt() < 4.0)
        .count();
    assert_eq!(inside, 0, "plastic inside the hole");
    // The hole has its own wall: points right around radius 5.
    assert!(
        pts.iter()
            .any(|(x, y)| (((x - cx).powi(2) + (y - cy).powi(2)).sqrt() - 5.2).abs() < 0.5),
        "no wall around the hole"
    );
}

#[test]
fn adaptive_layers_change_the_layer_height() {
    let (_d, dir) = work_dir();
    let mut ws = workspace();
    let ball = ws.add_primitive(Primitive::Sphere, 30.0).unwrap();
    let lift = -ball.report.bounds.min.z;
    let m = matrix(100.0, 100.0, lift, 1.0);
    let heights = ws
        .adaptive_layers(ball.id, &m, DEFAULT_MACHINE, 0.5)
        .unwrap();
    assert!(heights.len() > 3);
    let extras = ExtrasRequest {
        layer_heights: heights,
        ..Default::default()
    };
    let gcode = slice(&ws, &request(vec![placed(ball.id, m, extras)]), &dir);
    let mut seen: Vec<String> = gcode
        .lines()
        .filter_map(|l| l.strip_prefix(";HEIGHT:"))
        .map(str::to_owned)
        .collect();
    seen.sort();
    seen.dedup();
    assert!(seen.len() >= 3, "layer heights did not vary: {seen:?}");
}

/// A pillar with a wide slab on top, joined into one part.
fn mushroom(ws: &mut Workspace) -> u32 {
    let pillar = ws.add_primitive(Primitive::Cube, 20.0).unwrap();
    let slab = ws.add_primitive(Primitive::Cube, 40.0).unwrap();
    let (p, s) = (pillar.report.bounds, slab.report.bounds);
    let base = matrix(110.0 - p.min.x, 110.0 - p.min.y, -p.min.z, 1.0);
    let top = matrix(100.0 - s.min.x, 100.0 - s.min.y, 19.0 - s.min.z, 1.0);
    let slab = ws.model(slab.id).unwrap().clone();
    let pillar = ws.model(pillar.id).unwrap().clone();
    let joined = Workspace::boolean((&pillar, &base), &[(slab, top, BoolOp::Union)]).unwrap();
    let joined = ws.insert(joined);
    assert!(joined.report.is_watertight, "union is not closed");
    let j = joined.report.bounds;
    assert!((j.max.z - 59.0).abs() < 0.01 && (j.size().x - 40.0).abs() < 0.01);
    joined.id
}

#[test]
fn union_joins_parts_and_painted_support_prints() {
    let (_d, dir) = work_dir();
    let mut ws = workspace();
    let id = mushroom(&mut ws);
    let identity = matrix(0.0, 0.0, 0.0, 1.0);
    // On its own the app holds the slab up; with supports off, nothing does.
    let mut req = request(vec![placed(id, identity, Default::default())]);
    assert!(slice(&ws, &req, &dir).contains(";TYPE:Support"));
    let off = [("enable_support".to_owned(), SettingValue::Bool(false))];
    req.overrides = off.into_iter().collect();
    let plain = slice(&ws, &req, &dir);
    assert!(!plain.contains(";TYPE:Support"), "support without paint");
    // Paint every face: the slab's underside gets support.
    let tris = Workspace::pack_mesh_bytes(&ws.clone_mesh(id).unwrap());
    let verts = u32::from_le_bytes(tris[..4].try_into().unwrap()) as usize;
    let count = (tris.len() - 8 - verts * 12) / 12;
    let extras = ExtrasRequest {
        paint: PaintRequest {
            support_enforce: (0..count as u32).collect(),
            ..Default::default()
        },
        ..Default::default()
    };
    req.objects = vec![placed(id, identity, extras)];
    let painted = slice(&ws, &req, &dir);
    assert!(painted.contains(";TYPE:Support"), "painted support missing");
}

#[test]
fn text_becomes_a_printable_part() {
    let (_d, dir) = work_dir();
    let mut ws = workspace();
    let font = brixell_mesh::font_families()
        .into_iter()
        .find(|f| {
            f.contains("DejaVu Sans")
                || f.contains("Liberation Sans")
                || f.contains("Arial")
                || f.contains("Segoe UI")
        })
        .or_else(|| brixell_mesh::font_families().into_iter().next())
        .expect("no fonts on this computer");
    let text = ws
        .add_text(&TextOptions {
            text: "Brixell".into(),
            font,
            size: 10.0,
            depth: 3.0,
            bold: false,
            italic: false,
            tag: None,
        })
        .unwrap();
    assert_eq!(text.name, "Brixell");
    let b = text.report.bounds;
    assert!(
        (b.size().z - 3.0).abs() < 0.01 && b.size().x > 30.0,
        "{b:?}"
    );
    let m = matrix(80.0 - b.min.x, 100.0 - b.min.y, -b.min.z, 1.0);
    let gcode = slice(
        &ws,
        &request(vec![placed(text.id, m, Default::default())]),
        &dir,
    );
    assert!(gcode.contains(";TYPE:Outer wall"));
    assert!(gcode.contains(";Z:3\n"), "top layer at 3 mm missing");
}

#[test]
fn tilted_cut_with_pins_gives_printable_halves() {
    let (_d, dir) = work_dir();
    let mut ws = workspace();
    let block = ws.add_primitive(Primitive::Cube, 40.0).unwrap();
    let b = block.report.bounds;
    let m = matrix(100.0 - b.min.x, 100.0 - b.min.y, -b.min.z, 1.0);
    let pin = |kind, x| Connector {
        kind,
        shape: ConnectorShape::Circle,
        tapered: false,
        x,
        y: 0.0,
        angle: 0.0,
        size: 5.0,
        depth: 5.0,
        size_tolerance: 0.1,
        depth_tolerance: 0.1,
        bulge: 0.15,
        slot: 0.3,
    };
    let half = 10.0_f32.to_radians();
    let opts = |kind| CutOptions {
        origin: [120.0, 120.0, 20.0],
        rotation: [half.sin(), 0.0, 0.0, half.cos()],
        upper: Some(Placing::OnCut),
        lower: Some(Placing::Keep),
        joint: Joint::Connectors {
            list: vec![pin(kind, -10.0), pin(kind, 10.0)],
            pins_on_upper: false,
        },
    };
    let parts = Workspace::cut(
        ws.model(block.id).unwrap(),
        &m,
        &opts(ConnectorKind::Plug),
        "pino",
    )
    .unwrap();
    let parts = ws.insert_all(parts.into_iter().map(|(_, m)| m).collect());
    assert_eq!(parts.len(), 2, "plug cut gives two halves");
    for p in &parts {
        assert!(p.report.is_watertight, "{} is open", p.name);
    }
    let dowel = ws.add_primitive(Primitive::Cube, 40.0).unwrap();
    let pieces = Workspace::cut(
        ws.model(dowel.id).unwrap(),
        &m,
        &opts(ConnectorKind::Dowel),
        "pino",
    )
    .unwrap();
    let pieces = ws.insert_all(pieces.into_iter().map(|(_, m)| m).collect());
    assert_eq!(pieces.len(), 4, "two halves and two loose pins");
    assert!(pieces[2].name.contains("pino"));

    // Every piece slices, side by side on the bed.
    let objects = parts
        .iter()
        .chain(&pieces)
        .enumerate()
        .map(|(i, p)| {
            let b = p.report.bounds;
            let (x, y) = (20.0 + 60.0 * (i % 3) as f32, 20.0 + 60.0 * (i / 3) as f32);
            placed(
                p.id,
                matrix(x - b.min.x, y - b.min.y, -b.min.z, 1.0),
                Default::default(),
            )
        })
        .collect();
    let gcode = slice(&ws, &request(objects), &dir);
    assert!(gcode.contains(";TYPE:Outer wall"));
}

#[test]
fn a_part_can_stand_on_what_is_attached_to_it() {
    let (_d, dir) = work_dir();
    let mut ws = workspace();
    let cube = ws.add_primitive(Primitive::Cube, 20.0).unwrap();
    let foot = ws.add_primitive(Primitive::Cube, 6.0).unwrap();
    let at = |r: &brixell_mesh::MeshReport, x: f32, y: f32, z: f32| {
        let b = r.bounds;
        let mid = |a: f32, c: f32| (a + c) / 2.0;
        matrix(
            x - mid(b.min.x, b.max.x),
            y - mid(b.min.y, b.max.y),
            z - b.min.z,
            1.0,
        )
    };
    // The cube starts 5 mm up, on a 6 mm foot at one side of it.
    let extras = ExtrasRequest {
        volumes: vec![VolumeRequest {
            id: foot.id,
            kind: VolumeKindRequest::Part,
            matrix: at(&foot.report, 106.0, 100.0, 0.0),
            settings: Default::default(),
            filament: 0,
        }],
        ..Default::default()
    };
    let job = ws
        .build_job(
            &request(vec![placed(
                cube.id,
                at(&cube.report, 100.0, 100.0, 5.0),
                extras,
            )]),
            dir.join("w"),
        )
        .unwrap();
    let low = |m: &brixell_mesh::Mesh| m.bounds().unwrap().min.z;
    let object = &job.objects[0];
    assert!(
        (low(&object.mesh) - 5.0).abs() < 1e-4,
        "the cube was dropped"
    );
    assert!(low(&object.extras.volumes[0].mesh).abs() < 1e-4);
    let gcode = BrixellEngine::new()
        .slice_to_string(&job, &CancelToken::default())
        .unwrap()
        .0;
    let top = gcode
        .lines()
        .filter_map(|l| l.strip_prefix(";Z:")?.parse::<f64>().ok())
        .fold(0.0, f64::max);
    assert!((top - 25.0).abs() < 0.11, "{top}");
}

#[test]
fn temperature_tower_sets_each_block() {
    let (_d, dir) = work_dir();
    let mut ws = workspace();
    let labels: Vec<String> = ["230", "225"].map(String::from).into();
    let tower = ws
        .add_calibration(CalibrationShape::TemperatureTower, &labels, 20.0, "Torre")
        .unwrap();
    let b = tower.report.bounds;
    let mut req = request(vec![placed(
        tower.id,
        matrix(100.0 - b.min.x, 100.0 - b.min.y, -b.min.z, 1.0),
        Default::default(),
    )]);
    let bands: Vec<brixell_core::calibration::Band> =
        serde_json::from_str(r#"[{"z":0,"temperature":230},{"z":10,"temperature":225}]"#).unwrap();
    req.calibration = Some(crate::workspace::CalibrationRequest {
        bands: bands.clone(),
        max_volumetric_speed: None,
        layer_time: None,
    });
    let job = ws.build_job(&req, dir.join("w")).unwrap();
    let (flavor, retraction) = crate::workspace::calibration_inputs(&job);
    let gcode = BrixellEngine::new()
        .slice_to_string(&job, &CancelToken::default())
        .unwrap()
        .0;
    let done = brixell_core::calibration::apply(&gcode, &bands, &flavor, retraction).unwrap();
    let s230 = done.find("M104 S230").expect("M104 S230 missing");
    let s225 = done.find("M104 S225").expect("M104 S225 missing");
    assert!(s230 < s225, "225 must come after 230");
    // 225 starts on the first layer above 10 mm, and the profile's own
    // temperature for later layers never undoes a block.
    let above = done.find(";Z:10.2\n").expect("layer above 10 mm");
    assert!(s225 > above, "225 starts a layer early");
    let body = &done[s230..done.find("M104 S0").unwrap_or(done.len())];
    assert!(
        body.lines()
            .filter(|l| l.starts_with("M104 S") || l.starts_with("M109 S"))
            .all(|l| l.ends_with("S230") || l.ends_with("S225")),
        "another temperature slipped in"
    );
}

#[test]
fn compares_two_process_profiles() {
    let ws = workspace();
    let diff = ws
        .compare_profiles(
            ProfileKind::Process,
            PROCESS,
            "0.28mm Standard @Anycubic Kobra 4 0.4 nozzle",
        )
        .unwrap();
    let lh = diff
        .iter()
        .find(|d| d.key == "layer_height")
        .expect("layer height should differ");
    assert_eq!(lh.a.as_deref(), Some("0.2"));
    assert_eq!(lh.b.as_deref(), Some("0.28"));
    assert!(diff.iter().all(|d| d.a != d.b));
}

#[test]
fn kobra4_combo_multicolor_with_pauses_and_cloud_prepare_is_print_ready() {
    use crate::workspace::FlushRequest;
    use brixell_anycubic_cloud::{SlotMapping, prepare_gcode};
    use brixell_core::cost::CostInputs;
    use brixell_core::engine::SlicerEngine;

    let (_d, dir) = work_dir();
    let mut ws = workspace();
    let tall = ws.add_primitive(Primitive::Cube, 16.0).unwrap();
    let short = ws.add_primitive(Primitive::Cube, 10.0).unwrap();
    let tb = tall.report.bounds;
    let sb = short.report.bounds;

    let mut req = request(vec![
        PlacedRequest {
            id: tall.id,
            matrix: matrix(90.0 - tb.min.x, 110.0 - tb.min.y, -tb.min.z, 1.0),
            filament: 1,
            extras: Default::default(),
        },
        PlacedRequest {
            id: short.id,
            matrix: matrix(150.0 - sb.min.x, 110.0 - sb.min.y, -sb.min.z, 1.0),
            filament: 3,
            extras: Default::default(),
        },
    ]);
    req.filaments = vec![FILAMENT.into(); 3];
    req.color_changes = vec![(12.0, 2)];
    req.flush = Some(FlushRequest {
        volumes: vec![0.0, 200.0, 260.0, 220.0, 0.0, 240.0, 280.0, 220.0, 0.0],
        multiplier: 1.0,
    });
    let cost_inputs = CostInputs {
        price_per_kg: vec![100.0, 140.0, 180.0],
        ..Default::default()
    };

    let job = ws.build_job(&req, dir.join("kobra4")).unwrap();
    let out = BrixellEngine::new()
        .slice(&job, &CancelToken::default())
        .unwrap();
    let result = ws.finish_slice(out, None, &cost_inputs, true).unwrap();

    let raw = std::fs::read_to_string(&result.gcode_path).unwrap();
    let pause_cmd = ws.pause_gcode(DEFAULT_MACHINE);
    assert_eq!(pause_cmd, "M600");
    let with_pause = brixell_core::gcode::insert_pauses(&raw, &[6.0], &pause_cmd);

    let mapping = vec![
        SlotMapping {
            filament: 0,
            slot: 0,
            material: "PLA".into(),
            color: [255, 255, 255],
            grams: result.summary.grams_per_filament[0],
        },
        SlotMapping {
            filament: 1,
            slot: 1,
            material: "PLA".into(),
            color: [255, 80, 0],
            grams: result.summary.grams_per_filament[1],
        },
        SlotMapping {
            filament: 2,
            slot: 2,
            material: "PLA".into(),
            color: [0, 120, 255],
            grams: result.summary.grams_per_filament[2],
        },
    ];
    let prepared = String::from_utf8(prepare_gcode(with_pause.into_bytes(), &mapping)).unwrap();

    // 1. ACE paint_info header with all 3 slots.
    let paint_line = prepared.lines().next().expect("paint_info header missing");
    assert!(paint_line.starts_with("; paint_info = ["));
    let paint_json: serde_json::Value =
        serde_json::from_str(paint_line.strip_prefix("; paint_info = ").unwrap()).unwrap();
    let paint_indices: Vec<i64> = paint_json
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v["paint_index"].as_i64().unwrap())
        .collect();
    assert_eq!(paint_indices, vec![0, 1, 2]);

    // 2. Header metadata, embedded thumbnail, Kobra 4 startup & ACE tools.
    assert!(prepared.contains("; HEADER_BLOCK_START"));
    assert!(prepared.contains("; max_z_height:"));
    assert!(prepared.contains("; HEADER_BLOCK_END"));
    assert!(prepared.contains("; thumbnail begin 230x110"));
    assert!(prepared.contains("; thumbnail end"));
    assert!(prepared.contains("G9111 bedTemp=60 extruderTemp=220"));
    assert!(prepared.contains("\nM83\n"));
    for tool in ["T0", "T1", "T2"] {
        assert!(
            prepared.lines().any(|l| l.trim() == tool),
            "missing tool change {tool}"
        );
    }

    // 3. No unexpanded template placeholders outside the paint_info JSON header.
    for line in prepared.lines().skip(1) {
        assert!(
            !line.contains('{') && !line.contains('}'),
            "unexpanded brace template: {line}"
        );
        for token in [
            "[layer",
            "[next_extruder",
            "[initial_",
            "[bed_temperature",
            "[first_layer_temperature",
        ] {
            assert!(!line.contains(token), "unexpanded token {token}: {line}");
        }
    }

    // 4. Pause inserted exactly once at Z=6 before EXCLUDE_OBJECT_START / unretract.
    let lines: Vec<&str> = prepared.lines().collect();
    let m600_lines: Vec<usize> = lines
        .iter()
        .enumerate()
        .filter_map(|(i, l)| (l.trim() == "M600").then_some(i))
        .collect();
    assert_eq!(m600_lines.len(), 1, "expected exactly one M600 pause");
    let pause_idx = m600_lines[0];
    let z6_idx = lines
        .iter()
        .position(|l| l.trim() == ";Z:6")
        .expect("layer Z:6 missing");
    assert!(pause_idx > z6_idx);
    let next_move = lines[pause_idx + 1];
    assert!(
        next_move.starts_with("EXCLUDE_OBJECT_START")
            || next_move.starts_with(";TYPE:")
            || next_move.contains(" X")
            || next_move.contains(" Y"),
        "unexpected line after M600: {next_move}"
    );
    assert!(
        lines[z6_idx..pause_idx]
            .iter()
            .any(|l| l.starts_with("G1 Z6")),
        "missing G1 Z6 before M600"
    );

    // 5. Anycubic Cloud statistics block.
    assert!(prepared.contains("; statistics = begin"));
    assert!(prepared.contains("; used_filament ="));
    assert!(prepared.contains("; print_time ="));
    assert!(prepared.contains("; model_size ="));
    assert!(prepared.contains("; total_layers ="));
    assert!(prepared.contains("; statistics = end"));

    // 6. Summary, purge accounting, preview toolpaths, and real cost.
    let summary = brixell_core::gcode::summarize(&prepared);
    assert_eq!(summary.grams_per_filament.len(), 3);
    assert!(
        summary.grams_per_filament.iter().all(|&g| g > 0.0),
        "expected all 3 slots used: {:?}",
        summary.grams_per_filament
    );
    assert!(summary.filament_changes > 0);
    assert!(summary.purge_grams > 0.0);

    let paths = brixell_core::gcode::toolpaths(&prepared);
    assert_eq!(paths.len(), summary.layer_count as usize);
    for t in 0u8..3 {
        assert!(
            paths.iter().any(|l| l.tools.contains(&t)),
            "preview missing tool {t}"
        );
    }

    let expected_filament_cost: f64 = result
        .summary
        .grams_per_filament
        .iter()
        .zip(&cost_inputs.price_per_kg)
        .map(|(g, p)| g * p / 1000.0)
        .sum();
    assert!(
        (result.cost.filament - expected_filament_cost).abs() <= 0.02,
        "filament cost mismatch: got {}, expected {}",
        result.cost.filament,
        expected_filament_cost
    );
}

#[test]
fn compares_what_filaments_print_with() {
    let ws = workspace();
    let diff = ws
        .compare_profiles(
            ProfileKind::Filament,
            FILAMENT,
            "Anycubic ABS @Anycubic Kobra 4 0.4 nozzle",
        )
        .unwrap();
    // Anycubic leaves 205 °C in ABS's plain key and prints with the nozzle's copy.
    let heat = diff.iter().find(|d| d.key == "nozzle_temperature").unwrap();
    assert_eq!(heat.b.as_deref(), Some("270"));
    assert!(!diff.iter().any(|d| d.key.ends_with("_HS")));
    assert!(!diff.iter().any(|d| d.key.ends_with("_BRASS")));
}

#[test]
fn every_example_of_ours_slices_as_it_says() {
    let (_d, dir) = work_dir();
    let mut ws = workspace();
    let part = ws.add_primitive(Primitive::Cylinder, 20.0).unwrap();
    let m = matrix(100.0, 100.0, -part.report.bounds.min.z, 1.0);
    let examples = ws.shared_examples(DEFAULT_MACHINE).unwrap();
    assert_eq!(examples.len(), 6);
    for (id, view) in examples {
        let mut req = request(vec![placed(part.id, m, ExtrasRequest::default())]);
        req.process = view.setup.process.base.clone();
        req.overrides = view.setup.process.values.clone();
        let gcode = slice(&ws, &req, &dir.join(&id));
        let layers = gcode.matches(";LAYER_CHANGE").count();
        let has = |feature: &str| gcode.contains(&format!(";TYPE:{feature}"));
        match id.as_str() {
            "vase" => assert!(!has("Inner wall") && !has("Sparse infill")),
            "smoothTop" => assert!(has("Ironing")),
            "draft" => assert!(layers < 80, "{layers}"),
            _ => assert!(has("Inner wall") && has("Sparse infill"), "{id}"),
        }
    }
}
