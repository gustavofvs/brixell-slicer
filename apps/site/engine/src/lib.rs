//! Slices one model in the browser with the app's own engine and presets.
//!
//! The page writes the model file into memory from `reserve`, calls `slice`
//! and reads the answer at the returned address: the length of a JSON summary
//! (u32), the length of the packed tool paths (u32), then both. On failure the
//! JSON is `{"error": code}` and there are no paths.

use brixell_core::engine::{CancelToken, PlacedObject, SliceJob};
use brixell_core::{gcode, preview, profiles};
use brixell_engine::BrixellEngine;
use brixell_mesh::{LoadedObject, Mesh, Transform, Vec3};
use serde_json::{Map, Value, json};

/// More than this takes too long on one thread; the app has no such limit.
const MAX_TRIANGLES: usize = 600_000;

macro_rules! preset {
    ($path:literal) => {
        include_str!(concat!(
            "../../../../resources/profiles/anycubic-kobra-4/",
            $path,
            " @Anycubic Kobra 4 0.4 nozzle.json"
        ))
    };
}

const MACHINE: &str = include_str!(
    "../../../../resources/profiles/anycubic-kobra-4/machine/Anycubic Kobra 4 0.4 nozzle.json"
);
const FILAMENT: &str = preset!("filament/Anycubic PLA");
/// From the quickest to the finest.
const QUALITIES: [&str; 4] = [
    preset!("process/0.28mm Recommended"),
    preset!("process/0.20mm Recommended"),
    preset!("process/0.12mm Recommended"),
    preset!("process/0.08mm Recommended"),
];

fn values(text: &str) -> Map<String, Value> {
    serde_json::from_str(text).expect("the presets are JSON objects")
}

/// Turns the part around X (degrees) before it is placed.
fn turned(mesh: &Mesh, degrees: f32) -> Mesh {
    let (s, c) = degrees.to_radians().sin_cos();
    let mut t = Transform::IDENTITY;
    t.m[1][1] = c;
    t.m[1][2] = -s;
    t.m[2][1] = s;
    t.m[2][2] = c;
    mesh.transformed(&t)
}

fn load(kind: u32, bytes: &[u8]) -> Result<Vec<LoadedObject>, &'static str> {
    let ext = ["stl", "3mf", "obj", "step"][kind.min(3) as usize];
    brixell_mesh::load_bytes(ext, bytes, "").map_err(|_| "unreadable")
}

fn run(
    kind: u32,
    bytes: &[u8],
    quality: usize,
    supports: bool,
    turn: f32,
) -> Result<(Value, Vec<u8>), &'static str> {
    let mut whole = Mesh::default();
    for object in load(kind, bytes)? {
        whole.append(&object.mesh);
    }
    let triangles = whole.triangle_count();
    if triangles == 0 {
        return Err("empty");
    }
    if triangles > MAX_TRIANGLES {
        return Err("tooMany");
    }
    let mesh = if turn == 0.0 {
        whole
    } else {
        turned(&whole, turn)
    };
    let b = mesh.bounds().ok_or("empty")?;
    let size = Vec3 {
        x: b.max.x - b.min.x,
        y: b.max.y - b.min.y,
        z: b.max.z - b.min.z,
    };
    if size.x > 256.0 || size.y > 256.0 || size.z > 260.0 {
        return Err("tooBig");
    }
    if size.x.max(size.y).max(size.z) < 2.0 {
        return Err("tooSmall");
    }
    let mut place = Transform::IDENTITY;
    place.m[0][3] = 130.0 - (b.min.x + b.max.x) / 2.0;
    place.m[1][3] = 130.0 - (b.min.y + b.max.y) / 2.0;
    place.m[2][3] = -b.min.z;

    let machine = values(MACHINE);
    let mut process = values(QUALITIES[quality.min(QUALITIES.len() - 1)]);
    let flag = if supports { "1" } else { "0" };
    process.insert("enable_support".into(), Value::String(flag.into()));
    if supports {
        process.insert("support_type".into(), Value::String("tree(auto)".into()));
    }
    let mut filament = values(FILAMENT);
    profiles::use_nozzle_values(&mut filament, &machine);
    let job = SliceJob {
        objects: vec![PlacedObject {
            name: "part".into(),
            mesh: mesh.transformed(&place),
            filament: 1,
            extras: Default::default(),
        }],
        machine,
        process,
        filaments: vec![filament],
        work_dir: Default::default(),
        plate: Default::default(),
    };
    let (text, stats) = BrixellEngine::new()
        .slice_to_string(&job, &CancelToken::default())
        .map_err(|_| "engine")?;
    let summary = gcode::summarize(&text);
    let layers = gcode::toolpaths(&text);
    Ok((
        json!({
            "layers": stats.layers,
            "seconds": summary.print_seconds,
            "grams": stats.grams,
            "meters": stats.filament_mm / 1000.0,
            "triangles": triangles,
            "size": [size.x, size.y, size.z],
            "lines": text.lines().count(),
        }),
        preview::pack_toolpaths(&layers),
    ))
}

/// Room for a model file of `len` bytes; `slice` gives it back.
#[unsafe(no_mangle)]
pub extern "C" fn reserve(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()).cast()
}

/// Slices the file at `ptr` (from `reserve`). `kind` is 0 STL, 1 3MF, 2 OBJ, 3 STEP.
///
/// # Safety
/// `ptr` and `len` must come from one call to `reserve`, not used before.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn slice(
    ptr: *mut u8,
    len: usize,
    kind: u32,
    quality: usize,
    supports: u32,
    turn: f32,
) -> *const u8 {
    // SAFETY: the caller passes back the box that `reserve` leaked.
    let bytes = unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)) };
    let (summary, paths) = run(kind, &bytes, quality, supports != 0, turn)
        .unwrap_or_else(|code| (json!({ "error": code }), Vec::new()));
    let summary = summary.to_string();
    let mut out = Vec::with_capacity(8 + summary.len() + paths.len());
    out.extend_from_slice(&(summary.len() as u32).to_le_bytes());
    out.extend_from_slice(&(paths.len() as u32).to_le_bytes());
    out.extend_from_slice(summary.as_bytes());
    out.extend_from_slice(&paths);
    // The page runs each slice in a fresh worker, so this is never freed.
    Box::leak(out.into_boxed_slice()).as_ptr()
}
