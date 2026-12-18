use serde::Serialize;
use std::ops::{Add, Mul, Sub};

/// A point or direction in millimetres.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize)]
pub struct Vec3 {
    pub x: f32,
    pub y: f32,
    pub z: f32,
}

impl Vec3 {
    pub const fn new(x: f32, y: f32, z: f32) -> Self {
        Self { x, y, z }
    }

    pub fn cross(self, o: Self) -> Self {
        Self::new(
            self.y * o.z - self.z * o.y,
            self.z * o.x - self.x * o.z,
            self.x * o.y - self.y * o.x,
        )
    }

    pub fn dot(self, o: Self) -> f32 {
        self.x * o.x + self.y * o.y + self.z * o.z
    }

    pub fn length(self) -> f32 {
        self.dot(self).sqrt()
    }

    pub fn min(self, o: Self) -> Self {
        Self::new(self.x.min(o.x), self.y.min(o.y), self.z.min(o.z))
    }

    pub fn max(self, o: Self) -> Self {
        Self::new(self.x.max(o.x), self.y.max(o.y), self.z.max(o.z))
    }

    pub fn is_finite(self) -> bool {
        self.x.is_finite() && self.y.is_finite() && self.z.is_finite()
    }
}

impl Add for Vec3 {
    type Output = Self;
    fn add(self, o: Self) -> Self {
        Self::new(self.x + o.x, self.y + o.y, self.z + o.z)
    }
}

impl Sub for Vec3 {
    type Output = Self;
    fn sub(self, o: Self) -> Self {
        Self::new(self.x - o.x, self.y - o.y, self.z - o.z)
    }
}

impl Mul<f32> for Vec3 {
    type Output = Self;
    fn mul(self, k: f32) -> Self {
        Self::new(self.x * k, self.y * k, self.z * k)
    }
}

/// Axis-aligned bounding box.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Aabb {
    pub min: Vec3,
    pub max: Vec3,
}

impl Aabb {
    pub fn size(&self) -> Vec3 {
        self.max - self.min
    }

    pub fn center(&self) -> Vec3 {
        (self.min + self.max) * 0.5
    }
}

/// Affine transform as a 3x4 matrix, rows are the output x, y and z.
/// `p' = M * [p, 1]`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Transform {
    pub m: [[f32; 4]; 3],
}

impl Transform {
    pub const IDENTITY: Self = Self {
        m: [
            [1.0, 0.0, 0.0, 0.0],
            [0.0, 1.0, 0.0, 0.0],
            [0.0, 0.0, 1.0, 0.0],
        ],
    };

    pub fn scale(k: f32) -> Self {
        Self {
            m: [[k, 0.0, 0.0, 0.0], [0.0, k, 0.0, 0.0], [0.0, 0.0, k, 0.0]],
        }
    }

    /// Parses the 3MF matrix string "m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32".
    /// 3MF uses row vectors (`p' = p * M`), so the matrix is transposed here.
    pub fn from_3mf(s: &str) -> Option<Self> {
        let v: Vec<f32> = s
            .split_ascii_whitespace()
            .map(str::parse)
            .collect::<Result<_, _>>()
            .ok()?;
        if v.len() != 12 || v.iter().any(|x| !x.is_finite()) {
            return None;
        }
        Some(Self {
            m: [
                [v[0], v[3], v[6], v[9]],
                [v[1], v[4], v[7], v[10]],
                [v[2], v[5], v[8], v[11]],
            ],
        })
    }

    pub fn apply(&self, p: Vec3) -> Vec3 {
        let r = |row: &[f32; 4]| row[0] * p.x + row[1] * p.y + row[2] * p.z + row[3];
        Vec3::new(r(&self.m[0]), r(&self.m[1]), r(&self.m[2]))
    }

    /// `self ∘ other`: applies `other` first, then `self`.
    pub fn then_after(&self, other: &Self) -> Self {
        let a = &self.m;
        let b = &other.m;
        let mut m = [[0.0; 4]; 3];
        for (i, row) in m.iter_mut().enumerate() {
            for (j, cell) in row.iter_mut().enumerate() {
                *cell = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
            }
            row[3] += a[i][3];
        }
        Self { m }
    }

