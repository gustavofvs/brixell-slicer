//! Coherent noise for the fuzzy skin: the bumps follow the surface in 3D, so
//! neighbouring layers line up into a texture instead of random grain.
//!
//! Gradient (Perlin-style) noise with octaves, and three shapes built on it:
//! billow (soft, rounded bumps), ridged (sharp crests) and Voronoi cells.

use crate::config::FuzzyNoise;

/// Noise in -1..=1 at `p` (mm), for the given kind. `scale` is the feature
/// size in mm; `octaves` and `persistence` add finer, fainter layers.
pub fn sample(kind: FuzzyNoise, p: [f64; 3], scale: f64, octaves: usize, persistence: f64) -> f64 {
    let s = scale.max(0.01);
    let q = [p[0] / s, p[1] / s, p[2] / s];
    match kind {
        FuzzyNoise::Classic => 0.0,
        FuzzyNoise::Perlin => fbm(q, octaves, persistence, |v| v),
        FuzzyNoise::Billow => fbm(q, octaves, persistence, |v| 2.0 * v.abs() - 1.0),
        FuzzyNoise::Ridged => ridged(q, octaves),
        FuzzyNoise::Voronoi => voronoi(q),
    }
}

fn fbm(q: [f64; 3], octaves: usize, persistence: f64, shape: impl Fn(f64) -> f64) -> f64 {
    let (mut sum, mut amp, mut norm, mut f) = (0.0, 1.0, 0.0, 1.0);
    for o in 0..octaves.clamp(1, 10) {
        sum += amp * shape(gradient([q[0] * f, q[1] * f, q[2] * f], o as u32));
        norm += amp;
        amp *= persistence.clamp(0.0, 1.0);
        f *= 2.0;
    }
    (sum / norm.max(1e-9)).clamp(-1.0, 1.0)
}

/// Sharp crests: each octave is folded (1 − |n|) and squared, and weighted
/// by the one before so crests stay crisp.
fn ridged(q: [f64; 3], octaves: usize) -> f64 {
    let (mut sum, mut weight, mut f, mut norm, mut amp) = (0.0, 1.0, 1.0, 0.0, 1.0);
    for o in 0..octaves.clamp(1, 10) {
        let mut v = 1.0 - gradient([q[0] * f, q[1] * f, q[2] * f], o as u32).abs();
        v = v * v * weight;
        weight = (v * 2.0).clamp(0.0, 1.0);
        sum += v * amp;
        norm += amp;
        amp *= 0.5;
        f *= 2.0;
    }
    (sum / norm.max(1e-9) * 2.0 - 1.0).clamp(-1.0, 1.0)
}

/// Distance to the nearest of one random point per unit cell, as -1..=1.
fn voronoi(q: [f64; 3]) -> f64 {
    let c = q.map(f64::floor);
    let mut best = f64::MAX;
    for dx in -1..=1 {
        for dy in -1..=1 {
            for dz in -1..=1 {
                let cell = [
                    c[0] + f64::from(dx),
                    c[1] + f64::from(dy),
                    c[2] + f64::from(dz),
                ];
                let h = hash(cell[0] as i64, cell[1] as i64, cell[2] as i64, 7);
                let at = [
                    cell[0] + unit(h),
                    cell[1] + unit(h.rotate_left(21)),
                    cell[2] + unit(h.rotate_left(42)),
                ];
                let d = (at[0] - q[0]).powi(2) + (at[1] - q[1]).powi(2) + (at[2] - q[2]).powi(2);
                best = best.min(d);
            }
        }
    }
    // The nearest point is at most √3 away; typical distances are ~0.5.
    (best.sqrt() * 2.0 - 1.0).clamp(-1.0, 1.0)
}

/// Gradient noise: smooth, about -1..=1, zero at whole coordinates.
fn gradient(q: [f64; 3], seed: u32) -> f64 {
    let c = q.map(f64::floor);
    let f = [q[0] - c[0], q[1] - c[1], q[2] - c[2]];
    let fade = |t: f64| t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
    let u = f.map(fade);
    let corner = |dx: i64, dy: i64, dz: i64| {
        let h = hash(c[0] as i64 + dx, c[1] as i64 + dy, c[2] as i64 + dz, seed);
        // One of 12 edge directions of a cube.
        let g: [f64; 3] = match h % 12 {
            0 => [1.0, 1.0, 0.0],
            1 => [-1.0, 1.0, 0.0],
            2 => [1.0, -1.0, 0.0],
            3 => [-1.0, -1.0, 0.0],
            4 => [1.0, 0.0, 1.0],
            5 => [-1.0, 0.0, 1.0],
            6 => [1.0, 0.0, -1.0],
            7 => [-1.0, 0.0, -1.0],
            8 => [0.0, 1.0, 1.0],
            9 => [0.0, -1.0, 1.0],
            10 => [0.0, 1.0, -1.0],
            _ => [0.0, -1.0, -1.0],
        };
        g[0] * (f[0] - dx as f64) + g[1] * (f[1] - dy as f64) + g[2] * (f[2] - dz as f64)
    };
    let lerp = |a: f64, b: f64, t: f64| a + (b - a) * t;
    let x00 = lerp(corner(0, 0, 0), corner(1, 0, 0), u[0]);
    let x10 = lerp(corner(0, 1, 0), corner(1, 1, 0), u[0]);
    let x01 = lerp(corner(0, 0, 1), corner(1, 0, 1), u[0]);
    let x11 = lerp(corner(0, 1, 1), corner(1, 1, 1), u[0]);
    let y0 = lerp(x00, x10, u[1]);
    let y1 = lerp(x01, x11, u[1]);
    lerp(y0, y1, u[2]).clamp(-1.0, 1.0)
}

fn hash(x: i64, y: i64, z: i64, seed: u32) -> u64 {
    let mut h = (x as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15)
        ^ (y as u64).wrapping_mul(0xC2B2_AE3D_27D4_EB4F)
        ^ (z as u64).wrapping_mul(0x1656_67B1_9E37_79F9)
        ^ u64::from(seed).wrapping_mul(0x27D4_EB2F_1656_67C5);
    h ^= h >> 31;
    h = h.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    h ^= h >> 29;
    h
}

fn unit(h: u64) -> f64 {
    (h >> 11) as f64 / (1u64 << 53) as f64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_kind_stays_in_range_and_varies_smoothly() {
        for kind in [
            FuzzyNoise::Perlin,
            FuzzyNoise::Billow,
            FuzzyNoise::Ridged,
            FuzzyNoise::Voronoi,
        ] {
            let mut lo: f64 = 1.0;
            let mut hi: f64 = -1.0;
            let mut prev = sample(kind, [0.0, 0.0, 0.3], 1.0, 4, 0.5);
            for i in 1..2000 {
                let x = f64::from(i) * 0.01;
                let v = sample(kind, [x, 0.5 * x, 0.3], 1.0, 4, 0.5);
                assert!((-1.0..=1.0).contains(&v), "{kind:?} {v}");
                // A step of 0.01 mm never jumps across the range.
                assert!((v - prev).abs() < 0.5, "{kind:?} jumps");
                prev = v;
                lo = lo.min(v);
                hi = hi.max(v);
            }
            assert!(hi - lo > 0.4, "{kind:?} is flat: {lo}..{hi}");
        }
    }
}
