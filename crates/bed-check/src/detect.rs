//! Compares one picture with the one of the empty plate at the same position.

use crate::frame::{Frame, Signals, luma, rgb_of};

/// Largest shift, in pixels, corrected between the two pictures.
const MAX_SHIFT: i32 = 5;
/// Half sizes of the squares averaged: crumbs, small parts and faint large ones.
const RADII: [usize; 3] = [2, 5, 12];
/// Difference allowed in each square size, in grey levels, for brightness,
/// the two colours and edges.
const LIMITS: [[f32; 3]; 4] = [
    [13.0, 7.5, 5.0],
    [10.0, 6.0, 4.0],
    [10.0, 6.0, 4.0],
    [9.0, 5.0, 3.0],
];
/// How much the plate's own variation between two empty pictures widens a limit.
const SPREAD_WEIGHT: f32 = 3.0;
/// Limits wider than this many times the base can't see a part: a blind spot.
const BLIND_LIMIT: f32 = 2.5;
/// Brightness where a part would still show.
const VISIBLE_LUMA: std::ops::RangeInclusive<f32> = 14.0..=246.0;
/// Overall light change corrected; beyond it the picture can't be trusted.
const GAIN: std::ops::RangeInclusive<f32> = 0.55..=1.8;
/// Light change across the plate, on top of the overall one, that is corrected.
const TILT: std::ops::RangeInclusive<f32> = 0.87..=1.15;

pub(crate) struct Comparison {
    /// How far each pixel is from the empty plate: 1 is the limit. 0 off the plate.
    pub score: Vec<f32>,
    /// Pixels where a part would not show.
    pub blind: Vec<bool>,
    pub mean_luma: f32,
    /// The overall light change is too large to correct.
    pub light_changed: bool,
    /// The two pictures can't be laid over each other.
    pub shifted: bool,
    /// Average difference, in grey levels, after the corrections.
    pub residual: Vec<f32>,
}

/// Average difference between two pictures inside the mask. Single pixels
/// count up to a cap, so a part on the plate weighs little.
pub(crate) fn distance(a: &[f32], b: &[f32], mask: &[bool], width: usize) -> f32 {
    // Overall brightness doesn't tell positions apart.
    let gain = median_ratio(a, b, mask).unwrap_or(1.0).clamp(0.4, 2.5);
    (-2..=2)
        .flat_map(|dy| (-2..=2).map(move |dx| (dx, dy)))
        .map(|(dx, dy)| shifted_distance(a, b, mask, width, dx, dy, gain, 2))
        .fold(f32::INFINITY, f32::min)
}

#[expect(clippy::too_many_arguments)]
fn shifted_distance(
    a: &[f32],
    b: &[f32],
    mask: &[bool],
    width: usize,
    dx: i32,
    dy: i32,
    gain: f32,
    step: usize,
) -> f32 {
    let height = mask.len() / width;
    let margin = MAX_SHIFT as usize;
    let (mut sum, mut count) = (0.0f32, 0u32);
    for y in (margin..height - margin).step_by(step) {
        for x in (margin..width - margin).step_by(step) {
            let i = y * width + x;
            if mask[i] {
                let j = (y as i32 + dy) as usize * width + (x as i32 + dx) as usize;
                sum += (a[i] - b[j] * gain).abs().min(40.0);
                count += 1;
            }
        }
    }
    if count == 0 { 0.0 } else { sum / count as f32 }
}

fn median(values: &mut [f32]) -> Option<f32> {
    if values.is_empty() {
        return None;
    }
    let mid = values.len() / 2;
    Some(*values.select_nth_unstable_by(mid, f32::total_cmp).1)
}

fn median_ratio(a: &[f32], b: &[f32], mask: &[bool]) -> Option<f32> {
    let mut ratios: Vec<f32> = mask
        .iter()
        .enumerate()
        .filter(|(i, inside)| **inside && b[*i] >= 12.0 && b[*i] <= 246.0 && a[*i] <= 246.0)
        .map(|(i, _)| a[i] / b[i])
        .collect();
    (ratios.len() >= 200).then(|| median(&mut ratios))?
}

/// Grows (`true`) or shrinks a mask by `radius` pixels.
pub(crate) fn resize(mask: &[bool], width: usize, radius: usize, grow: bool) -> Vec<bool> {
    let ones: Vec<f32> = mask
        .iter()
        .map(|m| if *m == grow { 1.0 } else { 0.0 })
        .collect();
    let sums = Integral::new(&ones, width);
    let height = mask.len() / width;
    (0..mask.len())
        .map(|i| (sums.sum(i % width, i / width, radius, height) > 0.5) == grow)
        .collect()
}

