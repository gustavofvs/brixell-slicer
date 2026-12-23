//! Pictures of a finished slice: the lines the nozzle will lay, drawn as round
//! beads in each filament's colour. One shows the whole print, the other a
//! close-up of its surface, where two layer heights look different.

use crate::thumbnail::{colour, png};
use brixell_core::gcode::{Feature, LayerPaths};
use rayon::prelude::*;

/// How far the camera looks down on the plate, and where it stands around it.
const TILT_DEG: f32 = 24.0;
const YAW_DEG: f32 = -38.0;
/// Pictures are drawn this much larger, then averaged down.
const SUPER: u32 = 2;
/// Half the width of the close-up, mm.
const CLOSE_MM: f32 = 4.0;
const EMPTY: (f32, [f32; 3]) = (f32::MIN, [0.0; 3]);
/// Supports are drawn paler, so the part stands out.
const SUPPORT: [f32; 3] = [0.62, 0.66, 0.72];

/// PNG files; `closeup` is empty when there is nothing to show.
pub struct Pictures {
    pub whole: Vec<u8>,
    pub closeup: Vec<u8>,
}

struct Bead {
    a: [f32; 2],
    b: [f32; 2],
    /// Middle of the bead, mm.
    z: f32,
    width: f32,
    height: f32,
    color: [f32; 3],
    flat: bool,
}

/// `colors` are the slots' `#RRGGBB`; the pictures are `size` (whole) and `close` × `close` pixels.
pub fn pictures(
    layers: &[LayerPaths],
    colors: &[String],
    size: (u32, u32),
    close: u32,
) -> Pictures {
    let palette: Vec<[f32; 3]> = colors.iter().map(|c| colour(c)).collect();
    let beads: Vec<Bead> = visible_beads(layers, &palette);
    let Some(frame) = Frame::around(&beads, layers) else {
        return Pictures {
            whole: Vec::new(),
            closeup: Vec::new(),
        };
    };
    let (w, h) = (size.0 * SUPER, size.1 * SUPER);
    let view = frame.fit(w as f32, h as f32);
    let whole = draw(&beads, &view, w, h);
    let close_px = close * SUPER;
    let closeup = focus(&whole, w, h).map(|(px, py)| {
        let half = CLOSE_MM.min(frame.span() * 0.22);
        let scale = close_px as f32 / (2.0 * half);
        let (u, v) = view.unproject(px, py);
        let near = View {
            scale,
            cx: u,
            cy: v,
            half: (close_px as f32 / 2.0, close_px as f32 / 2.0),
        };
        file(&draw(&beads, &near, close_px, close_px), close, close)
    });
    Pictures {
        whole: file(&whole, size.0, size.1),
        closeup: closeup.unwrap_or_default(),
    }
}

/// The lines seen from outside: inner walls and infill would only cost time.
fn visible_beads(layers: &[LayerPaths], palette: &[[f32; 3]]) -> Vec<Bead> {
    const OUTER: u8 = Feature::OuterWall as u8;
    const OVERHANG: u8 = Feature::OverhangWall as u8;
    const TOP: u8 = Feature::TopSurface as u8;
    const BOTTOM: u8 = Feature::BottomSurface as u8;
    const BRIDGE: u8 = Feature::Bridge as u8;
    const GAP: u8 = Feature::GapFill as u8;
    const BRIM: u8 = Feature::SkirtBrim as u8;
    const SUPPORT_LINES: u8 = Feature::Support as u8;
    const INTERFACE: u8 = Feature::SupportInterface as u8;
    const TOWER: u8 = Feature::PrimeTower as u8;
    const IRON: u8 = Feature::Ironing as u8;

    let mut below = 0f32;
    let bottoms: Vec<f32> = layers
        .iter()
        .map(|l| std::mem::replace(&mut below, l.z))
        .collect();
    layers
        .par_iter()
        .zip(bottoms)
        .flat_map_iter(|(l, bottom)| {
            let layer_height = (l.z - bottom).max(0.05);
            l.segments
                .as_chunks::<4>()
                .0
                .iter()
                .enumerate()
                .filter_map(move |(i, s)| {
                    let feature = *l.features.get(i)?;
                    let support = matches!(feature, SUPPORT_LINES | INTERFACE);
                    if !support
                        && !matches!(
                            feature,
                            OUTER | OVERHANG | TOP | BOTTOM | BRIDGE | GAP | BRIM | TOWER | IRON
                        )
                    {
                        return None;
                    }
                    let or = |values: &[f32], other: f32| match values.get(i) {
                        Some(&v) if v > 0.0 => v,
                        _ => other,
                    };
                    let height = or(&l.heights, layer_height);
                    let own = palette
                        .get(usize::from(l.tools.get(i).copied().unwrap_or(0)))
                        .or(palette.first())
                        .copied()
                        .unwrap_or([0.75; 3]);
                    Some(Bead {
                        a: [s[0], s[1]],
                        b: [s[2], s[3]],
                        z: l.z - height * 0.5,
                        width: or(&l.widths, 0.42),
                        height,
                        color: if support { SUPPORT } else { own },
                        flat: feature == IRON,
                    })
                })
        })
        .collect()
}

