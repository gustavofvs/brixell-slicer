//! The picture of the plate written at the top of the G-code, which the
//! printer shows on its screen (`thumbnails = 230x110/PNG` in the profile).
//!
//! A tiny software renderer: the meshes seen from the front right and a
//! little above, flat shaded in each filament's colour, in front of the
//! Brixell mark (see `backdrop`). Then our own PNG and base64 writers; the only help is
//! `miniz_oxide` for the compression.

use crate::backdrop;
use crate::config::bed_box;
use crate::skip::Labels;
use brixell_core::engine::SliceJob;
use brixell_core::print_file::PlateView;
use brixell_mesh::{Mesh, Vec3};
use rayon::prelude::*;
use std::fmt::Write as _;

/// `230x110/PNG, 96x96/PNG` → the PNG sizes.
pub fn sizes(spec: &str) -> Vec<(u32, u32)> {
    spec.split(',')
        .filter_map(|item| {
            let mut parts = item.trim().split('/');
            let size = parts.next()?;
            let format = parts.next().unwrap_or("PNG");
            if !format.trim().eq_ignore_ascii_case("png") {
                return None;
            }
            let (w, h) = size.split_once('x')?;
            let (w, h) = (w.trim().parse().ok()?, h.trim().parse().ok()?);
            (w > 0 && h > 0 && w <= 1024 && h <= 1024).then_some((w, h))
        })
        .collect()
}

/// `#RRGGBB` → linear-ish RGB in 0–1, grey when unreadable.
pub(crate) fn colour(hex: &str) -> [f32; 3] {
    let h = hex.trim().trim_start_matches('#');
    let byte = |i: usize| {
        h.get(i..i + 2)
            .and_then(|s| u8::from_str_radix(s, 16).ok())
            .map(|b| f32::from(b) / 255.0)
    };
    match (byte(0), byte(2), byte(4)) {
        (Some(r), Some(g), Some(b)) => [r, g, b],
        _ => [0.75, 0.75, 0.75],
    }
}

fn filament_colour(job: &SliceJob, slot: u8) -> [f32; 3] {
    let f = job.filaments.get(usize::from(slot).saturating_sub(1));
    let text = f
        .and_then(|f| {
            f.get("filament_colour")
                .or(f.get("default_filament_colour"))
        })
        .and_then(|v| match v {
            serde_json::Value::Array(items) => items.first().and_then(|v| v.as_str()),
            serde_json::Value::String(s) => Some(s.as_str()),
            _ => None,
        })
        .unwrap_or("#F2C14E");
    colour(text)
}

/// One pixel while drawing: how near the viewer it is and its colour.
type Pixel = (f32, [u8; 3]);
const EMPTY: Pixel = (f32::MIN, [0; 3]);

/// RGBA pixels of the plate, `w` × `h`.
pub fn render(job: &SliceJob, w: u32, h: u32) -> Vec<u8> {
    let parts: Vec<Part<'_>> = job
        .objects
        .iter()
        .map(|o| (&o.mesh, filament_colour(job, o.filament)))
        .collect();
    angled(&parts, w, h)
}

/// The picture the printer's screen shows: the plate in front of the Brixell
/// mark. Its background is solid, since each printer puts its own behind a
/// see-through one.
fn on_screen(job: &SliceJob, w: u32, h: u32) -> Vec<u8> {
    let mut pixels = halved(&render(job, w * 2, h * 2), w, h);
    backdrop::put_behind(&mut pixels, w, h);
    png(&pixels, w, h)
}

/// A mesh and its colour, RGB in 0–1.
type Part<'a> = (&'a Mesh, [f32; 3]);

/// The parts of a file as PNG, `w` × `h`, each in its `#RRGGBB`. Edges come
/// out smooth: it is drawn twice as large and then reduced.
pub fn file_picture(parts: &[(&Mesh, &str)], w: u32, h: u32) -> Vec<u8> {
    let parts: Vec<Part<'_>> = parts.iter().map(|&(m, c)| (m, colour(c))).collect();
    png(&halved(&angled(&parts, w * 2, h * 2), w, h), w, h)
}

