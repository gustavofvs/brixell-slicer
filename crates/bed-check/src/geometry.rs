//! Where the plate is in the picture, at any position of the bed.

/// Maps millimetres on the plate to pixels.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Homography([f64; 9]);

impl Homography {
    /// From the four corners of a `width` × `depth` plate, in pixels: front
    /// left, front right, back right, back left. `None` when they don't form
    /// a convex shape.
    pub(crate) fn from_corners(width: f64, depth: f64, corners: [[f64; 2]; 4]) -> Option<Self> {
        if !is_convex(&corners) {
            return None;
        }
        let plate = [[0.0, 0.0], [width, 0.0], [width, depth], [0.0, depth]];
        let mut m = [[0.0f64; 9]; 8];
        for (i, ([x, y], [u, v])) in plate.into_iter().zip(corners).enumerate() {
            m[i * 2] = [x, y, 1.0, 0.0, 0.0, 0.0, -u * x, -u * y, u];
            m[i * 2 + 1] = [0.0, 0.0, 0.0, x, y, 1.0, -v * x, -v * y, v];
        }
        for col in 0..8 {
            let pivot = (col..8).max_by(|&a, &b| m[a][col].abs().total_cmp(&m[b][col].abs()))?;
            if m[pivot][col].abs() < 1e-9 {
                return None;
            }
            m.swap(col, pivot);
            let lead = m[col];
            for (row, line) in m.iter_mut().enumerate() {
                if row != col {
                    let f = line[col] / lead[col];
                    for (value, l) in line.iter_mut().zip(lead) {
                        *value -= f * l;
                    }
                }
            }
        }
        let mut h = [1.0; 9];
        for (i, value) in h.iter_mut().take(8).enumerate() {
            *value = m[i][8] / m[i][i];
        }
        Some(Self(h))
    }

    /// Pixel of a point on the plate; `None` behind the camera.
    pub(crate) fn project(&self, x: f64, y: f64) -> Option<[f64; 2]> {
        let h = &self.0;
        let w = h[6] * x + h[7] * y + h[8];
        (w > 1e-6).then(|| {
            [
                (h[0] * x + h[1] * y + h[2]) / w,
                (h[3] * x + h[4] * y + h[5]) / w,
            ]
        })
    }
}

fn is_convex(c: &[[f64; 2]; 4]) -> bool {
    let turn = |i: usize| {
        let (a, b, d) = (c[i], c[(i + 1) % 4], c[(i + 2) % 4]);
        (b[0] - a[0]) * (d[1] - b[1]) - (b[1] - a[1]) * (d[0] - b[0])
    };
    let turns = [turn(0), turn(1), turn(2), turn(3)];
    turns.iter().all(|t| *t > 1.0) || turns.iter().all(|t| *t < -1.0)
}

/// Pixels inside a convex shape.
pub(crate) fn fill(shape: &[[f64; 2]; 4], width: usize, height: usize) -> Vec<bool> {
    let mut mask = vec![false; width * height];
    for (y, row) in mask.chunks_exact_mut(width).enumerate() {
        let py = y as f64 + 0.5;
        let (mut from, mut to) = (f64::INFINITY, f64::NEG_INFINITY);
        for i in 0..4 {
            let (a, b) = (shape[i], shape[(i + 1) % 4]);
            if (a[1] <= py) != (b[1] <= py) {
                let x = a[0] + (py - a[1]) / (b[1] - a[1]) * (b[0] - a[0]);
                from = from.min(x);
                to = to.max(x);
            }
        }
        if from < to {
            let from = (from - 0.5).ceil().clamp(0.0, width as f64) as usize;
            let to = (to - 0.5).floor().clamp(-1.0, width as f64 - 1.0) + 1.0;
            for inside in row.iter_mut().take(to as usize).skip(from) {
                *inside = true;
            }
        }
    }
    mask
}

#[cfg(test)]
mod tests {
    use super::*;

    const CORNERS: [[f64; 2]; 4] = [[80.0, 330.0], [560.0, 320.0], [450.0, 90.0], [190.0, 95.0]];

    #[test]
    fn corners_land_where_they_were_marked() {
        let h = Homography::from_corners(260.0, 260.0, CORNERS).unwrap();
        for ([x, y], want) in [[0.0, 0.0], [260.0, 0.0], [260.0, 260.0], [0.0, 260.0]]
            .into_iter()
            .zip(CORNERS)
        {
            let got = h.project(x, y).unwrap();
            assert!((got[0] - want[0]).abs() < 1e-6 && (got[1] - want[1]).abs() < 1e-6);
        }
    }

    #[test]
    fn crossed_corners_are_refused() {
        let mut crossed = CORNERS;
        crossed.swap(0, 1);
        assert!(Homography::from_corners(260.0, 260.0, crossed).is_none());
    }

    #[test]
    fn fill_covers_the_inside_only() {
        let mask = fill(
            &[[10.0, 10.0], [20.0, 10.0], [20.0, 20.0], [10.0, 20.0]],
            40,
            40,
        );
        assert_eq!(mask.iter().filter(|m| **m).count(), 100);
        assert!(mask[15 * 40 + 15] && !mask[15 * 40 + 20] && !mask[9 * 40 + 15]);
    }
}
