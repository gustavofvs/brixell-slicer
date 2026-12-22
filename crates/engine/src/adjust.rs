//! Changes to the cut layers before walls are made: holes closed, small
//! cracks closed, round holes turned into polyholes, and overhangs too steep
//! to print filled with a cone below them.

use crate::config::{Config, Polyholes, PrintableOverhang};
use crate::geom::{self, Contour, Point, Shape, Shapes, to_units};
use crate::slicer::Layer;
use rayon::prelude::*;

/// Up to this radius, slicing already closes the cracks (mm); Orca's
/// default of 0.049 changes nothing more.
const CLOSED_BY_SLICING: f64 = 0.05;

/// Whether `adjust` would change anything with these settings.
pub fn needed(cfg: &Config) -> bool {
    cfg.close_holes
        || cfg.closing_radius > CLOSED_BY_SLICING
        || cfg.polyholes.is_some()
        || cfg.printable_overhang.is_some()
}

/// The layers of one object after the shape settings.
pub fn adjust(cfg: &Config, layers: &[Layer], slices: &[Shapes]) -> Vec<Shapes> {
    let mut out: Vec<Shapes> = slices
        .par_iter()
        .enumerate()
        .map(|(i, shapes)| {
            let mut s = shapes.clone();
            if s.is_empty() {
                return s;
            }
            if cfg.close_holes {
                s = s
                    .into_iter()
                    .filter_map(|sh| sh.into_iter().next())
                    .map(|c| vec![c])
                    .collect();
                s = geom::union_all(&s);
            }
            if cfg.closing_radius > CLOSED_BY_SLICING {
                let r = to_units(cfg.closing_radius);
                s = geom::offset(&geom::offset(&s, r), -r);
            }
            if let Some(p) = cfg.polyholes {
                s = polyholes(&s, p, i);
            }
            s
        })
        .collect();
    if let Some(p) = cfg.printable_overhang {
        printable(&mut out, layers, p);
    }
    out
}

/// Every hole close enough to a circle becomes a regular polygon whose
/// inscribed circle is the hole: printed holes shrink less that way.
fn polyholes(shapes: &Shapes, p: Polyholes, layer: usize) -> Shapes {
    shapes
        .iter()
        .map(|shape| {
            let mut shape = shape.clone();
            for hole in shape.iter_mut().skip(1) {
                if let Some(poly) = polyhole(hole, p, layer) {
                    *hole = poly;
                }
            }
            shape
        })
        .collect()
}

fn polyhole(hole: &Contour, p: Polyholes, layer: usize) -> Option<Contour> {
    if hole.len() < 6 {
        return None;
    }
    let n = hole.len() as f64;
    let (cx, cy) = hole.iter().fold((0.0, 0.0), |(x, y), q| {
        (x + f64::from(q.x) / n, y + f64::from(q.y) / n)
    });
    let radii: Vec<f64> = hole
        .iter()
        .map(|q| (f64::from(q.x) - cx).hypot(f64::from(q.y) - cy))
        .collect();
    let r = radii.iter().sum::<f64>() / n;
    if r <= 0.0 {
        return None;
    }
    let limit = if p.relative {
        r * p.threshold / 100.0
    } else {
        p.threshold * geom::SCALE
    };
    if radii.iter().any(|&ri| (ri - r).abs() > limit.max(1.0)) {
        return None;
    }
    // Nophead's rule: about four sides per millimetre of radius, at least three.
    let r_mm = r / geom::SCALE;
    let sides = ((4.0 * r_mm).round() as usize).max(3);
    let step = std::f64::consts::TAU / sides as f64;
    let turn = if p.twisted {
        (layer % 2) as f64 * step / 2.0
    } else {
        0.0
    };
    let big = r / (step / 2.0).cos();
    let mut poly: Contour = (0..sides)
        .map(|k| {
            let a = turn + step * k as f64;
            Point::new(
                (cx + big * a.cos()).round() as i32,
                (cy + big * a.sin()).round() as i32,
            )
        })
        .collect();
    if (geom::signed_area2(&poly) > 0) != (geom::signed_area2(hole) > 0) {
        poly.reverse();
    }
    Some(poly)
}

