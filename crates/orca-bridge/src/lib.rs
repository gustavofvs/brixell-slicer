//! Temporary slicing engine: runs OrcaSlicer (or Anycubic Slicer Next, which
//! is built on it and ships the Kobra 4 profiles) as a separate program.
//!
//! Nothing from those programs is linked or copied; we only write input files,
//! call their command line and read the G-code they produce (decision D9).

mod locate;

pub use locate::{Flavor, Installation, find_installations};

use brixell_core::engine::{
    CancelToken, EngineInfo, SliceError, SliceJob, SliceOutput, SlicerEngine, VolumeKind,
};
use brixell_core::gcode;
use brixell_mesh::{Transform, write_stl};
use serde_json::{Value, json};
use std::fs;
use std::io::{BufWriter, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// Slicing a big plate can take minutes, but never this long.
const TIMEOUT: Duration = Duration::from_secs(30 * 60);

pub struct OrcaEngine {
    install: Installation,
}

impl OrcaEngine {
    pub fn new(install: Installation) -> Self {
        Self { install }
    }
}

/// Files written for one run, and the arguments that point at them.
#[derive(Debug)]
pub(crate) struct Prepared {
    pub args: Vec<String>,
    pub output_dir: PathBuf,
}

/// Writes the meshes, profiles and assemble list for the slicer's command line.
///
/// Each object goes in its own STL, centered on the origin, and the assemble
/// list places its center where the user put it and picks its filament slot.
pub(crate) fn prepare(job: &SliceJob) -> Result<Prepared, SliceError> {
    job.validate()?;
    let dir = &job.work_dir;
    let models = dir.join("models");
    let output_dir = dir.join("output");
    fs::create_dir_all(&models)?;
    fs::create_dir_all(&output_dir)?;

    let mut objects = Vec::with_capacity(job.objects.len());
    let mut assembled = Vec::new();
    let mut file = 0;
    for (i, object) in job.objects.iter().enumerate() {
        let parts: Vec<&brixell_mesh::Mesh> = object
            .extras
            .volumes
            .iter()
            .filter(|v| v.kind == VolumeKind::Part)
            .map(|v| &v.mesh)
            .collect();
        let params = orca_params(&object.extras.settings);
        let ranges: Vec<Value> = object
            .extras
            .ranges
            .iter()
            .map(|r| {
                json!({
                    "min_z": r.from_z,
                    "max_z": r.to_z,
                    "range_params": orca_params(&r.settings),
                })
            })
            .collect();
        // An object with extra parts goes in as one STL per part, merged
        // back into one object by Orca (its "assemble index").
        let together = !parts.is_empty();
        for (k, mesh) in std::iter::once(&object.mesh).chain(parts).enumerate() {
            let Some(bounds) = mesh.bounds() else {
                if k == 0 {
                    return Err(SliceError::Engine(format!(
                        "{} has no triangles",
                        object.name
                    )));
                }
                continue;
            };
            let center = bounds.center();
            let to_origin = Transform {
                m: [
                    [1.0, 0.0, 0.0, -center.x],
                    [0.0, 1.0, 0.0, -center.y],
                    [0.0, 0.0, 1.0, -bounds.min.z],
                ],
            };
            file += 1;
            let path = models.join(format!("object_{file}.stl"));
            let out = BufWriter::new(fs::File::create(&path)?);
            write_stl(&mesh.transformed(&to_origin), out)?;
            let mut entry = json!({
                "path": path.to_string_lossy(),
                "count": 1,
                "filaments": [object.filament],
                "pos_x": [center.x],
                "pos_y": [center.y],
                "pos_z": [if together { bounds.min.z } else { 0.0 }],
            });
            if together {
                entry["assemble_index"] = json!([i + 1]);
            } else {
                if !params.is_empty() {
                    entry["print_params"] = json!(params);
                }
                if !ranges.is_empty() {
                    entry["height_ranges"] = json!(ranges);
                }
            }
            objects.push(entry);
        }
        if together && (!params.is_empty() || !ranges.is_empty()) {
            assembled.push(json!({
                "assemble_index": i + 1,
                "print_params": params,
                "height_ranges": ranges,
            }));
        }
    }
    let mut plate = json!({ "plate_name": "", "need_arrange": false, "objects": objects });
    if !assembled.is_empty() {
        plate["assembled_params"] = json!(assembled);
    }
    let assemble = json!({ "plates": [plate] });
    let assemble_path = dir.join("assemble.json");
    fs::write(
        &assemble_path,
        serde_json::to_vec_pretty(&assemble).map_err(io_err)?,
    )?;

    let write_profile =
        |name: &str, values: &serde_json::Map<String, Value>| -> Result<PathBuf, SliceError> {
            let path = dir.join(name);
            fs::write(&path, serde_json::to_vec_pretty(values).map_err(io_err)?)?;
            Ok(path)
        };
    let machine = write_profile("machine.json", &job.machine)?;
    // Orca has no "print without supports" mode: it at least prints none,
    // and never sees Brixell's own keys.
    let mut process_values = job.process.clone();
    let supportless = process_values
        .get("brixell_supportless")
        .and_then(|v| v.as_str())
        .is_some_and(|v| v == "1" || v == "true");
    process_values.retain(|k, _| !k.starts_with("brixell_"));
    if supportless {
        process_values.insert("enable_support".into(), json!("0"));
    }
    let process = write_profile("process.json", &process_values)?;
    let filaments = job
        .filaments
        .iter()
        .enumerate()
        .map(|(i, f)| write_profile(&format!("filament_{}.json", i + 1), f))
        .collect::<Result<Vec<_>, _>>()?;

    let join = |paths: &[PathBuf]| {
        paths
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join(";")
    };
    let args = vec![
        "--load-settings".into(),
        join(&[machine, process]),
        "--load-filaments".into(),
        join(&filaments),
        "--load-assemble-list".into(),
        // No --arrange/--orient: the assemble list already fixes each position,
        // and the CLI refuses to run when both are given (exit 254).
        assemble_path.to_string_lossy().into_owned(),
        "--slice".into(),
        "0".into(),
        "--outputdir".into(),
        output_dir.to_string_lossy().into_owned(),
    ];
    Ok(Prepared { args, output_dir })
}

/// Settings as Orca's command line reads them: every value as its text.
fn orca_params(settings: &serde_json::Map<String, Value>) -> serde_json::Map<String, Value> {
    settings
        .iter()
        .map(|(k, v)| {
            let text = match v {
                Value::String(s) => s.clone(),
                Value::Array(items) => items
                    .iter()
                    .map(|x| x.as_str().map_or_else(|| x.to_string(), str::to_string))
                    .collect::<Vec<_>>()
                    .join(","),
                other => other.to_string(),
            };
            (k.clone(), Value::String(text))
        })
        .collect()
}

fn io_err(e: serde_json::Error) -> std::io::Error {
    std::io::Error::other(e)
}

/// The first `.gcode` the slicer wrote (it names it `plate_1.gcode`).
fn find_gcode(dir: &Path) -> Option<PathBuf> {
    let mut found: Vec<PathBuf> = fs::read_dir(dir)
        .ok()?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("gcode"))
        })
        .collect();
    found.sort();
    found.into_iter().next()
}