    /// The transform that undoes this one, or `None` when it squashes space flat.
    pub fn inverse(&self) -> Option<Self> {
        let m = &self.m;
        let det = m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
            - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
            + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
        if !det.is_finite() || det.abs() < 1e-12 {
            return None;
        }
        let inv_det = 1.0 / det;
        // Inverse of the 3x3 part (adjugate over determinant).
        let r = [
            [
                (m[1][1] * m[2][2] - m[1][2] * m[2][1]) * inv_det,
                (m[0][2] * m[2][1] - m[0][1] * m[2][2]) * inv_det,
                (m[0][1] * m[1][2] - m[0][2] * m[1][1]) * inv_det,
            ],
            [
                (m[1][2] * m[2][0] - m[1][0] * m[2][2]) * inv_det,
                (m[0][0] * m[2][2] - m[0][2] * m[2][0]) * inv_det,
                (m[0][2] * m[1][0] - m[0][0] * m[1][2]) * inv_det,
            ],
            [
                (m[1][0] * m[2][1] - m[1][1] * m[2][0]) * inv_det,
                (m[0][1] * m[2][0] - m[0][0] * m[2][1]) * inv_det,
                (m[0][0] * m[1][1] - m[0][1] * m[1][0]) * inv_det,
            ],
        ];
        let t = [m[0][3], m[1][3], m[2][3]];
        let mut out = [[0.0; 4]; 3];
        for i in 0..3 {
            out[i][..3].copy_from_slice(&r[i]);
            out[i][3] = -(r[i][0] * t[0] + r[i][1] * t[1] + r[i][2] * t[2]);
        }
        Some(Self { m: out })
    }

    /// Row-vector string for a 3MF `transform` attribute (the opposite of `from_3mf`).
    pub fn to_3mf(&self) -> String {
        let m = &self.m;
        [
            m[0][0], m[1][0], m[2][0], m[0][1], m[1][1], m[2][1], m[0][2], m[1][2], m[2][2],
            m[0][3], m[1][3], m[2][3],
        ]
        .iter()
        .map(|v| format!("{v}"))
        .collect::<Vec<_>>()
        .join(" ")
    }

    /// True when the transform mirrors space, which flips triangle winding.
    pub fn is_mirroring(&self) -> bool {
        let m = &self.m;
        let det = m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
            - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
            + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
        det < 0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inverse_undoes_the_transform_and_3mf_string_round_trips() {
        let t = Transform {
            m: [
                [0.0, -2.0, 0.0, 10.0],
                [1.0, 0.0, 0.0, -5.0],
                [0.0, 0.0, -1.0, 3.0],
            ],
        };
        let p = Vec3::new(1.5, -2.0, 7.0);
        let back = t.inverse().unwrap().apply(t.apply(p));
        assert!((back - p).length() < 1e-5);
        assert_eq!(Transform::from_3mf(&t.to_3mf()), Some(t));
        assert!(Transform::scale(0.0).inverse().is_none());
    }

    #[test]
    fn parses_3mf_translation() {
        let t = Transform::from_3mf("1 0 0 0 1 0 0 0 1 10 20 30").unwrap();
        assert_eq!(
            t.apply(Vec3::new(1.0, 2.0, 3.0)),
            Vec3::new(11.0, 22.0, 33.0)
        );
    }

    #[test]
    fn composes_in_order() {
        let move_x = Transform::from_3mf("1 0 0 0 1 0 0 0 1 5 0 0").unwrap();
        let double = Transform::scale(2.0);
        // Scale first, then move.
        let t = move_x.then_after(&double);
        assert_eq!(t.apply(Vec3::new(1.0, 1.0, 1.0)), Vec3::new(7.0, 2.0, 2.0));
    }

    #[test]
    fn detects_mirroring() {
        assert!(!Transform::IDENTITY.is_mirroring());
        let mirror = Transform::from_3mf("-1 0 0 0 1 0 0 0 1 0 0 0").unwrap();
        assert!(mirror.is_mirroring());
    }

    #[test]
    fn rejects_bad_matrix() {
        assert!(Transform::from_3mf("1 0 0").is_none());
        assert!(Transform::from_3mf("a b c d e f g h i j k l").is_none());
    }
}