/// An RGBA picture of `2w` × `2h` reduced to `w` × `h`.
fn halved(large: &[u8], w: u32, h: u32) -> Vec<u8> {
    let (w, h) = (w as usize, h as usize);
    let mut out = Vec::with_capacity(w * h * 4);
    for y in 0..h {
        for x in 0..w {
            let mut sum = [0u32; 4];
            for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                let i = ((2 * y + dy) * 2 * w + 2 * x + dx) * 4;
                // Pixels are either empty or solid, so empty ones add nothing.
                for (s, &v) in sum.iter_mut().zip(&large[i..i + 4]) {
                    *s += u32::from(v);
                }
            }
            let solid = (sum[3] / 255).max(1);
            out.extend(
                [sum[0] / solid, sum[1] / solid, sum[2] / solid, sum[3] / 4].map(|v| v as u8),
            );
        }
    }
    out
}

/// RGBA pixels of the parts seen from the front right, filling the picture.
fn angled(parts: &[Part<'_>], w: u32, h: u32) -> Vec<u8> {
    // View: turned 45° around Z, then tipped 30° so the top shows.
    let (yaw, pitch) = (-45f32.to_radians(), 60f32.to_radians());
    let (sy, cy) = yaw.sin_cos();
    let (sp, cp) = pitch.sin_cos();
    let view = |v: Vec3| {
        let (rx, ry) = (v.x * cy - v.y * sy, v.x * sy + v.y * cy);
        // Screen x, screen y (up), depth (towards the viewer is larger).
        (rx, v.z * sp + ry * cp, -ry * sp + v.z * cp)
    };
    // Fit the picture with a small margin.
    let none = (f32::MAX, f32::MIN, f32::MAX, f32::MIN);
    let join = |a: (f32, f32, f32, f32), b: (f32, f32, f32, f32)| {
        (a.0.min(b.0), a.1.max(b.1), a.2.min(b.2), a.3.max(b.3))
    };
    let (x0, x1, y0, y1) = parts
        .iter()
        .filter(|(mesh, _)| !mesh.triangles.is_empty())
        .map(|(mesh, _)| {
            mesh.vertices
                .par_iter()
                .map(|&v| {
                    let q = view(v);
                    (q.0, q.0, q.1, q.1)
                })
                .reduce(|| none, join)
        })
        .fold(none, join);
    if x0 > x1 {
        return vec![0u8; (w * h * 4) as usize];
    }
    let margin = 0.06;
    let scale = ((w as f32) * (1.0 - 2.0 * margin) / (x1 - x0).max(1e-3))
        .min((h as f32) * (1.0 - 2.0 * margin) / (y1 - y0).max(1e-3));
    let (cx, cy) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0);
    let to_px = |v: Vec3| {
        let q = view(v);
        (
            (q.0 - cx) * scale + w as f32 / 2.0,
            h as f32 / 2.0 - (q.1 - cy) * scale,
            q.2,
        )
    };
    let meshes: Vec<&Mesh> = parts.iter().map(|(mesh, _)| *mesh).collect();
    paint(&meshes, w, h, to_px, |o, p| {
        let rgb = parts[o].1;
        shade(p).map(|s| rgb.map(|ch| (ch * s * 255.0) as u8))
    })
}

