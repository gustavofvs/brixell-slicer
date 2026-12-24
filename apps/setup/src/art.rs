//! The pictures of the stage, drawn by art/record.mjs from the app's own Brix.

use std::collections::HashMap;
use std::io::Cursor;
use tiny_skia::{IntSize, Pixmap};

static FILE: &[u8] = include_bytes!("../assets/stage.bin");
/// Layers of the name on the plate.
pub const LAYERS: usize = 24;

#[derive(Clone, Copy)]
pub struct Frame {
    from: usize,
    len: usize,
    /// Tip of the nozzle in the picture, 0..1.
    pub tip: (f32, f32),
}

pub struct Art {
    clips: HashMap<&'static str, Vec<Frame>>,
    /// Where the filament lands on the plate picture for each layer: left end, right end.
    pub land: Vec<[f32; 4]>,
    pub fps: f32,
}

impl Art {
    pub fn load() -> Self {
        let index_len = u32::from_le_bytes([FILE[0], FILE[1], FILE[2], FILE[3]]) as usize;
        let index = std::str::from_utf8(&FILE[4..4 + index_len]).unwrap_or_default();
        let mut art = Self {
            clips: HashMap::new(),
            land: Vec::new(),
            fps: 30.0,
        };
        for line in index.lines() {
            let mut words = line.split(' ');
            let name = words.next().unwrap_or_default();
            let n: Vec<f64> = words.filter_map(|w| w.parse().ok()).collect();
            match (name, n.as_slice()) {
                ("land", [_, x0, y0, x1, y1]) => {
                    art.land.push([*x0, *y0, *x1, *y1].map(|v| v as f32));
                }
                ("fps", [fps]) => art.fps = *fps as f32,
                (_, [_, from, len, x, y]) => art.clips.entry(name).or_default().push(Frame {
                    from: 4 + index_len + *from as usize,
                    len: *len as usize,
                    tip: (*x as f32, *y as f32),
                }),
                _ => {}
            }
        }
        art
    }

    pub fn clip(&self, name: &str) -> &[Frame] {
        self.clips.get(name).map_or(&[], Vec::as_slice)
    }
}

/// Decodes a picture at the size it has on screen, so drawing it is a plain copy.
pub fn decode(frame: Frame, width: u32, height: u32) -> Option<Pixmap> {
    let file = &FILE[frame.from..frame.from + frame.len];
    let mut decoder = image_webp::WebPDecoder::new(Cursor::new(file)).ok()?;
    let (w, h) = decoder.dimensions();
    let mut data = vec![0; decoder.output_buffer_size()?];
    decoder.read_image(&mut data).ok()?;
    if !decoder.has_alpha() {
        data = data
            .as_chunks::<3>()
            .0
            .iter()
            .flat_map(|p| [p[0], p[1], p[2], 255])
            .collect();
    }
    for p in data.as_chunks_mut::<4>().0 {
        let a = u16::from(p[3]);
        for c in &mut p[..3] {
            *c = ((u16::from(*c) * a + 127) / 255) as u8;
        }
    }
    let data = if (w, h) == (width, height) {
        data
    } else {
        resize(
            &data,
            w as usize,
            h as usize,
            width as usize,
            height as usize,
        )
    };
    Pixmap::from_vec(data, IntSize::from_wh(width, height)?)
}

/// For each new pixel, the old ones it covers and how much of each. A bigger
/// picture blends the two nearest instead.
fn weights(old: usize, new: usize) -> Vec<(usize, Vec<f32>)> {
    let ratio = old as f32 / new as f32;
    let reach = ratio.max(1.0);
    (0..new)
        .map(|i| {
            let center = (i as f32 + 0.5) * ratio - 0.5;
            let first = (center - reach).ceil().max(0.0) as usize;
            let last = ((center + reach).floor() as usize).min(old - 1);
            let mut w: Vec<f32> = (first..=last)
                .map(|j| (1.0 - (j as f32 - center).abs() / reach).max(0.0))
                .collect();
            let sum: f32 = w.iter().sum();
            w.iter_mut().for_each(|v| *v /= sum);
            (first, w)
        })
        .collect()
}

fn resize(data: &[u8], w: usize, h: usize, nw: usize, nh: usize) -> Vec<u8> {
    let across = weights(w, nw);
    let mut half = vec![0f32; nw * h * 4];
    for (row, out) in data.chunks_exact(w * 4).zip(half.chunks_exact_mut(nw * 4)) {
        for ((first, ws), px) in across.iter().zip(out.as_chunks_mut::<4>().0) {
            for (from, k) in row[first * 4..].as_chunks::<4>().0.iter().zip(ws) {
                for c in 0..4 {
                    px[c] += f32::from(from[c]) * k;
                }
            }
        }
    }
    let mut out = vec![0; nw * nh * 4];
    let mut sum = vec![0f32; nw * 4];
    for ((first, ws), row) in weights(h, nh).iter().zip(out.chunks_exact_mut(nw * 4)) {
        sum.fill(0.0);
        for (from, k) in half[first * nw * 4..].chunks_exact(nw * 4).zip(ws) {
            sum.iter_mut().zip(from).for_each(|(s, v)| *s += v * k);
        }
        row.iter_mut()
            .zip(&sum)
            .for_each(|(o, v)| *o = (v + 0.5) as u8);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn has_every_picture_the_window_uses() {
        let art = Art::load();
        for clip in ["bed", "hello", "idle", "print", "cheer", "worry"] {
            assert!(!art.clip(clip).is_empty(), "{clip}");
        }
        assert_eq!(art.clip("name").len(), LAYERS + 1);
        assert_eq!(art.land.len(), LAYERS + 1);
        let picture = decode(art.clip("idle")[0], 100, 100).unwrap();
        assert!(picture.pixels().iter().any(|p| p.alpha() == 255));
        assert_eq!(picture.pixel(0, 0).unwrap().alpha(), 0);
    }

    #[test]
    fn resizing_keeps_a_flat_color() {
        let flat = [40u8, 80, 120, 255].repeat(30 * 20);
        for (w, h) in [(11, 7), (45, 33)] {
            assert_eq!(
                resize(&flat, 30, 20, w, h),
                [40, 80, 120, 255].repeat(w * h)
            );
        }
    }
}
