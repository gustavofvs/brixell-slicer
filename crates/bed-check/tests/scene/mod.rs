//! A small ray tracer standing in for the printer's camera: a textured plate
//! that moves, a light with glare and shadows, parts, sensor noise.

use brixell_bed_check::{Calibration, CalibrationError, Frame, PlateSetup, Shot};

pub const W: usize = 640;
pub const H: usize = 360;
pub const PLATE: f64 = 260.0;
const POSES: [f64; 4] = [70.0, 120.0, 170.0, 220.0];

type V = [f64; 3];

fn sub(a: V, b: V) -> V {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn along(a: V, d: V, t: f64) -> V {
    [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t]
}
fn dot(a: V, b: V) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: V, b: V) -> V {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn unit(a: V) -> V {
    let n = dot(a, a).sqrt();
    a.map(|v| v / n)
}

pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Self(seed.wrapping_mul(0x9e37_79b9_7f4a_7c15) | 1)
    }
    /// 0 to 1.
    pub fn next(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
    pub fn range(&mut self, from: f64, to: f64) -> f64 {
        from + (to - from) * self.next()
    }
    fn gauss(&mut self) -> f64 {
        (0..6).map(|_| self.next()).sum::<f64>() - 3.0
    }
}

fn hash(x: i64, y: i64) -> f64 {
    let mut h = (x.wrapping_mul(374_761_393) ^ y.wrapping_mul(668_265_263)) as u64;
    h = (h ^ (h >> 13)).wrapping_mul(1_274_126_177);
    ((h ^ (h >> 16)) & 0xffff) as f64 / 65535.0
}

/// A box on the plate, in plate millimetres.
#[derive(Clone, Copy, Debug)]
pub struct Part {
    pub at: [f64; 2],
    pub size: V,
    pub color: V,
}

impl Part {
    /// Distance along the ray and the side hit.
    fn hit(&self, from: V, dir: V, dy: f64) -> Option<(f64, V)> {
        let lo = [self.at[0], self.at[1] + dy, 0.0];
        let (mut near, mut far, mut side) = (1e-6, f64::INFINITY, [0.0; 3]);
        for axis in 0..3 {
            let (a, b) = (
                (lo[axis] - from[axis]) / dir[axis],
                (lo[axis] + self.size[axis] - from[axis]) / dir[axis],
            );
            if a.min(b) > near {
                near = a.min(b);
                side = [0.0; 3];
                side[axis] = -dir[axis].signum();
            }
            far = far.min(a.max(b));
        }
        (near < far && side != [0.0; 3]).then_some((near, side))
    }
}

#[derive(Clone)]
pub struct Scene {
    pub camera: V,
    pub look_at: V,
    /// Focal length in pixels.
    pub focal: f64,
    pub plate_color: V,
    pub grain: f64,
    pub light: V,
    /// How bright the room and the light are, 1 is normal.
    pub exposure: f64,
    pub glare: f64,
    pub noise: f64,
    pub parts: Vec<Part>,
    /// Bed error at each stop, in mm.
    pub bed_error: f64,
    /// Camera shake, in pixels.
    pub shake: f64,
    /// Something bright in the room behind the printer.
    pub visitor: bool,
    /// A piece of the printer in front of the camera, covering the picture
    /// right of a line: its x at the top and at the bottom.
    pub housing: Option<[f64; 2]>,
    /// Bed positions photographed. The corners are marked at the second.
    pub poses: [f64; 4],
    /// What the camera shows for black.
    pub black: f64,
    /// The camera's own colour correction, added to blue.
    pub blue: f64,
}

impl Default for Scene {
    fn default() -> Self {
        Self {
            camera: [-95.0, -60.0, 260.0],
            look_at: [125.0, 135.0, 0.0],
            focal: 330.0,
            plate_color: [58.0, 57.0, 60.0],
            grain: 9.0,
            light: [150.0, 260.0, 420.0],
            exposure: 1.0,
            glare: 35.0,
            noise: 2.5,
            parts: vec![],
            bed_error: 0.15,
            shake: 0.25,
            visitor: false,
            housing: None,
            poses: POSES,
            black: 0.0,
            blue: 0.0,
        }
    }
}

impl Scene {
    /// The Kobra 4's camera, measured on real pictures: low, in front of the
    /// plate's left side, with the printer's body over the front right.
    pub fn kobra4() -> Self {
        Self {
            camera: [24.0, -257.0, 117.0],
            look_at: [20.0, -157.0, 50.0],
            focal: 290.0,
            light: [40.0, -230.0, 330.0],
            glare: 0.0,
            housing: Some([656.0, 432.0]),
            poses: [100.0, 150.0, 200.0, 250.0],
            ..Self::default()
        }
    }

    pub fn with(&self, part: Part) -> Self {
        let mut s = self.clone();
        s.parts.push(part);
        s
    }

    fn axes(&self) -> [V; 3] {
        let forward = unit(sub(self.look_at, self.camera));
        let right = unit(cross(forward, [0.0, 0.0, 1.0]));
        [right, cross(forward, right), forward]
    }

    fn project(&self, p: V) -> [f64; 2] {
        let [right, down, forward] = self.axes();
        let d = sub(p, self.camera);
        let z = dot(d, forward);
        [
            W as f64 / 2.0 + self.focal * dot(d, right) / z,
            H as f64 / 2.0 + self.focal * dot(d, down) / z,
        ]
    }