fn tail(text: &str, lines: usize) -> String {
    let all: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    all[all.len().saturating_sub(lines)..].join("\n")
}

impl SlicerEngine for OrcaEngine {
    fn info(&self) -> EngineInfo {
        EngineInfo {
            id: self.install.flavor.id().into(),
            name: self.install.flavor.display_name().into(),
            version: self.install.version.clone(),
        }
    }

    fn slice(&self, job: &SliceJob, cancel: &CancelToken) -> Result<SliceOutput, SliceError> {
        // Orca reads these from its own project file, which the bridge does
        // not write yet: refuse rather than print without them.
        if job.plate.manual_changes {
            return Err(SliceError::Engine(
                "filament swaps by hand go through the Brixell engine only".into(),
            ));
        }
        if !job.plate.color_changes.is_empty() {
            return Err(SliceError::Engine(
                "filament changes by layer go through the Brixell engine only".into(),
            ));
        }
        let unpassed = |o: &&brixell_core::engine::PlacedObject| {
            !o.extras.layer_heights.is_empty()
                || o.extras.paint != Default::default()
                || o.extras
                    .volumes
                    .iter()
                    .any(|v| v.kind != VolumeKind::Part || v.filament > 0)
        };
        if let Some(o) = job.objects.iter().find(unpassed) {
            return Err(SliceError::Engine(format!(
                "{}: modifiers, negative parts, support volumes, variable layer height and painting go through the Brixell engine only",
                o.name
            )));
        }
        let prepared = prepare(job)?;
        let mut command = Command::new(&self.install.exe);
        command
            .args(&prepared.args)
            .current_dir(&job.work_dir)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // CREATE_NO_WINDOW: no console window pops up.
            command.creation_flags(0x0800_0000);
        }

