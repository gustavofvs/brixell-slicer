//! STEP (ISO 10303-21) files from CAD programs: each solid's exact surfaces
//! are turned into triangles fine enough that the slicer never sees a facet.
//!
//! The geometry is read and tessellated by the `truck` crates (pure Rust, no
//! system library). Units come from the file: millimetres, metres or inches.
//!
//! On a damaged file `truck` can search forever, and nothing can stop a thread.
//! So the app reads STEP in a second process of itself (`worker`), which gives
//! up when it takes too long.

use crate::geometry::Vec3;
use crate::mesh::Mesh;
use crate::{LoadError, LoadedObject};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use truck_meshalgo::prelude::*;
use truck_stepio::r#in::Table;

/// Largest distance (mm) between a curved surface and its triangles.
const CHORD: f64 = 0.01;

/// Tells a copy of the app that it is only here to read a STEP.
const WORKER: &str = "--read-step";
/// Comes before the answer, as `truck` may print something of its own.
const ANSWER: &[u8] = b"\0brixell-step\0";
/// How the worker ends when it ran out of time.
const TOO_LONG: i32 = 75;

static HAS_WORKER: AtomicBool = AtomicBool::new(false);

/// Called first by the app. In the copy started to read a STEP, reads it and
/// returns true: there is nothing else to do. Otherwise, lets `parse` start
/// such copies.
pub fn worker() -> bool {
    if std::env::args_os().nth(1).is_none_or(|a| a != WORKER) {
        HAS_WORKER.store(true, Ordering::Relaxed);
        return false;
    }
    let mut bytes = Vec::new();
    if std::io::stdin().read_to_end(&mut bytes).is_err() {
        return true;
    }
    let limit = time_limit(bytes.len());
    std::thread::spawn(move || {
        std::thread::sleep(limit);
        std::process::exit(TOO_LONG);
    });
    let mut out = ANSWER.to_vec();
    match read(&bytes) {
        Ok(meshes) => {
            out.push(1);
            for m in &meshes {
                write_mesh(&mut out, m);
            }
        }
        Err(why) => {
            out.push(0);
            out.extend(why.as_bytes());
        }
    }
    let _ = std::io::stdout().write_all(&out);
    true
}

/// A minute, and one more for each megabyte: far more than a good file needs.
fn time_limit(bytes: usize) -> Duration {
    Duration::from_secs(60 + (bytes as u64 >> 20).min(14) * 60)
}

/// What the copy of the app answered; `None` when there is no way to start one.
fn ask_worker(bytes: &[u8]) -> Option<Result<Vec<Mesh>, String>> {
    if !HAS_WORKER.load(Ordering::Relaxed) {
        return None;
    }
    let mut command = Command::new(std::env::current_exe().ok()?);
    command
        .arg(WORKER)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command.spawn().ok()?;
    // It reads everything before it writes, so neither waits for the other.
    let sent = child.stdin.take()?.write_all(bytes);
    let out = child.wait_with_output().ok()?;
    if out.status.code() == Some(TOO_LONG) {
        return Some(Err("it takes too long to read, it may be damaged".into()));
    }
    let answer = sent
        .ok()
        .and_then(|()| memchr::memmem::find(&out.stdout, ANSWER))
        .and_then(|at| out.stdout[at + ANSWER.len()..].split_first());
    Some(match answer {
        Some((1, mut rest)) => {
            let mut meshes = Vec::new();
            while !rest.is_empty() {
                let Some(m) = read_mesh(&mut rest) else {
                    return Some(Err("the file could not be read".into()));
                };
                meshes.push(m);
            }
            Ok(meshes)
        }
        Some((_, why)) => Err(String::from_utf8_lossy(why).into_owned()),
        // It ran out of memory or was closed.
        None => Err("the file could not be read".into()),
    })
}

