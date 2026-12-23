mod scene;

use brixell_bed_check::{Calibration, CalibrationError, Reason, Status, judge};
use scene::{PLATE, Part, Scene};

fn part(x: f64, y: f64, size: [f64; 3], color: [f64; 3]) -> Part {
    Part {
        at: [x, y],
        size,
        color,
    }
}

fn save(name: &str, scene: &Scene) {
    if let Ok(dir) = std::env::var("BED_SCENES") {
        for (i, shot) in scene.round(9).iter().enumerate() {
            let (w, h) = shot.frame.size();
            let mut out = format!("P6 {w} {h} 255\n").into_bytes();
            out.extend(shot.frame.rgb());
            std::fs::write(format!("{dir}/{name}-{i}.ppm"), out).unwrap();
        }
    }
}

#[test]
fn an_empty_plate_is_clear_again_and_again() {
    let scene = Scene::default();
    save("empty", &scene);
    let calibration = scene.calibrate().unwrap();
    for seed in 10..22 {
        let report = judge(&calibration, &scene.round(seed));
        assert_eq!(report.status, Status::Clear, "{seed}: {report:?}");
        assert_eq!(report.coverage, 1.0);
    }
}

#[test]
fn finds_parts_of_every_colour() {
    let scene = Scene::default();
    let calibration = scene.calibrate().unwrap();
    let black_part = part(110.0, 120.0, [20.0, 20.0, 10.0], [38.0, 38.0, 40.0]);
    save("black", &scene.with(black_part));
    for (name, p) in [
        (
            "orange cube",
            part(120.0, 120.0, [20.0; 3], [230.0, 110.0, 30.0]),
        ),
        (
            "white crumb",
            part(200.0, 60.0, [6.0, 6.0, 3.0], [235.0; 3]),
        ),
        ("black on black", black_part),
        // Same colour as the plate: only its sides and shadow give it away.
        (
            "plate colour",
            part(60.0, 180.0, [30.0, 30.0, 15.0], [58.0, 57.0, 60.0]),
        ),
        (
            "tall and thin",
            part(30.0, 230.0, [8.0, 8.0, 120.0], [60.0, 60.0, 65.0]),
        ),
        (
            "flat sheet",
            part(20.0, 20.0, [120.0, 90.0, 0.6], [80.0, 82.0, 90.0]),
        ),
        (
            "covers it all",
            part(2.0, 2.0, [256.0, 256.0, 2.0], [70.0, 70.0, 72.0]),
        ),
    ] {
        let report = judge(&calibration, &scene.with(p).round(30));
        assert_ne!(report.status, Status::Clear, "{name}: {report:?}");
        println!(
            "{name}: {:?} {:.2} {:?}",
            report.status, report.score, report.area
        );
    }
}

#[test]
fn says_where_the_part_is() {
    let scene = Scene::default();
    let calibration = scene.calibrate().unwrap();
    let report = judge(
        &calibration,
        &scene
            .with(part(200.0, 40.0, [20.0, 20.0, 5.0], [230.0, 40.0, 40.0]))
            .round(31),
    );
    assert_eq!(report.status, Status::Occupied);
    let area = report.area.unwrap();
    assert!(area.x <= 210.0 && area.x + area.width >= 210.0, "{area:?}");
    assert!(area.y <= 50.0 && area.y + area.depth >= 50.0, "{area:?}");
    assert!(report.best_pose_mm.is_some() && report.outline.is_some());
}

#[test]
fn room_light_may_change_a_little() {
    let scene = Scene::default();
    let calibration = scene.calibrate().unwrap();
    for exposure in [0.75, 0.9, 1.15, 1.3] {
        let lit = Scene {
            exposure,
            ..scene.clone()
        };
        let report = judge(&calibration, &lit.round(40));
        println!(
            "light {exposure}: {:?} {:.2} {:?}",
            report.status, report.score, report.reasons
        );
        assert_ne!(report.status, Status::Occupied, "{exposure}: {report:?}");
        let with = lit.with(part(120.0, 100.0, [20.0; 3], [40.0; 3]));
        assert_ne!(
            judge(&calibration, &with.round(41)).status,
            Status::Clear,
            "{exposure}"
        );
    }
}

/// The Kobra 4's camera turned bluer between two pictures of the same plate.
#[test]
fn the_cameras_own_colour_changes_dont_matter() {
    let scene = Scene::default();
    let calibration = scene.calibrate().unwrap();
    let bluer = Scene { blue: 4.0, ..scene };
    let report = judge(&calibration, &bluer.round(45));
    assert_eq!(report.status, Status::Clear, "{report:?}");
    let with = bluer.with(part(120.0, 100.0, [20.0, 20.0, 5.0], [58.0, 57.0, 90.0]));
    assert_ne!(judge(&calibration, &with.round(46)).status, Status::Clear);
}