        let mut child = command.spawn().map_err(|e| {
            SliceError::Engine(format!(
                "could not start {}: {e}",
                self.install.exe.display()
            ))
        })?;
        // Orca writes its errors to stdout, so both streams are kept for the message.
        let readers = [
            child
                .stdout
                .take()
                .map(|o| Box::new(o) as Box<dyn Read + Send>),
            child
                .stderr
                .take()
                .map(|e| Box::new(e) as Box<dyn Read + Send>),
        ]
        .map(|stream| {
            std::thread::spawn(move || {
                let mut s = String::new();
                if let Some(mut stream) = stream {
                    let _ = stream.read_to_string(&mut s);
                }
                s
            })
        });

        let started = Instant::now();
        let status = loop {
            if let Some(status) = child.try_wait()? {
                break status;
            }
            if cancel.is_cancelled() || started.elapsed() > TIMEOUT {
                let _ = child.kill();
                let _ = child.wait();
                return Err(if cancel.is_cancelled() {
                    SliceError::Cancelled
                } else {
                    SliceError::Engine("the slicer took too long and was stopped".into())
                });
            }
            std::thread::sleep(Duration::from_millis(100));
        };
        let log = readers
            .into_iter()
            .map(|r| r.join().unwrap_or_default())
            .collect::<Vec<_>>()
            .join("\n");

