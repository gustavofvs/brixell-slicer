//! What the printer's screen shows behind the part: a blue fade with a large,
//! faint Brixell mark.

use rayon::prelude::*;
use std::sync::OnceLock;

/// The same file the app draws its mark from, so there is only one.
const MARK: &str = include_str!("../../../apps/desktop/src/assets/brand/brixell-mark.svg");
/// Side of the square the mark is drawn in.
const MARK_SIDE: f32 = 512.0;
/// Height of the mark against the picture's; a little more than it, so it bleeds off.
const MARK_HEIGHT: f32 = 1.36;
const MARK_STRENGTH: f32 = 0.2;
const LIGHT: [f32; 3] = [38.0, 66.0, 150.0];
const DARK: [f32; 3] = [14.0, 20.0, 44.0];
/// A part nearer than this to the blue behind it gets a light rim.
const CLOSE_COLOURS: f32 = 130.0;
const RIM_STRENGTH: f32 = 0.6;

type Point = (f32, f32);

/// The outlines of the mark. Its file only has absolute M, L, Q and Z.
fn outlines() -> &'static [Vec<Point>] {
    static OUTLINES: OnceLock<Vec<Vec<Point>>> = OnceLock::new();
    OUTLINES.get_or_init(|| MARK.split(" d=\"").skip(1).map(outline).collect())
}

fn outline(text: &str) -> Vec<Point> {
    let path = text.split('"').next().unwrap_or_default();
    let starts: Vec<usize> = path
        .char_indices()
        .filter(|(_, c)| c.is_ascii_alphabetic())
        .map(|(i, _)| i)
        .chain([path.len()])
        .collect();
    let mut points: Vec<Point> = Vec::new();
    for step in starts.windows(2).map(|s| &path[s[0]..s[1]]) {
        let n: Vec<f32> = step[1..]
            .split([' ', ','])
            .filter_map(|v| v.parse().ok())
            .collect();
        match (points.last().copied(), n.as_slice()) {
            // A curve, in a few straight pieces.
            (Some(a), &[bx, by, cx, cy]) => points.extend((1..=6).map(|i| {
                let t = i as f32 / 6.0;
                let mix = |a: f32, b: f32, c: f32| {
                    (1.0 - t) * (1.0 - t) * a + 2.0 * t * (1.0 - t) * b + t * t * c
                };
                (mix(a.0, bx, cx), mix(a.1, by, cy))
            })),
            (_, &[x, y]) => points.push((x, y)),
            _ => {}
        }
    }
    points
}

/// Where the outline crosses the height `y`, in order: inside is between the
/// first and the second, the third and the fourth, and so on.
fn crossings(outline: &[Point], y: f32) -> Vec<f32> {
    let next = outline.iter().cycle().skip(1);
    let mut found: Vec<f32> = outline
        .iter()
        .zip(next)
        .filter(|(a, b)| (a.1 > y) != (b.1 > y))
        .map(|(a, b)| a.0 + (y - a.1) / (b.1 - a.1) * (b.0 - a.0))
        .collect();
    found.sort_by(f32::total_cmp);
    found
}

/// How much of each pixel of a picture the mark covers, 0 to 1, from four
/// looks at each.
fn mark(w: usize, h: usize) -> Vec<f32> {
    let scale = MARK_SIDE / (h as f32 * MARK_HEIGHT);
    let left = w as f32 / 2.0 - MARK_SIDE / 2.0 / scale;
    let mut covered = vec![0f32; w * h];
    for row in 0..h * 2 {
        let y = ((row as f32 + 0.5) / 2.0 - h as f32 / 2.0) * scale + MARK_SIDE / 2.0;
        let mut seen = vec![false; w * 2];
        for outline in outlines() {
            for span in crossings(outline, y).as_chunks::<2>().0 {
                let [from, to] = span.map(|x| {
                    (((x / scale + left) * 2.0 - 0.5).ceil()).clamp(0.0, w as f32 * 2.0) as usize
                });
                seen[from..to.max(from)].fill(true);
            }
        }
        let line = &mut covered[row / 2 * w..][..w];
        for (pixel, looks) in line.iter_mut().zip(seen.as_chunks::<2>().0) {
            *pixel += looks.iter().filter(|s| **s).count() as f32 / 4.0;
        }
    }
    covered
}