/// The whole plate from above, `size` × `size`, each part in its filament's
/// colour or, with `pick`, in the one flat colour that says its number.
fn from_above(job: &SliceJob, size: u32, pick: bool) -> Vec<u8> {
    let (origin, far) = bed_box(job.machine.get("printable_area"));
    let (x0, y0) = (origin.0 as f32, origin.1 as f32);
    let (dx, dy) = (far.0 as f32 - x0, far.1 as f32 - y0);
    let side = size as f32;
    let scale = side / dx.max(dy).max(1.0);
    let to_px = |v: Vec3| {
        (
            side / 2.0 + (v.x - x0 - dx / 2.0) * scale,
            side / 2.0 - (v.y - y0 - dy / 2.0) * scale,
            v.z,
        )
    };
    let meshes: Vec<&Mesh> = job.objects.iter().map(|o| &o.mesh).collect();
    paint(&meshes, size, size, to_px, |o, p| {
        if pick {
            // Red is the lowest byte of the number.
            let [r, g, b, _] = (Labels::id(o) as u32).to_le_bytes();
            return Some([r, g, b]);
        }
        let rgb = filament_colour(job, job.objects[o].filament);
        shade(p).map(|s| rgb.map(|ch| (ch * s * 255.0) as u8))
    })
}

/// Draws every triangle where `to_px` puts it, in the colour `colour` gives
/// for its object and corners, on a transparent background.
fn paint(
    meshes: &[&Mesh],
    w: u32,
    h: u32,
    to_px: impl Fn(Vec3) -> (f32, f32, f32) + Sync,
    colour: impl Fn(usize, [Vec3; 3]) -> Option<[u8; 3]> + Sync,
) -> Vec<u8> {
    let mut out = vec![0u8; (w * h * 4) as usize];
    // Each core draws its share of the triangles on a picture of its own;
    // the nearest pixels of all of them make the final one.
    let mut picture = vec![EMPTY; (w * h) as usize];
    for (n, mesh) in meshes.iter().enumerate() {
        let share = (mesh.triangles.len() / rayon::current_num_threads()).max(10_000);
        let parts: Vec<Vec<Pixel>> = mesh
            .triangles
            .par_chunks(share)
            .map(|triangles| {
                let mut part = vec![EMPTY; (w * h) as usize];
                for t in triangles {
                    let p = t.map(|i| mesh.vertices[i as usize]);
                    if let Some(color) = colour(n, p) {
                        draw(&mut part, w, h, p.map(&to_px), color);
                    }
                }
                part
            })
            .collect();
        for part in parts {
            for (pixel, new) in picture.iter_mut().zip(part) {
                if new.0 > pixel.0 {
                    *pixel = new;
                }
            }
        }
    }
    for (px, (depth, [r, g, b])) in out.as_chunks_mut::<4>().0.iter_mut().zip(picture) {
        if depth > EMPTY.0 {
            *px = [r, g, b, 255];
        }
    }
    out
}

/// Flat shading from the face normal in model space.
fn shade([a, b, c]: [Vec3; 3]) -> Option<f32> {
    let (ux, uy, uz) = (b.x - a.x, b.y - a.y, b.z - a.z);
    let (vx, vy, vz) = (c.x - a.x, c.y - a.y, c.z - a.z);
    let n = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    let len = (n.0 * n.0 + n.1 * n.1 + n.2 * n.2).sqrt();
    let light = (0.35f32, -0.55, 0.76);
    let lambert = ((n.0 * light.0 + n.1 * light.1 + n.2 * light.2) / len).abs();
    (len > 0.0).then_some(0.35 + 0.65 * lambert)
}