#[test]
fn someone_walking_behind_doesnt_matter() {
    let scene = Scene::default();
    let calibration = scene.calibrate().unwrap();
    let busy = Scene {
        visitor: true,
        ..scene
    };
    let report = judge(&calibration, &busy.round(50));
    assert_ne!(report.status, Status::Occupied, "{report:?}");
}

#[test]
fn darkness_is_never_clear() {
    let scene = Scene::default();
    let calibration = scene.calibrate().unwrap();
    let night = Scene {
        exposure: 0.12,
        ..scene
    };
    let report = judge(&calibration, &night.round(60));
    assert_eq!(report.status, Status::Uncertain);
    assert!(report.reasons.contains(&Reason::TooDark), "{report:?}");
}

/// The printer's own body hides part of the plate: never "clear", but parts in
/// sight are found and the answer says where to look.
#[test]
fn a_plate_partly_behind_the_printer() {
    let scene = Scene::kobra4();
    save("kobra4", &scene);
    let calibration = scene.calibrate().unwrap();
    let empty = judge(&calibration, &scene.round(47));
    println!("kobra 4: {:.2} {:?}", empty.coverage, empty.unseen);
    assert_eq!(empty.status, Status::Uncertain);
    assert_eq!(empty.reasons, [Reason::BlindSpot]);
    assert!(empty.unseen.contains(&[0, 2]), "{empty:?}");
    assert!(!empty.unseen.contains(&[1, 0]), "{empty:?}");
    for (x, y) in [(20.0, 20.0), (110.0, 120.0), (40.0, 220.0)] {
        let with = scene.with(part(x, y, [25.0, 25.0, 15.0], [30.0; 3]));
        let report = judge(&calibration, &with.round(48));
        assert_eq!(report.status, Status::Occupied, "{x} {y}: {report:?}");
    }
    // The more it hides, the less the camera answers for.
    let mut last = empty.coverage;
    for x in [500.0, 450.0, 420.0, 400.0, 370.0, 340.0, 300.0] {
        let covered = Scene {
            housing: Some([x, x - 100.0]),
            ..scene.clone()
        };
        let coverage = match covered.calibrate() {
            Ok(calibration) => {
                let report = judge(&calibration, &covered.round(3));
                assert_eq!(report.status, Status::Uncertain, "{x}: {report:?}");
                report.coverage
            }
            Err(_) => 0.0,
        };
        println!("housing at {x}: {coverage:.2}");
        assert!(coverage <= last, "{x}: {coverage} after {last}");
        last = coverage;
    }
    assert_eq!(last, 0.0);
}

/// A black part looks just like a black plate where the picture has no light.
#[test]
fn a_plate_as_dark_as_the_camera_sees_is_a_blind_spot() {
    let scene = Scene {
        plate_color: [27.0, 27.0, 28.0],
        glare: 0.0,
        grain: 2.0,
        black: 20.0,
        ..Scene::default()
    };
    let refused = scene.calibrate().err();
    assert!(
        matches!(&refused, Some(CalibrationError::NotRepeatable(r)) if r.contains(&Reason::BlindSpot)),
        "{refused:?}"
    );
}

#[test]
fn a_bed_that_didnt_move_is_never_clear() {
    let scene = Scene::default();
    let calibration = scene.calibrate().unwrap();
    // Every order was accepted, but the picture stayed on the first position.
    let mut frozen = scene.round(70);
    let still = frozen[0].frame.clone();
    for shot in &mut frozen {
        shot.frame = still.clone();
    }
    let report = judge(&calibration, &frozen);
    assert_eq!(report.status, Status::Uncertain);
    assert!(report.reasons.contains(&Reason::BedNotMoved), "{report:?}");
}

#[test]
fn a_missing_position_is_never_clear() {
    let scene = Scene::default();
    let calibration = scene.calibrate().unwrap();
    let mut shots = scene.round(71);
    shots.pop();
    let report = judge(&calibration, &shots);
    assert_eq!(report.status, Status::Uncertain);
    assert_eq!(report.reasons, [Reason::MissingPicture]);
    assert_eq!(judge(&calibration, &[]).status, Status::Uncertain);
}

#[test]
fn a_moved_camera_is_never_clear() {
    let scene = Scene::default();
    let calibration = scene.calibrate().unwrap();
    let mut bumped = scene;
    bumped.look_at[0] += 14.0;
    assert_ne!(judge(&calibration, &bumped.round(72)).status, Status::Clear);
}