/// Puts the backdrop behind an RGBA picture whose background is see-through.
pub fn put_behind(part: &mut [u8], w: u32, h: u32) {
    let (wf, hf) = (w as f32, h as f32);
    let mark = mark(w as usize, h as usize);
    let rim = if stands_out(part) {
        vec![0.0; part.len() / 4]
    } else {
        rim(part, w as usize, h as usize)
    };
    for (i, pixel) in part.as_chunks_mut::<4>().0.iter_mut().enumerate() {
        let (x, y) = ((i as u32 % w) as f32, (i as u32 / w) as f32);
        let t = (x / wf + y / hf) / 2.0;
        let white = (mark[i] * MARK_STRENGTH).max(rim[i]);
        let alpha = f32::from(pixel[3]) / 255.0;
        for c in 0..3 {
            let blue = LIGHT[c] + (DARK[c] - LIGHT[c]) * t;
            let behind = blue + (255.0 - blue) * white;
            pixel[c] = (f32::from(pixel[c]) * alpha + behind * (1.0 - alpha)).round() as u8;
        }
        pixel[3] = 255;
    }
}

/// Whether the part's usual colour is far enough from the blue behind it.
fn stands_out(part: &[u8]) -> bool {
    let mut sum = [0f32; 3];
    let mut solid = 0f32;
    for p in part.as_chunks::<4>().0.iter().filter(|p| p[3] == 255) {
        solid += 1.0;
        for c in 0..3 {
            sum[c] += f32::from(p[c]);
        }
    }
    let apart = (0..3).map(|c| (sum[c] / solid.max(1.0) - (LIGHT[c] + DARK[c]) / 2.0).powi(2));
    solid == 0.0 || apart.sum::<f32>().sqrt() > CLOSE_COLOURS
}

/// How much light each pixel around the part gets, fading outwards.
fn rim(part: &[u8], w: usize, h: usize) -> Vec<f32> {
    let reach = (h as f32 / 45.0).max(2.0);
    let r = reach.ceil() as isize;
    let solid = |x: isize, y: isize| {
        x >= 0
            && y >= 0
            && (x as usize) < w
            && (y as usize) < h
            && part[(y as usize * w + x as usize) * 4 + 3] > 127
    };
    (0..w * h)
        .into_par_iter()
        .map(|i| {
            if part[i * 4 + 3] == 255 {
                return 0.0;
            }
            let (x, y) = ((i % w) as isize, (i / w) as isize);
            let nearest = (-r..=r)
                .flat_map(|dy| (-r..=r).map(move |dx| (dx, dy)))
                .filter(|(dx, dy)| solid(x + dx, y + dy))
                .map(|(dx, dy)| ((dx * dx + dy * dy) as f32).sqrt())
                .fold(f32::MAX, f32::min);
            ((1.0 - (nearest - 1.0) / reach).clamp(0.0, 1.0)) * RIM_STRENGTH
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_every_piece_of_the_mark() {
        assert_eq!(outlines().len(), 9);
        assert!(outlines().iter().all(|o| o.len() > 3));
        let covered = mark(230, 110);
        assert!(covered[55 * 230 + 75] == 1.0 && covered[55 * 230 + 20] == 0.0);
        assert!(covered.iter().any(|c| *c > 0.0 && *c < 1.0));
    }

    #[test]
    fn fills_the_picture_and_keeps_the_part() {
        let (w, h) = (230, 110);
        let with = |colour: [u8; 3]| {
            let mut px = vec![0u8; w * h * 4];
            for y in 40..70 {
                for x in 100..130 {
                    px[(y * w + x) * 4..][..4]
                        .copy_from_slice(&[colour[0], colour[1], colour[2], 255]);
                }
            }
            put_behind(&mut px, w as u32, h as u32);
            px
        };
        let at = |px: &[u8], x: usize, y: usize| {
            <[u8; 3]>::try_from(&px[(y * w + x) * 4..][..3]).unwrap()
        };
        let white = with([240; 3]);
        assert!(white.as_chunks::<4>().0.iter().all(|p| p[3] == 255));
        assert_eq!(at(&white, 115, 55), [240; 3]);
        assert!(at(&white, 2, 2)[2] > at(&white, 227, 107)[2]);
        // Only a part lost against the blue gets the light around it.
        let black = with([20; 3]);
        assert_eq!(at(&black, 115, 55), [20; 3]);
        assert!(at(&black, 99, 55)[0] > at(&white, 99, 55)[0] + 40);
        assert_eq!(at(&black, 20, 55), at(&white, 20, 55));
    }
}