fn write_mesh(out: &mut Vec<u8>, m: &Mesh) {
    for n in [m.vertices.len(), m.triangles.len()] {
        out.extend((n as u32).to_le_bytes());
    }
    for v in &m.vertices {
        for c in [v.x, v.y, v.z] {
            out.extend(c.to_le_bytes());
        }
    }
    for i in m.triangles.iter().flatten() {
        out.extend(i.to_le_bytes());
    }
}

fn read_mesh(from: &mut &[u8]) -> Option<Mesh> {
    let mut words = |n: usize| -> Option<Vec<[u8; 4]>> {
        let (now, rest) = from.split_at_checked(n.checked_mul(4)?)?;
        *from = rest;
        Some(now.as_chunks().0.to_vec())
    };
    let counts = words(2)?;
    let [vertices, triangles] = [counts[0], counts[1]].map(|w| u32::from_le_bytes(w) as usize);
    let vertices = words(vertices.checked_mul(3)?)?;
    let triangles = words(triangles.checked_mul(3)?)?;
    let (vertices, triangles) = (vertices.as_chunks::<3>().0, triangles.as_chunks::<3>().0);
    Some(Mesh {
        vertices: vertices
            .iter()
            .map(|v| {
                let [x, y, z] = v.map(f32::from_le_bytes);
                Vec3::new(x, y, z)
            })
            .collect(),
        triangles: triangles
            .iter()
            .map(|t| t.map(u32::from_le_bytes))
            .collect(),
    })
}

pub fn parse(bytes: &[u8], name: &str) -> Result<Vec<LoadedObject>, LoadError> {
    if !bytes.trim_ascii_start().starts_with(b"ISO-10303-21") {
        return Err(LoadError::Step("not a STEP file".into()));
    }
    let shells = ask_worker(bytes)
        .unwrap_or_else(|| read(bytes))
        .map_err(LoadError::Step)?;
    let count = shells.len();
    Ok(shells
        .into_iter()
        .enumerate()
        .map(|(i, mesh)| LoadedObject {
            name: if count == 1 {
                name.to_owned()
            } else {
                format!("{name} {}", i + 1)
            },
            mesh,
            extras: Default::default(),
        })
        .collect())
}

/// Whether a curve or surface repeats a knot so often that it would fill the
/// memory. Real ones repeat it a few times.
fn has_endless_knots(text: &str) -> bool {
    text.split("_WITH_KNOTS").skip(1).any(|part| {
        part.split(';')
            .next()
            .unwrap_or_default()
            .split(['(', ')', ','])
            .map(str::trim)
            .any(|n| n.len() > 4 && n.bytes().all(|b| b.is_ascii_digit()))
    })
}

fn read(bytes: &[u8]) -> Result<Vec<Mesh>, String> {
    let text = String::from_utf8_lossy(bytes);
    if has_endless_knots(&text) {
        return Err("the file could not be read".into());
    }
    let scale = unit_scale(&text);
    // The reader panics on some entities it does not know: that becomes an
    // error for this file instead of a crash of the app.
    std::panic::catch_unwind(|| -> Result<Vec<Mesh>, String> {
        let table = Table::from_step(&text).ok_or("the file could not be read")?;
        let mut out = Vec::new();
        for shell in table.shell.values() {
            let Ok(shell) = table.to_compressed_shell(shell) else {
                continue;
            };
            let poly = shell.robust_triangulation(CHORD / scale).to_polygon();
            let mesh = weld(&poly, scale);
            if !mesh.triangles.is_empty() {
                out.push(mesh);
            }
        }
        Ok(out)
    })
    .map_err(|_| "this STEP uses a surface type that is not supported yet".to_owned())?
}

