//! Packs the tool paths of a G-code for the layer preview.

use crate::gcode::{Feature, LayerPaths};

/// Packs tool paths for the preview, ready to go to the graphics card without
/// the interface touching each move (`decodeToolpaths` in `api.ts` reads it):
/// - layer count and move count (u32), then the origin and the step (3 × f32
///   each) that turn the beads' u16 positions back into mm;
/// - per layer: z (f32), moves up to its end (u32), travel seconds (f32);
/// - per move, one array after the other: beads (8 × u16), G-code lines (u32),
///   seconds (f32), speeds (0.1 mm/s), fans (0.01 %), temperatures (0.1 °C)
///   and flows (0.01 mm³/s) as u16, line types (u8).
///
/// A bead is x1, y1, x2, y2, z of its middle, width and height in µm, and
/// line type + 256 × slot. The positions are for drawing only (steps of a few
/// µm on a normal bed); the G-code keeps its own numbers.
pub fn pack_toolpaths(layers: &[LayerPaths]) -> Vec<u8> {
    const TRAVEL: u8 = Feature::Travel as u8;
    let moves: usize = layers.iter().map(|l| l.features.len()).sum();

    let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
    let mut grow = |axis: usize, v: f32| {
        lo[axis] = lo[axis].min(v);
        hi[axis] = hi[axis].max(v);
    };
    for l in layers {
        // Beads sit up to one layer height below the layer's z.
        grow(2, l.z);
        grow(2, 0.0);
        for s in l.segments.as_chunks::<2>().0 {
            grow(0, s[0]);
            grow(1, s[1]);
        }
    }
    if moves == 0 {
        (lo, hi) = ([0.0; 3], [1.0; 3]);
    }
    let step: [f32; 3] = std::array::from_fn(|i| ((hi[i] - lo[i]) / 65535.0).max(1e-4));
    // Casts to u16 stop at the ends of the range, so + 0.5 is all the rounding needed.
    let quant = |v: f32, axis: usize| ((v - lo[axis]) / step[axis] + 0.5) as u16;

    let mut out = Vec::with_capacity(32 + layers.len() * 12 + moves * 33);
    out.extend_from_slice(&(layers.len() as u32).to_le_bytes());
    out.extend_from_slice(&(moves as u32).to_le_bytes());
    for v in lo.iter().chain(&step) {
        out.extend_from_slice(&v.to_le_bytes());
    }
    let mut end = 0u32;
    for l in layers {
        end += l.features.len() as u32;
        out.extend_from_slice(&l.z.to_le_bytes());
        out.extend_from_slice(&end.to_le_bytes());
        out.extend_from_slice(&l.travel_seconds.to_le_bytes());
    }
    let mut below = 0f32;
    for l in layers {
        let layer_height = (l.z - below).max(0.05);
        below = l.z;
        for (i, s) in l.segments.as_chunks::<4>().0.iter().enumerate() {
            let feature = l.features[i];
            let or = |values: &[f32], other: f32| match values.get(i) {
                Some(&v) if v > 0.0 => v,
                _ => other,
            };
            let (width, height) = if feature == TRAVEL {
                (0.12, 0.12)
            } else {
                (or(&l.widths, 0.42), or(&l.heights, layer_height))
            };
            let tool = l.tools.get(i).copied().unwrap_or(0);
            let bead = [
                quant(s[0], 0),
                quant(s[1], 1),
                quant(s[2], 0),
                quant(s[3], 1),
                quant(l.z - height * 0.5, 2),
                (width * 1000.0 + 0.5) as u16,
                (height * 1000.0 + 0.5) as u16,
                u16::from(feature) | u16::from(tool) << 8,
            ];
            let mut bytes = [0u8; 16];
            for (to, v) in bytes.as_chunks_mut::<2>().0.iter_mut().zip(bead) {
                *to = v.to_le_bytes();
            }
            out.extend_from_slice(&bytes);
        }
    }
    for n in layers.iter().flat_map(|l| &l.lines) {
        out.extend_from_slice(&n.to_le_bytes());
    }
    for s in layers.iter().flat_map(|l| &l.seconds) {
        out.extend_from_slice(&s.to_le_bytes());
    }
    type Values = fn(&LayerPaths) -> &Vec<f32>;
    let ramps: [(Values, f32); 4] = [
        (|l| &l.speeds, 10.0),
        (|l| &l.fans, 100.0),
        (|l| &l.temps, 10.0),
        (|l| &l.flows, 100.0),
    ];
    for (values, scale) in ramps {
        for v in layers.iter().flat_map(values) {
            out.extend_from_slice(&((v * scale + 0.5) as u16).to_le_bytes());
        }
    }
    for l in layers {
        out.extend_from_slice(&l.features);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packs_toolpaths_for_the_graphics_card() {
        let layers = vec![LayerPaths {
            z: 0.2,
            segments: vec![0.0, 0.0, 1.0, 1.0],
            features: vec![3],
            tools: vec![1],
            lines: vec![42],
            seconds: vec![0.5],
            travel_seconds: 1.5,
            speeds: vec![120.0],
            widths: vec![0.42],
            heights: vec![0.2],
            fans: vec![100.0],
            temps: vec![210.0],
            flows: vec![12.5],
        }];
        let bytes = pack_toolpaths(&layers);
        assert_eq!(bytes.len(), 32 + 12 + 33);
        let u16s = |at: usize, n: usize| -> Vec<u16> {
            bytes[at..at + n * 2]
                .as_chunks::<2>()
                .0
                .iter()
                .map(|b| u16::from_le_bytes(*b))
                .collect()
        };
        assert_eq!(&bytes[..4], &1u32.to_le_bytes());
        assert_eq!(&bytes[4..8], &1u32.to_le_bytes());
        assert_eq!(&bytes[32..36], &0.2f32.to_le_bytes());
        assert_eq!(&bytes[36..40], &1u32.to_le_bytes());
        assert_eq!(&bytes[40..44], &1.5f32.to_le_bytes());
        // Steps never go under 0.1 µm, so 1 mm is 10 000 of them and z = 0.1 is 1 000.
        assert_eq!(
            u16s(44, 8),
            [0, 0, 10_000, 10_000, 1_000, 420, 200, 3 + 256]
        );
        assert_eq!(&bytes[60..64], &42u32.to_le_bytes());
        assert_eq!(&bytes[64..68], &0.5f32.to_le_bytes());
        assert_eq!(u16s(68, 4), [1200, 10_000, 2100, 1250]);
        assert_eq!(bytes[76], 3);
        assert_eq!(pack_toolpaths(&[]).len(), 32);
    }
}