/// Screen axes: right, up, and towards the viewer.
fn turn(p: [f32; 3]) -> [f32; 3] {
    let (sy, cy) = YAW_DEG.to_radians().sin_cos();
    let (st, ct) = TILT_DEG.to_radians().sin_cos();
    let (x, y) = (p[0] * cy - p[1] * sy, p[0] * sy + p[1] * cy);
    [x, p[2] * ct + y * st, p[2] * st - y * ct]
}

/// What the picture has to hold, on the screen's axes (mm).
struct Frame {
    lo: [f32; 2],
    hi: [f32; 2],
}

impl Frame {
    /// The part and its supports; a brim or tower alone counts only if there is nothing else.
    fn around(beads: &[Bead], layers: &[LayerPaths]) -> Option<Self> {
        const ASIDE: [u8; 2] = [Feature::SkirtBrim as u8, Feature::PrimeTower as u8];
        let mut f = Self {
            lo: [f32::MAX; 2],
            hi: [f32::MIN; 2],
        };
        for l in layers {
            for (s, feature) in l.segments.as_chunks::<4>().0.iter().zip(&l.features) {
                if ASIDE.contains(feature) || *feature == Feature::Travel as u8 {
                    continue;
                }
                f.grow([s[0], s[1], l.z]);
                f.grow([s[2], s[3], l.z]);
            }
        }
        if f.lo[0] > f.hi[0] {
            for b in beads {
                f.grow([b.a[0], b.a[1], b.z]);
                f.grow([b.b[0], b.b[1], b.z]);
            }
        }
        (f.lo[0] <= f.hi[0]).then_some(f)
    }

    fn grow(&mut self, p: [f32; 3]) {
        let q = turn(p);
        for (i, q) in q.into_iter().enumerate().take(2) {
            self.lo[i] = self.lo[i].min(q);
            self.hi[i] = self.hi[i].max(q);
        }
    }

    fn span(&self) -> f32 {
        (self.hi[0] - self.lo[0])
            .min(self.hi[1] - self.lo[1])
            .max(1.0)
    }

    fn fit(&self, w: f32, h: f32) -> View {
        let room = 0.88;
        View {
            scale: (w * room / (self.hi[0] - self.lo[0]).max(1.0))
                .min(h * room / (self.hi[1] - self.lo[1]).max(1.0)),
            cx: (self.lo[0] + self.hi[0]) / 2.0,
            cy: (self.lo[1] + self.hi[1]) / 2.0,
            half: (w / 2.0, h / 2.0),
        }
    }
}

struct View {
    /// Pixels per mm.
    scale: f32,
    cx: f32,
    cy: f32,
    half: (f32, f32),
}

impl View {
    fn pixel(&self, p: [f32; 3]) -> [f32; 3] {
        let q = turn(p);
        [
            (q[0] - self.cx) * self.scale + self.half.0,
            self.half.1 - (q[1] - self.cy) * self.scale,
            q[2],
        ]
    }

    fn unproject(&self, px: f32, py: f32) -> (f32, f32) {
        (
            (px - self.half.0) / self.scale + self.cx,
            (self.half.1 - py) / self.scale + self.cy,
        )
    }
}

type Pixel = (f32, [f32; 3]);

fn draw(beads: &[Bead], view: &View, w: u32, h: u32) -> Vec<Pixel> {
    let share = (beads.len() / rayon::current_num_threads()).max(2_000);
    beads
        .par_chunks(share)
        .map(|part| {
            let mut picture = vec![EMPTY; (w * h) as usize];
            for bead in part {
                draw_bead(&mut picture, view, w, h, bead);
            }
            picture
        })
        .reduce_with(|mut a, b| {
            for (x, y) in a.iter_mut().zip(b) {
                if y.0 > x.0 {
                    *x = y;
                }
            }
            a
        })
        .unwrap_or_else(|| vec![EMPTY; (w * h) as usize])
}