    /// The plate as a careful person would mark it.
    pub fn setup(&self) -> PlateSetup {
        let dy = 120.0 - self.poses[1];
        let corner = |x: f64, y: f64| {
            let [u, v] = self.project([x, y + dy, 0.0]);
            [u / W as f64, v / H as f64]
        };
        PlateSetup {
            width_mm: PLATE,
            depth_mm: PLATE,
            corners: [
                corner(0.0, 0.0),
                corner(PLATE, 0.0),
                corner(PLATE, PLATE),
                corner(0.0, PLATE),
            ],
            marked_at_mm: self.poses[1],
            reversed: false,
        }
    }

    fn color(&self, from: V, dir: V, dy: f64) -> V {
        let mut nearest: Option<(f64, V, V)> = None;
        for part in &self.parts {
            if let Some((t, side)) = part.hit(from, dir, dy)
                && nearest.is_none_or(|n| t < n.0)
            {
                nearest = Some((t, side, part.color));
            }
        }
        let ground = -from[2] / dir[2];
        let lit = |p: V, normal: V| {
            let to = sub(self.light, p);
            let blocked = self.parts.iter().any(|q| {
                q.hit(along(p, normal, 1e-3), to, dy)
                    .is_some_and(|(t, _)| t < 1.0)
            });
            // Wide lamps never leave a shadow fully black.
            let direct = dot(unit(to), normal).max(0.0) * if blocked { 0.35 } else { 1.0 };
            0.45 + 0.6 * direct
        };
        if let Some((t, side, color)) = nearest
            && (ground <= 0.0 || t < ground)
        {
            let p = along(from, dir, t);
            return color.map(|c| c * lit(p, side));
        }
        if ground > 0.0 {
            let p = along(from, dir, ground);
            let (px, py) = (p[0], p[1] - dy);
            if (0.0..PLATE).contains(&px) && (0.0..PLATE).contains(&py) {
                let grain =
                    (hash((px / 0.9).floor() as i64, (py / 0.9).floor() as i64) - 0.5) * self.grain;
                // Printed marks along the front edge, like real plates have.
                let mark = if py < 9.0 && (px / 6.0).floor() as i64 % 3 == 0 {
                    45.0
                } else {
                    0.0
                };
                let shade = lit(p, [0.0, 0.0, 1.0]);
                let mirror = unit([dir[0], dir[1], -dir[2]]);
                let shine = dot(mirror, unit(sub(self.light, p))).max(0.0).powi(24) * self.glare;
                return self.plate_color.map(|c| (c + grain + mark) * shade + shine);
            }
            if (-15.0..PLATE + 15.0).contains(&px) && (-15.0..PLATE + 15.0).contains(&py) {
                return [120.0, 122.0, 125.0];
            }
            // The table under the printer.
            let wood = hash((p[0] / 40.0).floor() as i64, (p[1] / 7.0).floor() as i64) * 30.0;
            return [140.0 + wood, 112.0 + wood, 84.0 + wood];
        }
        if self.visitor && dir[0] > 0.0 {
            return [220.0, 60.0, 60.0];
        }
        [175.0, 178.0, 182.0]
    }

    pub fn burst(&self, y_mm: f64, rng: &mut Rng) -> Frame {
        let [right, down, forward] = self.axes();
        let dy = 120.0 - y_mm + rng.range(-1.0, 1.0) * self.bed_error;
        let shake = [
            rng.range(-1.0, 1.0) * self.shake,
            rng.range(-1.0, 1.0) * self.shake,
        ];
        let mut clean = Vec::with_capacity(W * H);
        for y in 0..H {
            for x in 0..W {
                let mut sum = [0.0; 3];
                for (ox, oy) in [(0.25, 0.25), (0.75, 0.25), (0.25, 0.75), (0.75, 0.75)] {
                    let u = (x as f64 + ox + shake[0] - W as f64 / 2.0) / self.focal;
                    let v = (y as f64 + oy + shake[1] - H as f64 / 2.0) / self.focal;
                    let dir = along(along(forward, right, u), down, v);
                    let c = self.color(self.camera, dir, dy);
                    for (s, c) in sum.iter_mut().zip(c) {
                        *s += c.clamp(0.0, 400.0) / 4.0;
                    }
                }
                if let Some([top, bottom]) = self.housing
                    && x as f64 > top + (bottom - top) * y as f64 / H as f64
                {
                    sum = [170.0, 176.0, 178.0];
                }
                sum = sum.map(|c| (c * self.exposure).max(self.black));
                sum[2] = sum[2] * (1.0 + self.blue / 80.0) + self.blue;
                clean.push(sum);
            }
        }
        let mut burst = Vec::with_capacity(W * H * 4 * 5);
        for _ in 0..5 {
            for c in &clean {
                for v in c {
                    burst.push((v + rng.gauss() * self.noise * 1.4).clamp(0.0, 255.0) as u8);
                }
                burst.push(255);
            }
        }
        Frame::from_rgba_burst(W, H, &burst).unwrap()
    }

    pub fn round(&self, seed: u64) -> Vec<Shot> {
        let mut rng = Rng::new(seed);
        self.poses
            .iter()
            .map(|&y_mm| Shot {
                y_mm,
                frame: self.burst(y_mm, &mut rng),
            })
            .collect()
    }

    pub fn calibrate(&self) -> Result<Calibration, CalibrationError> {
        Calibration::new(self.setup(), self.round(1), &self.round(2))
    }
}