/// One vertex per position: faces of a solid share their edges, so the mesh
/// comes out closed.
fn weld(poly: &PolygonMesh, scale: f64) -> Mesh {
    let positions = poly.positions();
    let mut index: HashMap<[i64; 3], u32> = HashMap::new();
    let mut vertices = Vec::new();
    let mut ids = Vec::with_capacity(positions.len());
    for p in positions {
        // 0.1 µm grid: shared edges land on the same key.
        let key = [p.x, p.y, p.z].map(|c| (c * scale * 1e4).round() as i64);
        let id = *index.entry(key).or_insert_with(|| {
            vertices.push(Vec3::new(
                (p.x * scale) as f32,
                (p.y * scale) as f32,
                (p.z * scale) as f32,
            ));
            (vertices.len() - 1) as u32
        });
        ids.push(id);
    }
    let triangles = poly
        .faces()
        .triangle_iter()
        .map(|t| t.map(|v| ids[v.pos]))
        .filter(|t| t[0] != t[1] && t[1] != t[2] && t[0] != t[2])
        .collect();
    Mesh {
        vertices,
        triangles,
    }
}

/// Millimetres per file unit.
fn unit_scale(text: &str) -> f64 {
    let upper: String = text
        .chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| c.to_ascii_uppercase())
        .collect();
    if upper.contains("'INCH'") {
        25.4
    } else if upper.contains("SI_UNIT(.MILLI.,.METRE.)") {
        1.0
    } else if upper.contains("SI_UNIT(.CENTI.,.METRE.)") {
        10.0
    } else if upper.contains("SI_UNIT($,.METRE.)") {
        1000.0
    } else {
        1.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_step_cylinder_becomes_a_closed_round_mesh() {
        let bytes = include_bytes!("../tests/data/cylinder.step");
        let objects = parse(bytes, "cilindro").unwrap();
        assert_eq!(objects.len(), 1);
        let mesh = &objects[0].mesh;
        let report = mesh.report();
        assert!(report.is_watertight, "{report:?}");
        // Radius 7 and 20 tall: π·49·20.
        let want = std::f64::consts::PI * 49.0 * 20.0;
        assert!(
            (report.volume_mm3 - want).abs() < want * 0.002,
            "{}",
            report.volume_mm3
        );
        // Every point sits on the round side or the flat ends.
        for v in &mesh.vertices {
            let r = f64::from(v.x).hypot(f64::from(v.y));
            assert!(r < 7.0 + 1e-3);
        }
    }

    #[test]
    fn a_mesh_crosses_to_the_app_whole() {
        let sent = read(include_bytes!("../tests/data/cylinder.step")).unwrap();
        let mut bytes = Vec::new();
        for m in [&sent[0], &sent[0]] {
            write_mesh(&mut bytes, m);
        }
        let mut rest = bytes.as_slice();
        for _ in 0..2 {
            let got = read_mesh(&mut rest).unwrap();
            assert_eq!(got.triangles, sent[0].triangles);
            assert_eq!(got.vertices, sent[0].vertices);
        }
        assert!(rest.is_empty());
        assert!(read_mesh(&mut &bytes[..bytes.len() / 3]).is_none());
        assert!(read_mesh(&mut [0xff; 40].as_slice()).is_none());
    }

    #[test]
    fn a_knot_repeated_without_end_is_refused() {
        let good = include_str!("../tests/data/cylinder.step");
        assert!(!has_endless_knots(good));
        let bad = good.replacen("_WITH_KNOTS((3", "_WITH_KNOTS((2147483648", 1);
        assert_ne!(good, bad);
        assert!(parse(bad.as_bytes(), "x").is_err());
    }

    #[test]
    fn the_unit_comes_from_the_file() {
        assert_eq!(unit_scale("#1=SI_UNIT(.MILLI.,.METRE.);"), 1.0);
        assert_eq!(unit_scale("#1=SI_UNIT($,.METRE.);"), 1000.0);
        assert_eq!(unit_scale("#2=CONVERSION_BASED_UNIT('INCH',#3);"), 25.4);
    }

    #[test]
    fn text_that_is_not_step_is_refused() {
        assert!(parse(b"solid x\nendsolid", "x").is_err());
    }
}
