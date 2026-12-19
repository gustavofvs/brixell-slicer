//! The picture of the plate written at the top of the G-code, which the
//! printer shows on its screen (`thumbnails = 230x110/PNG` in the profile).
//!
//! A tiny software renderer: the meshes seen from the front right and a
//! little above, flat shaded in each filament's colour, on a transparent
//! background. Then our own PNG and base64 writers; the only help is
//! `miniz_oxide` for the compression.

use brixell_core::engine::SliceJob;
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
fn colour(hex: &str) -> [f32; 3] {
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

/// A triangle in view space (x, y up, depth) and its shaded colour.
type Tri = ([(f32, f32, f32); 3], [f32; 3]);

/// RGBA pixels of the plate, `w` × `h`.
pub fn render(job: &SliceJob, w: u32, h: u32) -> Vec<u8> {
    // View: turned 45° around Z, then tipped 30° so the top shows.
    let (yaw, pitch) = (-45f32.to_radians(), 60f32.to_radians());
    let (sy, cy) = yaw.sin_cos();
    let (sp, cp) = pitch.sin_cos();
    let view = |x: f32, y: f32, z: f32| {
        let (rx, ry) = (x * cy - y * sy, x * sy + y * cy);
        // Screen x, screen y (up), depth (towards the viewer is larger).
        (rx, z * sp + ry * cp, -ry * sp + z * cp)
    };
    let mut tris: Vec<Tri> = Vec::new();
    for o in &job.objects {
        let rgb = filament_colour(job, o.filament);
        for t in &o.mesh.triangles {
            let p = t.map(|i| {
                let v = o.mesh.vertices[i as usize];
                (v.x, v.y, v.z)
            });
            // Flat shading from the face normal in model space.
            let (a, b, c) = (p[0], p[1], p[2]);
            let (ux, uy, uz) = (b.0 - a.0, b.1 - a.1, b.2 - a.2);
            let (vx, vy, vz) = (c.0 - a.0, c.1 - a.1, c.2 - a.2);
            let n = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
            let len = (n.0 * n.0 + n.1 * n.1 + n.2 * n.2).sqrt();
            if len <= 0.0 {
                continue;
            }
            let light = (0.35f32, -0.55, 0.76);
            let lambert = ((n.0 * light.0 + n.1 * light.1 + n.2 * light.2) / len).abs();
            let shade = 0.35 + 0.65 * lambert;
            tris.push((p.map(|q| view(q.0, q.1, q.2)), rgb.map(|ch| ch * shade)));
        }
    }
    let mut out = vec![0u8; (w * h * 4) as usize];
    if tris.is_empty() {
        return out;
    }
    // Fit the picture with a small margin.
    let (mut x0, mut x1, mut y0, mut y1) = (f32::MAX, f32::MIN, f32::MAX, f32::MIN);
    for (p, _) in &tris {
        for q in p {
            x0 = x0.min(q.0);
            x1 = x1.max(q.0);
            y0 = y0.min(q.1);
            y1 = y1.max(q.1);
        }
    }
    let margin = 0.06;
    let scale = ((w as f32) * (1.0 - 2.0 * margin) / (x1 - x0).max(1e-3))
        .min((h as f32) * (1.0 - 2.0 * margin) / (y1 - y0).max(1e-3));
    let (cx, cy) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0);
    let to_px = |q: (f32, f32, f32)| {
        (
            (q.0 - cx) * scale + w as f32 / 2.0,
            h as f32 / 2.0 - (q.1 - cy) * scale,
            q.2,
        )
    };
    let screen: Vec<Tri> = tris.par_iter().map(|(p, c)| (p.map(to_px), *c)).collect();

    // Rasterise row bands in parallel, each with its own depth buffer.
    let rows_per_band = 8u32;
    out.par_chunks_mut((w * 4 * rows_per_band) as usize)
        .enumerate()
        .for_each(|(band, pixels)| {
            let row0 = band as u32 * rows_per_band;
            let rows = (pixels.len() / (w as usize * 4)) as u32;
            let mut depth = vec![f32::MIN; (w * rows) as usize];
            for (p, c) in &screen {
                let ymin = p.iter().map(|q| q.1).fold(f32::MAX, f32::min);
                let ymax = p.iter().map(|q| q.1).fold(f32::MIN, f32::max);
                if ymax < row0 as f32 || ymin > (row0 + rows) as f32 {
                    continue;
                }
                let area = edge(p[0], p[1], p[2]);
                if area.abs() < 1e-9 {
                    continue;
                }
                let xmin = p.iter().map(|q| q.0).fold(f32::MAX, f32::min).max(0.0) as u32;
                let xmax = (p.iter().map(|q| q.0).fold(f32::MIN, f32::max).ceil() as u32).min(w);
                let ya = (ymin.max(row0 as f32) as u32).max(row0);
                let yb = (ymax.ceil() as u32).min(row0 + rows);
                for py in ya..yb {
                    for px in xmin..xmax {
                        let s = (px as f32 + 0.5, py as f32 + 0.5, 0.0);
                        let w0 = edge(p[1], p[2], s) / area;
                        let w1 = edge(p[2], p[0], s) / area;
                        let w2 = 1.0 - w0 - w1;
                        if w0 < 0.0 || w1 < 0.0 || w2 < 0.0 {
                            continue;
                        }
                        let z = w0 * p[0].2 + w1 * p[1].2 + w2 * p[2].2;
                        let k = ((py - row0) * w + px) as usize;
                        if z > depth[k] {
                            depth[k] = z;
                            let px4 = k * 4;
                            pixels[px4] = (c[0] * 255.0) as u8;
                            pixels[px4 + 1] = (c[1] * 255.0) as u8;
                            pixels[px4 + 2] = (c[2] * 255.0) as u8;
                            pixels[px4 + 3] = 255;
                        }
                    }
                }
            }
        });
    out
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
        let data = base64(&png(&render(job, w, h), w, h));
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
}