/// The half of the bead that faces the viewer, as strips along it.
fn draw_bead(picture: &mut [Pixel], view: &View, w: u32, h: u32, bead: &Bead) {
    let (dx, dy) = (bead.b[0] - bead.a[0], bead.b[1] - bead.a[1]);
    let len = dx.hypot(dy);
    if len < 1e-4 {
        return;
    }
    // Quick way out when the bead is off the picture (most of them in a close-up).
    let ends = [bead.a, bead.b].map(|p| view.pixel([p[0], p[1], bead.z]));
    let reach = bead.width.max(bead.height) * view.scale;
    if ends.iter().all(|p| p[0] < -reach)
        || ends.iter().all(|p| p[0] > w as f32 + reach)
        || ends.iter().all(|p| p[1] < -reach)
        || ends.iter().all(|p| p[1] > h as f32 + reach)
    {
        return;
    }
    let mut side = [-dy / len, dx / len];
    if turn([side[0], side[1], 0.0])[2] < 0.0 {
        side = side.map(|v| -v);
    }
    // Lines thinner than a couple of pixels would only flicker: their
    // roundness fades out and the surface reads as one.
    let round = ((bead.height * view.scale - 1.5) / 3.0).clamp(0.0, 1.0);
    let strips: &[f32] = if round > 0.3 {
        &[-80.0, -50.0, -20.0, 10.0, 40.0, 70.0, 110.0, 150.0]
    } else {
        &[-80.0, 0.0, 80.0, 150.0]
    };
    // A little longer than the move, so corners close.
    let (ex, ey) = (dx / len * bead.width * 0.2, dy / len * bead.width * 0.2);
    let ring = strips.iter().map(|deg| {
        let (s, c) = deg.to_radians().sin_cos();
        let (out, up) = (c * bead.width * 0.5, s * bead.height * 0.5);
        let at = |p: [f32; 2], sign: f32| {
            view.pixel([
                p[0] + side[0] * out + ex * sign,
                p[1] + side[1] * out + ey * sign,
                bead.z + up,
            ])
        };
        let mut n = [side[0] * c, side[1] * c, s];
        if bead.flat {
            n = [0.0, 0.0, 1.0];
        } else if round < 1.0 {
            // The smooth surface behind the lines: a wall, or a flat top.
            let smooth = if *deg > 60.0 {
                [0.0, 0.0, 1.0]
            } else {
                [side[0], side[1], 0.0]
            };
            n = std::array::from_fn(|i| n[i] * round + smooth[i] * (1.0 - round));
        }
        (at(bead.a, -1.0), at(bead.b, 1.0), shade(n))
    });
    let mut last = None;
    for now in ring {
        if let Some((a0, b0, light0)) = last {
            let (a1, b1, light1) = now;
            fill(
                picture,
                w,
                h,
                [a0, b0, b1],
                [light0, light0, light1],
                bead.color,
            );
            fill(
                picture,
                w,
                h,
                [a0, b1, a1],
                [light0, light1, light1],
                bead.color,
            );
        }
        last = Some(now);
    }
}

/// Light from the upper left, in front, and a glint of plastic.
fn shade(n: [f32; 3]) -> f32 {
    let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-6);
    let q = turn(n.map(|v| v / len));
    let light = q[0] * -0.42 + q[1] * 0.62 + q[2] * 0.66;
    0.34 + 0.66 * light.max(0.0) + 0.22 * light.max(0.0).powi(24)
}

fn fill(picture: &mut [Pixel], w: u32, h: u32, p: [[f32; 3]; 3], light: [f32; 3], color: [f32; 3]) {
    let edge = |a: [f32; 3], b: [f32; 3], x: f32, y: f32| {
        (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])
    };
    let area = edge(p[0], p[1], p[2][0], p[2][1]);
    if area.abs() < 1e-6 {
        return;
    }
    let bounds = |axis: usize, size: u32| {
        let lo = p[0][axis].min(p[1][axis]).min(p[2][axis]);
        let hi = p[0][axis].max(p[1][axis]).max(p[2][axis]);
        (
            (lo - 0.5).ceil().max(0.0) as u32,
            ((hi - 0.5).floor() + 1.0).clamp(0.0, size as f32) as u32,
        )
    };
    let ((x0, x1), (y0, y1)) = (bounds(0, w), bounds(1, h));
    for py in y0..y1 {
        for px in x0..x1 {
            let (x, y) = (px as f32 + 0.5, py as f32 + 0.5);
            let a = edge(p[1], p[2], x, y) / area;
            let b = edge(p[2], p[0], x, y) / area;
            let c = 1.0 - a - b;
            if a < 0.0 || b < 0.0 || c < 0.0 {
                continue;
            }
            let depth = a * p[0][2] + b * p[1][2] + c * p[2][2];
            let pixel = &mut picture[(py * w + px) as usize];
            if depth > pixel.0 {
                let l = a * light[0] + b * light[1] + c * light[2];
                *pixel = (depth, color.map(|v| v * l));
            }
        }
    }
}