/// Fills the pixels whose centre the triangle covers, where it is nearest.
fn draw(picture: &mut [Pixel], w: u32, h: u32, p: [(f32, f32, f32); 3], color: [u8; 3]) {
    let min = |f: fn(&(f32, f32, f32)) -> f32| p.iter().map(f).fold(f32::MAX, f32::min);
    let max = |f: fn(&(f32, f32, f32)) -> f32| p.iter().map(f).fold(f32::MIN, f32::max);
    // The first and last pixels with their centre inside the bounds.
    let first = |v: f32| (v - 0.5).ceil().max(0.0) as u32;
    let last = |v: f32, size: u32| ((v - 0.5).floor() + 1.0).clamp(0.0, size as f32) as u32;
    let (xa, xb) = (first(min(|q| q.0)), last(max(|q| q.0), w));
    let (ya, yb) = (first(min(|q| q.1)), last(max(|q| q.1), h));
    if xa >= xb || ya >= yb {
        return;
    }
    let area = edge(p[0], p[1], p[2]);
    if area.abs() < 1e-9 {
        return;
    }
    for py in ya..yb {
        for px in xa..xb {
            let s = (px as f32 + 0.5, py as f32 + 0.5, 0.0);
            let w0 = edge(p[1], p[2], s) / area;
            let w1 = edge(p[2], p[0], s) / area;
            let w2 = 1.0 - w0 - w1;
            if w0 < 0.0 || w1 < 0.0 || w2 < 0.0 {
                continue;
            }
            let z = w0 * p[0].2 + w1 * p[1].2 + w2 * p[2].2;
            let pixel = &mut picture[(py * w + px) as usize];
            if z > pixel.0 {
                *pixel = (z, color);
            }
        }
    }
}

fn edge(a: (f32, f32, f32), b: (f32, f32, f32), c: (f32, f32, f32)) -> f32 {
    (b.0 - a.0) * (c.1 - a.1) - (b.1 - a.1) * (c.0 - a.0)
}

fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in bytes {
        crc ^= u32::from(b);
        for _ in 0..8 {
            crc = if crc & 1 == 1 {
                (crc >> 1) ^ 0xEDB8_8320
            } else {
                crc >> 1
            };
        }
    }
    !crc
}

/// The plate as a square PNG, `size` pixels wide.
pub fn picture(job: &SliceJob, view: PlateView, size: u32) -> Vec<u8> {
    let pixels = match view {
        PlateView::Angled => return on_screen(job, size, size),
        PlateView::Top => from_above(job, size, false),
        PlateView::Pick => from_above(job, size, true),
    };
    png(&pixels, size, size)
}

/// RGBA pixels → PNG file bytes.
pub fn png(rgba: &[u8], w: u32, h: u32) -> Vec<u8> {
    let mut raw = Vec::with_capacity(rgba.len() + h as usize);
    for row in rgba.chunks(w as usize * 4) {
        raw.push(0); // no filter
        raw.extend_from_slice(row);
    }
    let data = miniz_oxide::deflate::compress_to_vec_zlib(&raw, 9);
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut chunk = |kind: &[u8; 4], body: &[u8]| {
        out.extend_from_slice(&(body.len() as u32).to_be_bytes());
        let mut c = kind.to_vec();
        c.extend_from_slice(body);
        out.extend_from_slice(&c);
        out.extend_from_slice(&crc32(&c).to_be_bytes());
    };
    let mut ihdr = Vec::new();
    ihdr.extend_from_slice(&w.to_be_bytes());
    ihdr.extend_from_slice(&h.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]); // 8-bit RGBA
    chunk(b"IHDR", &ihdr);
    chunk(b"IDAT", &data);
    chunk(b"IEND", &[]);
    out
}