#[test]
fn calibration_refuses_what_it_cant_trust() {
    let scene = Scene::default();
    let still = {
        let mut round = scene.round(1);
        let frame = round[0].frame.clone();
        round.iter_mut().for_each(|s| s.frame = frame.clone());
        round
    };
    assert_eq!(
        Calibration::new(scene.setup(), still.clone(), &still).err(),
        Some(CalibrationError::NoMotion)
    );
    // Something was put on the plate between the two rounds.
    let changed = scene.with(part(100.0, 100.0, [30.0; 3], [220.0, 200.0, 40.0]));
    assert!(matches!(
        Calibration::new(scene.setup(), scene.round(1), &changed.round(2)).err(),
        Some(CalibrationError::NotRepeatable(_))
    ));
    // Zoomed in so far that the plate never fits the picture.
    let close = Scene {
        focal: 1600.0,
        ..scene
    };
    assert!(
        matches!(close.calibrate().err(), Some(CalibrationError::NotRepeatable(r)) if r.contains(&Reason::BlindSpot))
    );
}

#[test]
fn a_saved_calibration_reads_back_the_same() {
    let scene = Scene::default();
    let calibration = scene.calibrate().unwrap();
    let bytes = calibration.to_bytes();
    let back = Calibration::from_bytes(&bytes).unwrap();
    let shots = scene.round(80);
    assert_eq!(judge(&calibration, &shots), judge(&back, &shots));
    assert_eq!(back.setup(), calibration.setup());
    for broken in [&bytes[..bytes.len() - 1], &bytes[..40], b"nothing", b""] {
        assert_eq!(
            Calibration::from_bytes(broken).err(),
            Some(CalibrationError::Damaged)
        );
    }
}

/// Parts of random place, size and colour, seen from three camera places.
#[test]
fn never_calls_a_plate_with_a_part_clear() {
    let views = [
        Scene::default(),
        // In front, low.
        Scene {
            camera: [130.0, -190.0, 190.0],
            look_at: [130.0, 110.0, 0.0],
            focal: 400.0,
            ..Scene::default()
        },
        // Behind, on the other side, golden plate, more noise.
        Scene {
            camera: [330.0, 330.0, 270.0],
            look_at: [140.0, 115.0, 0.0],
            plate_color: [120.0, 98.0, 60.0],
            noise: 4.0,
            ..Scene::default()
        },
    ];
    let rounds: u64 = std::env::var("BED_ROUNDS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(6);
    let results: Vec<_> = std::thread::scope(|scope| {
        let runs: Vec<_> = views
            .iter()
            .enumerate()
            .map(|(v, scene)| scope.spawn(move || random_parts(v as u64, scene, rounds)))
            .collect();
        runs.into_iter().map(|r| r.join().unwrap()).collect()
    });
    let (missed, false_alarms): (Vec<_>, Vec<_>) = results.into_iter().unzip();
    let (missed, false_alarms) = (missed.concat(), false_alarms.concat());
    println!(
        "missed {} false alarms {} of {}",
        missed.len(),
        false_alarms.len(),
        rounds * 3
    );
    for f in false_alarms.iter().take(8) {
        println!("  alarm {f:?}");
    }
    assert!(missed.is_empty(), "{missed:#?}");
    assert!(
        false_alarms.len() as u64 * 20 <= rounds * 3,
        "{}",
        false_alarms.len()
    );
}

fn random_parts(v: u64, scene: &Scene, rounds: u64) -> (Vec<String>, Vec<String>) {
    let (mut missed, mut false_alarms) = (vec![], vec![]);
    save(&format!("view{v}"), scene);
    let calibration = scene
        .calibrate()
        .unwrap_or_else(|e| panic!("view {v}: {e:?}"));
    for n in 0..rounds {
        let mut rng = scene::Rng::new(1000 * v + n + 7);
        let mut seen = scene.clone();
        seen.exposure = rng.range(0.85, 1.2);
        let empty = judge(&calibration, &seen.round(5000 + n));
        if empty.status != Status::Clear {
            false_alarms.push(format!(
                "view {v} round {n} light {:.2}: {empty:?}",
                seen.exposure
            ));
        }
        let (w, d) = (rng.range(8.0, 45.0), rng.range(8.0, 45.0));
        // From the plate's own colour to anything.
        let tone = rng.next();
        let color = scene
            .plate_color
            .map(|c| c * (1.0 - tone) + rng.range(20.0, 240.0) * tone);
        let at = (rng.range(0.0, PLATE - w), rng.range(0.0, PLATE - d));
        let p = part(at.0, at.1, [w, d, rng.range(2.0, 60.0)], color);
        let report = judge(&calibration, &seen.with(p).round(9000 + n));
        if report.status == Status::Clear {
            missed.push(format!("view {v} round {n} {p:?}: {report:?}"));
        }
    }
    (missed, false_alarms)
}