        let gcode_path = find_gcode(&prepared.output_dir).ok_or_else(|| {
            SliceError::Engine(format!(
                "no G-code was produced (exit {status}). {}",
                tail(&log, 20)
            ))
        })?;
        let text = fs::read_to_string(&gcode_path)?;
        Ok(SliceOutput {
            summary: gcode::summarize(&text),
            gcode_path,
            engine: self.info(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use brixell_core::engine::PlacedObject;
    use brixell_mesh::{Mesh, Vec3};
    use serde_json::Map;

    fn cube_at(x: f32, y: f32) -> Mesh {
        let s = 10.0;
        let v = |a: f32, b: f32, c: f32| Vec3::new(x + a, y + b, c);
        Mesh {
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
        }
    }

    fn job(dir: &Path) -> SliceJob {
        SliceJob {
            objects: vec![
                PlacedObject {
                    name: "a".into(),
                    mesh: cube_at(100.0, 120.0),
                    filament: 1,
                    extras: Default::default(),
                },
                PlacedObject {
                    name: "b".into(),
                    mesh: cube_at(10.0, 10.0),
                    filament: 2,
                    extras: Default::default(),
                },
            ],
            machine: Map::from_iter([("name".into(), json!("m"))]),
            process: Map::from_iter([("layer_height".into(), json!("0.2"))]),
            filaments: vec![Map::new(), Map::new()],
            work_dir: dir.to_owned(),
            plate: Default::default(),
        }
    }

    #[test]
    fn writes_the_assemble_list_with_positions_and_slots() {
        let dir = tempfile::tempdir().unwrap();
        let prepared = prepare(&job(dir.path())).unwrap();

        let list: Value =
            serde_json::from_slice(&fs::read(dir.path().join("assemble.json")).unwrap()).unwrap();
        let objects = list["plates"][0]["objects"].as_array().unwrap();
        assert_eq!(objects.len(), 2);
        assert_eq!(objects[0]["pos_x"][0], 105.0);
        assert_eq!(objects[0]["pos_y"][0], 125.0);
        assert_eq!(objects[1]["filaments"][0], 2);
        assert_eq!(list["plates"][0]["need_arrange"], false);

        // STLs are centered so the position above is the object's center.
        let stl = fs::read(objects[0]["path"].as_str().unwrap()).unwrap();
        let mesh = brixell_mesh::load(Path::new(objects[0]["path"].as_str().unwrap()))
            .unwrap()
            .remove(0)
            .mesh;
        assert!(!stl.is_empty());
        let b = mesh.bounds().unwrap();
        assert_eq!(b.center().x, 0.0);
        assert_eq!(b.min.z, 0.0);

        let args = prepared.args.join(" ");
        assert!(args.contains("--load-assemble-list"));
        assert!(args.contains("filament_1.json;"));
        assert!(args.contains("--slice 0"));
        assert!(!args.contains("--arrange") && !args.contains("--orient"));
        assert!(dir.path().join("process.json").exists());
    }

    #[test]
    fn passes_object_settings_ranges_and_parts() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = job(dir.path());
        j.objects[0]
            .extras
            .settings
            .insert("wall_loops".into(), Value::String("4".into()));
        j.objects[0]
            .extras
            .ranges
            .push(brixell_core::engine::HeightRange {
                from_z: 2.0,
                to_z: 5.0,
                settings: [("sparse_infill_density".to_string(), json!("50%"))]
                    .into_iter()
                    .collect(),
            });
        prepare(&j).unwrap();
        let read = || -> Value {
            serde_json::from_slice(&fs::read(dir.path().join("assemble.json")).unwrap()).unwrap()
        };
        let list = read();
        let first = &list["plates"][0]["objects"][0];
        assert_eq!(first["print_params"]["wall_loops"], "4");
        assert_eq!(first["height_ranges"][0]["min_z"], 2.0);
        assert_eq!(
            first["height_ranges"][0]["range_params"]["sparse_infill_density"],
            "50%"
        );

        j.objects[0]
            .extras
            .volumes
            .push(brixell_core::engine::Volume {
                kind: VolumeKind::Part,
                mesh: cube_at(150.0, 150.0),
                settings: Default::default(),
                filament: 0,
            });
        prepare(&j).unwrap();
        let list = read();
        let objects = list["plates"][0]["objects"].as_array().unwrap();
        assert_eq!(objects.len(), 3, "object, its part, the other object");
        assert_eq!(objects[0]["assemble_index"][0], 1);
        assert_eq!(objects[1]["assemble_index"][0], 1);
        assert_eq!(
            list["plates"][0]["assembled_params"][0]["print_params"]["wall_loops"],
            "4"
        );
    }

    #[test]
    fn refuses_an_invalid_job() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = job(dir.path());
        j.filaments.pop();
        assert!(matches!(prepare(&j), Err(SliceError::MissingFilament(..))));
    }

    #[test]
    fn reports_a_missing_program() {
        let dir = tempfile::tempdir().unwrap();
        let engine = OrcaEngine::new(Installation {
            flavor: Flavor::OrcaSlicer,
            exe: dir.path().join("does-not-exist"),
            version: None,
        });
        let err = engine
            .slice(&job(dir.path()), &CancelToken::default())
            .unwrap_err();
        assert!(err.to_string().contains("could not start"));
    }

    /// Fake slicer: a script that writes a G-code file, to test the whole run.
    #[cfg(unix)]
    #[test]
    fn runs_the_program_and_reads_its_gcode() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let exe = dir.path().join("fake-orca");
        fs::write(
            &exe,
            "#!/bin/sh\nwhile [ \"$1\" != \"--outputdir\" ]; do shift; done\nprintf ';LAYER_CHANGE\\n;Z:0.2\\n; filament used [g] = 4.2, 1.0\\n; estimated printing time (normal mode) = 10m 5s\\n' > \"$2/plate_1.gcode\"\n",
        )
        .unwrap();
        fs::set_permissions(&exe, fs::Permissions::from_mode(0o755)).unwrap();
        let work = dir.path().join("work");
        let engine = OrcaEngine::new(Installation {
            flavor: Flavor::OrcaSlicer,
            exe,
            version: Some("2.3.0".into()),
        });
        let out = engine.slice(&job(&work), &CancelToken::default()).unwrap();
        assert_eq!(out.summary.print_seconds, 605);
        assert_eq!(out.summary.grams_per_filament, vec![4.2, 1.0]);
        assert_eq!(out.engine.id, "orca");
    }

    #[cfg(unix)]
    #[test]
    fn cancels_a_running_slice() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let exe = dir.path().join("slow-orca");
        fs::write(&exe, "#!/bin/sh\nsleep 30\n").unwrap();
        fs::set_permissions(&exe, fs::Permissions::from_mode(0o755)).unwrap();
        let engine = OrcaEngine::new(Installation {
            flavor: Flavor::OrcaSlicer,
            exe,
            version: None,
        });
        let cancel = CancelToken::default();
        let c2 = cancel.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(300));
            c2.cancel();
        });
        let started = Instant::now();
        let err = engine
            .slice(&job(&dir.path().join("w")), &cancel)
            .unwrap_err();
        assert!(matches!(err, SliceError::Cancelled));
        assert!(started.elapsed() < Duration::from_secs(5));
    }
}