fn base64(bytes: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for c in bytes.chunks(3) {
        let n = (u32::from(c[0]) << 16)
            | (u32::from(*c.get(1).unwrap_or(&0)) << 8)
            | u32::from(*c.get(2).unwrap_or(&0));
        for i in 0..4 {
            if i <= c.len() {
                s.push(ABC[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                s.push('=');
            }
        }
    }
    s
}

/// The `; THUMBNAIL_BLOCK_START` comment block for every size, the way
/// Orca writes it, so printers and their apps read it.
pub fn block(job: &SliceJob, spec: &str) -> String {
    let mut out = String::new();
    for (w, h) in sizes(spec) {
        let data = base64(&on_screen(job, w, h));
        let _ = writeln!(
            out,
            "; THUMBNAIL_BLOCK_START\n;\n; thumbnail begin {w}x{h} {}",
            data.len()
        );
        for line in data.as_bytes().chunks(78) {
            let _ = writeln!(out, "; {}", std::str::from_utf8(line).unwrap_or(""));
        }
        out.push_str("; thumbnail end\n; THUMBNAIL_BLOCK_END\n\n");
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_profile_sizes() {
        assert_eq!(sizes("230x110/PNG"), vec![(230, 110)]);
        assert_eq!(
            sizes("96x96/PNG, 300x300/QOI,48x48"),
            vec![(96, 96), (48, 48)]
        );
    }

    #[test]
    fn base64_and_crc_are_standard() {
        assert_eq!(base64(b"Man"), "TWFu");
        assert_eq!(base64(b"Ma"), "TWE=");
        assert_eq!(base64(b"M"), "TQ==");
        assert_eq!(crc32(b"IEND"), 0xAE42_6082);
    }

    #[test]
    fn draws_the_part_in_the_middle() {
        let job = crate::testing::job(
            vec![brixell_core::engine::PlacedObject {
                name: "cubo".into(),
                mesh: crate::testing::cube(100.0, 100.0, 20.0, 20.0),
                filament: 1,
                extras: Default::default(),
            }],
            std::path::PathBuf::new(),
        );
        let px = render(&job, 64, 32);
        let alpha = |x: u32, y: u32| px[((y * 64 + x) * 4 + 3) as usize];
        assert_eq!(alpha(32, 16), 255);
        assert_eq!(alpha(0, 0), 0);
        let file = png(&px, 64, 32);
        assert!(file.starts_with(b"\x89PNG"));
        assert!(block(&job, "64x32/PNG").contains("; thumbnail begin 64x32 "));
    }

    #[test]
    fn a_file_has_a_picture_with_smooth_edges_and_its_colour() {
        let cube = crate::testing::cube(0.0, 0.0, 20.0, 20.0);
        let parts: [Part<'_>; 1] = [(&cube, colour("#ff0000"))];
        let px = halved(&angled(&parts, 128, 96), 64, 48);
        let at = |x: usize, y: usize| &px[(y * 64 + x) * 4..][..4];
        assert_eq!(at(0, 0), [0; 4]);
        assert!(at(32, 24)[0] > 80 && at(32, 24)[1] == 0 && at(32, 24)[3] == 255);
        // Half covered pixels keep the full colour and lose only opacity.
        assert!(
            px.chunks(4)
                .any(|p| (1..255).contains(&p[3]) && p[0] > 80 && p[1] == 0)
        );
        assert!(file_picture(&[(&cube, "#ff0000")], 64, 48).starts_with(b"\x89PNG"));
        assert!(file_picture(&[], 64, 48).starts_with(b"\x89PNG"));
    }

    #[test]
    fn each_part_has_the_colour_of_its_number() {
        let part = |x: f32, y: f32| brixell_core::engine::PlacedObject {
            name: "cubo".into(),
            mesh: crate::testing::cube(x, y, 20.0, 20.0),
            filament: 1,
            extras: Default::default(),
        };
        let mut job = crate::testing::job(
            vec![part(20.0, 20.0), part(180.0, 60.0)],
            std::path::PathBuf::new(),
        );
        job.machine.insert(
            "printable_area".into(),
            serde_json::json!(["0x0", "200x0", "200x100", "0x100"]),
        );
        // One pixel a millimetre, the plate in the middle and its front below.
        let px = from_above(&job, 200, true);
        let at = |x: usize, y: usize| {
            let i = ((149 - y) * 200 + x) * 4;
            <[u8; 4]>::try_from(&px[i..i + 4]).unwrap()
        };
        assert_eq!(at(20, 20), [1, 0, 0, 255]);
        assert_eq!(at(180, 60), [2, 0, 0, 255]);
        assert_eq!(at(100, 50), [0; 4]);
        assert_eq!(from_above(&job, 200, false)[(129 * 200 + 20) * 4 + 3], 255);
    }
}