/// Sums over any rectangle in constant time.
struct Integral {
    width: usize,
    sums: Vec<f64>,
}

impl Integral {
    fn new(values: &[f32], width: usize) -> Self {
        let stride = width + 1;
        let height = values.len() / width;
        let mut sums = vec![0.0; stride * (height + 1)];
        for y in 0..height {
            let mut row = 0.0;
            for x in 0..width {
                row += f64::from(values[y * width + x]);
                sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + row;
            }
        }
        Self {
            width: stride,
            sums,
        }
    }

    fn sum(&self, x: usize, y: usize, radius: usize, height: usize) -> f32 {
        let (x0, y0) = (x.saturating_sub(radius), y.saturating_sub(radius));
        let (x1, y1) = (
            (x + radius + 1).min(self.width - 1),
            (y + radius + 1).min(height),
        );
        let at = |x: usize, y: usize| self.sums[y * self.width + x];
        (at(x1, y1) - at(x0, y1) - at(x1, y0) + at(x0, y0)) as f32
    }
}

/// Lowest and highest value among each pixel and its neighbours, so half a
/// pixel of shift on a sharp edge isn't read as a part.
fn envelope(values: &[f32], width: usize) -> (Vec<f32>, Vec<f32>) {
    let height = values.len() / width;
    let mut low = values.to_vec();
    let mut high = values.to_vec();
    for y in 1..height - 1 {
        for x in 1..width - 1 {
            let i = y * width + x;
            for row in [i - width, i, i + width] {
                for v in &values[row - 1..=row + 1] {
                    low[i] = low[i].min(*v);
                    high[i] = high[i].max(*v);
                }
            }
        }
    }
    (low, high)
}

/// Light change across the plate as `a + b·x + c·y`, ignoring parts on it.
fn fit_tilt(current: &[f32], empty: &[f32], mask: &[bool], width: usize) -> [f32; 3] {
    const BLOCK: usize = 16;
    let height = mask.len() / width;
    let mut points = Vec::new();
    for by in (0..height).step_by(BLOCK) {
        for bx in (0..width).step_by(BLOCK) {
            let mut ratios = Vec::with_capacity(BLOCK * BLOCK);
            for y in by..(by + BLOCK).min(height) {
                for x in bx..(bx + BLOCK).min(width) {
                    let i = y * width + x;
                    if mask[i] && empty[i] >= 12.0 {
                        ratios.push(current[i] / empty[i]);
                    }
                }
            }
            if ratios.len() >= BLOCK * BLOCK / 2
                && let Some(r) = median(&mut ratios)
            {
                let x = (bx + BLOCK / 2) as f32 / width as f32 - 0.5;
                let y = (by + BLOCK / 2) as f32 / height as f32 - 0.5;
                points.push((x, y, r));
            }
        }
    }
    let mut plane = [1.0, 0.0, 0.0];
    if points.len() < 8 {
        return plane;
    }
    if let Some(m) = median(&mut points.iter().map(|p| p.2).collect::<Vec<_>>()) {
        plane[0] = m;
    }
    for _ in 0..8 {
        // Least squares with less weight for blocks far from the plane.
        let mut m = [[0.0f64; 4]; 3];
        for &(x, y, r) in &points {
            let off = (r - (plane[0] + plane[1] * x + plane[2] * y)) / 0.05;
            let w = f64::from(1.0 / (1.0 + off * off).powi(2));
            let row = [1.0, f64::from(x), f64::from(y), f64::from(r)];
            for a in 0..3 {
                for b in 0..4 {
                    m[a][b] += w * row[a] * row[b];
                }
            }
        }
        for c in 0..3 {
            // The small extra keeps a thin strip of plate from tilting wildly.
            m[c][c] += 1e-6;
            let lead = m[c];
            for (r, line) in m.iter_mut().enumerate() {
                if r != c {
                    let f = line[c] / lead[c];
                    for (value, l) in line.iter_mut().zip(lead) {
                        *value -= f * l;
                    }
                }
            }
        }
        plane = [0, 1, 2].map(|i| (m[i][3] / m[i][i]) as f32);
    }
    plane
}