/// Where the close-up looks: the middle of the widest stretch of surface a third of the way down.
fn focus(picture: &[Pixel], w: u32, h: u32) -> Option<(f32, f32)> {
    let row = |y: u32| &picture[(y * w) as usize..((y + 1) * w) as usize];
    let covered = |y: &u32| row(*y).iter().any(|p| p.0 > EMPTY.0);
    let top = (0..h).find(covered)?;
    let bottom = (0..h).rev().find(covered)?;
    let y = top + (bottom - top) * 2 / 5;
    let (mut best, mut start) = ((0u32, 0u32), None);
    for (x, p) in (0..).zip(row(y).iter().chain([&EMPTY])) {
        match (p.0 > EMPTY.0, start) {
            (true, None) => start = Some(x),
            (false, Some(from)) => {
                if x - from > best.1 - best.0 {
                    best = (from, x);
                }
                start = None;
            }
            _ => {}
        }
    }
    (best.1 > best.0).then(|| ((best.0 + best.1) as f32 / 2.0, y as f32))
}

/// Averages the large picture down to `w` × `h` and writes it as PNG.
fn file(picture: &[Pixel], w: u32, h: u32) -> Vec<u8> {
    let wide = w * SUPER;
    let mut out = Vec::with_capacity((w * h * 4) as usize);
    for y in 0..h {
        for x in 0..w {
            let (mut sum, mut hits) = ([0f32; 3], 0f32);
            for sy in 0..SUPER {
                for sx in 0..SUPER {
                    let p = picture[((y * SUPER + sy) * wide + x * SUPER + sx) as usize];
                    if p.0 > EMPTY.0 {
                        for (s, v) in sum.iter_mut().zip(p.1) {
                            *s += v.min(1.0);
                        }
                        hits += 1.0;
                    }
                }
            }
            out.extend(sum.map(|v| (v / hits.max(1.0) * 255.0) as u8));
            out.push((hits / (SUPER * SUPER) as f32 * 255.0) as u8);
        }
    }
    png(&out, w, h)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A square tube, 20 mm wide and 10 mm tall.
    fn tube(layer: f32) -> Vec<LayerPaths> {
        (1..=(10.0 / layer).round() as u32)
            .map(|n| LayerPaths {
                z: n as f32 * layer,
                segments: vec![
                    0.0, 0.0, 20.0, 0.0, 20.0, 0.0, 20.0, 20.0, 20.0, 20.0, 0.0, 20.0, 0.0, 20.0,
                    0.0, 0.0,
                ],
                features: vec![Feature::OuterWall as u8; 4],
                tools: vec![0; 4],
                ..Default::default()
            })
            .collect()
    }

    fn drawn(layers: &[LayerPaths], w: u32, h: u32) -> Vec<Pixel> {
        let beads = visible_beads(layers, &[[1.0, 0.5, 0.0]]);
        let view = Frame::around(&beads, layers)
            .unwrap()
            .fit(w as f32, h as f32);
        draw(&beads, &view, w, h)
    }

    #[test]
    fn writes_both_pictures() {
        let p = pictures(&tube(0.2), &["#ff8800".into()], (80, 60), 40);
        assert!(p.whole.starts_with(b"\x89PNG") && p.closeup.starts_with(b"\x89PNG"));
    }

    #[test]
    fn an_empty_print_has_no_picture() {
        let p = pictures(&[], &[], (80, 60), 40);
        assert!(p.whole.is_empty() && p.closeup.is_empty());
    }

    #[test]
    fn the_print_is_centred_and_in_its_colour() {
        let px = drawn(&tube(0.2), 120, 90);
        assert_eq!(px[0].0, EMPTY.0);
        let (x, y) = focus(&px, 120, 90).unwrap();
        let (depth, [r, g, b]) = px[(y as u32 * 120 + x as u32) as usize];
        assert!(depth > EMPTY.0 && r > g && g > b);
    }

    #[test]
    fn infill_and_inner_walls_are_left_out() {
        let mut layers = tube(0.2);
        for l in &mut layers {
            l.features = vec![
                Feature::SparseInfill as u8,
                Feature::InnerWall as u8,
                14,
                15,
            ];
        }
        assert!(visible_beads(&layers, &[]).is_empty());
    }
}