/// From the top down, each layer grows to hold the one above, shrunk by
/// what the overhang angle allows: steep overhangs get a cone under them.
fn printable(slices: &mut [Shapes], layers: &[Layer], p: PrintableOverhang) {
    let tan = p.angle.to_radians().tan();
    for i in (0..slices.len().saturating_sub(1)).rev() {
        if slices[i + 1].is_empty() || slices[i].is_empty() {
            continue;
        }
        let h = layers.get(i + 1).map_or(0.2, |l| l.height);
        let held = geom::offset(&slices[i + 1], -to_units(h * tan).max(1));
        if held.is_empty() {
            continue;
        }
        let grown = geom::union(&slices[i], &held);
        slices[i] = if p.hole_area > 0.0 {
            // Big holes in the base stay open.
            let holes: Shapes = slices[i]
                .iter()
                .flat_map(|s| s.iter().skip(1))
                .map(|c| vec![c.iter().rev().copied().collect::<Contour>()])
                .filter(|s: &Shape| geom::shape_area_mm2(s).abs() > p.hole_area)
                .collect();
            if holes.is_empty() {
                grown
            } else {
                geom::difference(&grown, &holes)
            }
        } else {
            grown
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::point_mm;

    fn circle(cx: f64, cy: f64, r: f64, n: usize, ccw: bool) -> Contour {
        let mut c: Contour = (0..n)
            .map(|k| {
                let a = std::f64::consts::TAU * k as f64 / n as f64;
                point_mm(cx + r * a.cos(), cy + r * a.sin())
            })
            .collect();
        if !ccw {
            c.reverse();
        }
        c
    }

    fn square(s: f64) -> Contour {
        vec![
            point_mm(0.0, 0.0),
            point_mm(s, 0.0),
            point_mm(s, s),
            point_mm(0.0, s),
        ]
    }

    #[test]
    fn round_holes_become_polyholes() {
        let shape = vec![square(20.0), circle(10.0, 10.0, 2.5, 64, false)];
        let p = Polyholes {
            threshold: 0.02,
            relative: false,
            twisted: false,
        };
        let out = polyholes(&vec![shape.clone()], p, 0);
        // 2.5 mm radius: ten sides, each corner just outside the circle.
        assert_eq!(out[0][1].len(), 10);
        assert!(geom::signed_area2(&out[0][1]) < 0, "still a hole");
        let far = out[0][1]
            .iter()
            .map(|q| (geom::to_mm(q.x) - 10.0).hypot(geom::to_mm(q.y) - 10.0))
            .fold(0.0, f64::max);
        assert!(far > 2.5 && far < 2.7, "{far}");
        // A square hole is not a circle.
        let squared = vec![square(20.0), {
            let mut s = square(5.0);
            s.reverse();
            s
        }];
        assert_eq!(polyholes(&vec![squared.clone()], p, 0), vec![squared]);
    }

    #[test]
    fn steep_overhangs_get_a_cone() {
        // A 10 mm plate floating over a 2 mm stem: the layers under the
        // plate widen towards it.
        let stem = vec![vec![{
            let mut c = square(2.0);
            for q in &mut c {
                q.x += to_units(9.0);
                q.y += to_units(9.0);
            }
            c
        }]];
        let plate = vec![vec![square(20.0)]];
        let layers: Vec<Layer> = (0..20)
            .map(|k| Layer {
                print_z: 0.2 * (k + 1) as f64,
                height: 0.2,
                slice_z: 0.2 * k as f64 + 0.1,
            })
            .collect();
        let mut slices: Vec<Shapes> = (0..20)
            .map(|k| if k < 15 { stem.clone() } else { plate.clone() })
            .collect();
        printable(
            &mut slices,
            &layers,
            PrintableOverhang {
                angle: 45.0,
                hole_area: 0.0,
            },
        );
        let area = |s: &Shapes| s.iter().map(geom::shape_area_mm2).sum::<f64>();
        assert!(area(&slices[14]) > 300.0, "{}", area(&slices[14]));
        assert!(area(&slices[0]) > area(&stem), "the cone reaches the bed");
        assert!(area(&slices[0]) < area(&slices[14]));
    }
}