/// `mask` is the plate; `spread` is how much two pictures of the empty plate
/// differ at each pixel.
pub(crate) fn compare(
    current: &Frame,
    empty: &Frame,
    mask: &[bool],
    spread: Option<&[f32]>,
) -> Comparison {
    let (width, height) = current.size();
    let now = current.luma();
    let before = empty.luma();
    let near = resize(mask, width, 10, true);
    let outside: Vec<bool> = near.iter().map(|m| !m).collect();

    // The surroundings give the overall light change: a large part on the
    // plate can't pass for a change of light there.
    let from_outside = median_ratio(&now, &before, &outside);
    let gain = from_outside
        .or_else(|| median_ratio(&now, &before, mask))
        .unwrap_or(1.0);
    let trusted = if from_outside.is_some() {
        GAIN.contains(&gain)
    } else {
        (0.85..=1.18).contains(&gain)
    };
    let gain = gain.clamp(*GAIN.start(), *GAIN.end());

    let mut best = (f32::INFINITY, 0, 0);
    for dy in -MAX_SHIFT..=MAX_SHIFT {
        for dx in -MAX_SHIFT..=MAX_SHIFT {
            let d = shifted_distance(&now, &before, &near, width, dx, dy, gain, 2)
                // Between equals, the smallest shift.
                + 0.02 * (dx.abs() + dy.abs()) as f32;
            if d < best.0 {
                best = (d, dx, dy);
            }
        }
    }
    let (_, dx, dy) = best;
    let shifted = dx.abs() == MAX_SHIFT || dy.abs() == MAX_SHIFT;

    let at = |x: usize, y: usize| {
        let sx = (x as i32 + dx).clamp(0, width as i32 - 1) as usize;
        let sy = (y as i32 + dy).clamp(0, height as i32 - 1) as usize;
        sy * width + sx
    };
    let mut aligned = Vec::with_capacity(width * height);
    for y in 0..height {
        for x in 0..width {
            aligned.push(before[at(x, y)] * gain);
        }
    }
    let tilt = fit_tilt(&now, &aligned, mask, width);
    let expected = (0..width * height).map(|i| {
        let (x, y) = (i % width, i / width);
        let nx = (x as f32 + 0.5) / width as f32 - 0.5;
        let ny = (y as f32 + 0.5) / height as f32 - 0.5;
        let local =
            (tilt[0] + tilt[1] * nx + tilt[2] * ny).clamp(*TILT.start(), *TILT.end()) * gain;
        rgb_of(&empty.rgb[at(x, y) * 3..]).map(|v| (v * local).min(255.0))
    });
    let want = Signals::new(expected, width, height);
    let have = Signals::new(current.rgb.chunks_exact(3).map(rgb_of), width, height);

    let inside: Vec<f32> = mask.iter().map(|m| if *m { 1.0 } else { 0.0 }).collect();
    let counts = Integral::new(&inside, width);
    let spreads = spread.map(|s| {
        let kept: Vec<f32> = s.iter().zip(&inside).map(|(v, m)| v * m).collect();
        Integral::new(&kept, width)
    });

    let mut score = vec![0.0f32; mask.len()];
    let mut residual = vec![0.0f32; mask.len()];
    let mut blind = vec![false; mask.len()];
    for ((have, want), limits) in have.planes.iter().zip(&want.planes).zip(LIMITS) {
        let (low, high) = envelope(want, width);
        let diff: Vec<f32> = (0..mask.len())
            .map(|i| (have[i] - have[i].clamp(low[i], high[i])) * inside[i])
            .collect();
        for (r, d) in residual.iter_mut().zip(&diff) {
            *r = r.max(d.abs());
        }
        let sums = Integral::new(&diff, width);
        for (radius, limit) in RADII.into_iter().zip(limits) {
            let full = ((2 * radius + 1) * (2 * radius + 1)) as f32;
            for (i, _) in mask.iter().enumerate().filter(|(_, m)| **m) {
                let (x, y) = (i % width, i / width);
                let count = counts.sum(x, y, radius, height);
                if count < full * 0.3 {
                    continue;
                }
                let own = spreads
                    .as_ref()
                    .map_or(0.0, |s| s.sum(x, y, radius, height) / count);
                let allowed = limit + SPREAD_WEIGHT * own;
                let mean = (sums.sum(x, y, radius, height) / count).abs();
                score[i] = score[i].max(mean / allowed);
                if allowed > limit * BLIND_LIMIT {
                    blind[i] = true;
                }
            }
        }
    }
    let light = Integral::new(&now, width);
    let (mut total, mut pixels) = (0.0f32, 0.0f32);
    for (i, _) in mask.iter().enumerate().filter(|(_, m)| **m) {
        let area = {
            let (x, y) = (i % width, i / width);
            let (w, h) = (
                (x + 3).min(width) - x.saturating_sub(2),
                (y + 3).min(height) - y.saturating_sub(2),
            );
            light.sum(x, y, 2, height) / (w * h) as f32
        };
        if !VISIBLE_LUMA.contains(&area) {
            blind[i] = true;
        }
        total += luma(rgb_of(&current.rgb[i * 3..]));
        pixels += 1.0;
    }
    Comparison {
        score,
        blind,
        mean_luma: if pixels > 0.0 { total / pixels } else { 0.0 },
        light_changed: !trusted,
        shifted,
        residual,
    }
}
