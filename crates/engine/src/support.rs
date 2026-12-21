//! Normal (grid) supports.
//!
//! 1. Overhangs: the part of a layer that sticks out past the layer below
//!    by more than the threshold angle allows.
//! 2. Each overhang becomes a contact area a gap below it, and columns grow
//!    down from there, layer by layer, kept clear of the model by the XY
//!    distance. A column stops where it meets the model (or vanishes when
//!    only the build plate may carry supports).
//! 3. The top layers of a column (and the bottom ones when it stands on the
//!    model) are dense interface; the rest is sparse base lines with a loop
//!    around each island.

use crate::config::{Config, Support};
use crate::geom::{self, Point, Shapes, to_units};
use crate::infill;
use crate::slicer::Layer;
use crate::toolpath::{Path, Role};
use rayon::prelude::*;

/// Support areas of one layer.
#[derive(Debug, Clone, Default)]
pub struct SupportLayer {
    pub base: Shapes,
    pub interface: Shapes,
}

/// Volumes that change where support grows, sliced to the layers (empty
/// when there are none).
#[derive(Debug, Clone, Default)]
pub struct Masks {
    /// Support blockers: no contact area inside them.
    pub block: Vec<Shapes>,
    /// Support enforcers: whatever is not resting on the layer below gets
    /// support inside them, whatever its angle.
    pub enforce: Vec<Shapes>,
    /// Supports are off (or "manual") and only the enforcers ask for them.
    pub only_enforced: bool,
}

/// Areas that need support at each layer (empty when supports are off).
#[cfg(test)]
pub fn generate(cfg: &Config, layers: &[Layer], slices: &[Shapes]) -> Vec<SupportLayer> {
    generate_masked(cfg, layers, slices, &Masks::default())
}

/// [`generate`] with blockers and enforcers.
pub fn generate_masked(
    cfg: &Config,
    layers: &[Layer],
    slices: &[Shapes],
    masks: &Masks,
) -> Vec<SupportLayer> {
    let Some(sup) = &cfg.support else {
        return Vec::new();
    };
    let n = layers.len();
    if n < 2 {
        return vec![SupportLayer::default(); n];
    }
    let contact = contacts(cfg, sup, layers, slices, masks);
    if let Some(tree) = &sup.tree {
        return crate::tree::generate(cfg, sup, tree, layers, slices, &contact);
    }
    // Model areas to keep clear of, with the XY gap.
    let clear: Vec<Shapes> = slices
        .par_iter()
        .map(|s| geom::offset(s, to_units(sup.xy_distance)))
        .collect();
    let bottom_gap = layers_in(sup.bottom_z_distance, cfg.layer_height);

    // 2. Columns, top down.
    let mut areas: Vec<Shapes> = vec![Vec::new(); n];
    let mut carry: Shapes = Vec::new();
    for j in (0..n).rev() {
        let mut here = if contact[j].is_empty() {
            carry.clone()
        } else {
            geom::union(&carry, &contact[j])
        };
        if here.is_empty() {
            carry.clear();
            continue;
        }
        // What goes on down: everything not inside the model itself. The
        // XY gap is cut only from what prints, so the thin slivers under a
        // flaring wall pile up into a column a few layers lower.
        carry = if slices[j].is_empty() {
            here.clone()
        } else {
            geom::difference(&here, &slices[j])
        };
        // Keep off the model here and just below (the bottom Z gap).
        for k in 0..=bottom_gap {
            if let Some(c) = j.checked_sub(k).map(|i| &clear[i])
                && !c.is_empty()
            {
                here = geom::difference(&here, c);
            }
        }
        areas[j] = here;
    }
    if sup.plate_only {
        // Bottom up: a column stands only where the layer below has one, so
        // columns that ran into the model are gone all the way up.
        for j in 1..n {
            if !areas[j].is_empty() {
                areas[j] = geom::intersect(&areas[j], &areas[j - 1]);
            }
        }
    }

    // 3. Interface where a column meets the overhang or stands on the model.
    let w = sup.width;
    (0..n)
        .into_par_iter()
        .map(|j| {
            let area = &areas[j];
            if area.is_empty() {
                return SupportLayer::default();
            }
            let mut near: Shapes = Vec::new();
            for m in 0..sup.top_interface_layers {
                if let Some(c) = contact.get(j + m) {
                    near.extend(c.iter().cloned());
                }
            }
            if !sup.plate_only {
                for m in 1..=sup.bottom_interface_layers {
                    if let Some(below) = j.checked_sub(bottom_gap + m) {
                        near.extend(slices[below].iter().cloned());
                    }
                }
            }
            let interface = if near.is_empty() {
                Vec::new()
            } else {
                geom::intersect(area, &geom::union_all(&near))
            };
            let base = geom::difference(area, &interface);
            // Bits too thin to print are dropped.
            let min = to_units(w * 0.5);
            SupportLayer {
                base: geom::open(&base, min),
                interface: geom::open(&interface, min),
            }
        })
        .collect()
}

/// Overhang areas, filed under the layer whose top must hold them (a
/// `top_z_distance` gap below).
pub fn contacts(
    cfg: &Config,
    sup: &Support,
    layers: &[Layer],
    slices: &[Shapes],
    masks: &Masks,
) -> Vec<Shapes> {
    let n = layers.len();
    let overhangs: Vec<Shapes> = (0..n)
        .into_par_iter()
        .map(|i| {
            if i == 0 || slices[i].is_empty() {
                return Vec::new();
            }
            let mut ov = if masks.only_enforced {
                Vec::new()
            } else {
                overhang(cfg, sup, &layers[i], &slices[i], &slices[i - 1])
            };
            if let Some(e) = masks.enforce.get(i).filter(|e| !e.is_empty()) {
                let free = geom::difference(&slices[i], &slices[i - 1]);
                let add = geom::intersect(&free, e);
                if !add.is_empty() {
                    ov = if ov.is_empty() {
                        add
                    } else {
                        geom::union(&ov, &add)
                    };
                }
            }
            if let Some(b) = masks.block.get(i).filter(|b| !b.is_empty())
                && !ov.is_empty()
            {
                ov = geom::difference(&ov, b);
            }
            ov
        })
        .collect();
    let mut contact: Vec<Shapes> = vec![Vec::new(); n];
    for (i, ov) in overhangs.into_iter().enumerate() {
        if ov.is_empty() {
            continue;
        }
        // The support's top must stay `top_z_distance` under the overhang.
        let bottom_of_overhang = layers[i].print_z - layers[i].height;
        let limit = bottom_of_overhang - sup.top_z_distance + 1e-6;
        if let Some(j) = layers[..i].iter().rposition(|l| l.print_z <= limit) {
            contact[j].extend(ov);
        }
    }
    contact
        .into_par_iter()
        .map(|c| if c.is_empty() { c } else { geom::union_all(&c) })
        .collect()
}

/// Whole layers in a Z distance (at least one when the distance is set).
pub fn layers_in(distance: f64, layer_height: f64) -> usize {
    if distance <= 0.0 {
        0
    } else {
        (distance / layer_height).round().max(1.0) as usize
    }
}

/// What of `slice` sticks out past `below` further than the angle allows.
fn overhang(_cfg: &Config, sup: &Support, layer: &Layer, slice: &Shapes, below: &Shapes) -> Shapes {
    let reach = layer.height / sup.threshold_angle.to_radians().tan();
    let held = geom::offset(below, to_units(reach));
    let out = geom::difference(slice, &held);
    if out.is_empty() {
        return out;
    }
    // Slivers along sloped walls narrower than half a line hold themselves.
    let mut out = geom::open(&out, to_units(0.02));
    if sup.remove_small {
        let min = 4.0 * sup.width * sup.width;
        out.retain(|s| geom::shape_area_mm2(s) >= min);
    }
    if sup.expansion != 0.0 && !out.is_empty() {
        out = geom::offset(&out, to_units(sup.expansion));
    }
    out
}

/// Print paths for one layer's supports: a loop around each base island,
/// base lines, then interface lines.
pub fn paths(cfg: &Config, layer: &SupportLayer, index: usize, start: Point) -> Vec<Path> {
    // The raft is drawn with the support settings even when supports are off.
    let raft_layer = cfg.raft.as_ref().filter(|r| index < r.layers);
    let Some(sup) = cfg.support.as_ref().or(raft_layer.map(|r| &r.support)) else {
        return Vec::new();
    };
    let w = if index == 0 {
        cfg.first_layer_width
    } else {
        sup.width
    };
    let h = if index == 0 {
        cfg.first_layer_height
    } else {
        cfg.layer_height
    };
    let spacing = Config::spacing(w, h);
    let mut out = Vec::new();
    let mut pos = start;
    let mut push = |role: Role, points: Vec<Point>, pos: &mut Point| {
        if points.len() < 2 {
            return;
        }
        *pos = points[points.len() - 1];
        out.push(Path {
            role,
            width: w,
            points,
            overhang: 0,
            widths: Vec::new(),
            object: crate::skirt::NO_OBJECT,
            travel_inside: false,
            tool: None,
            region: Default::default(),
            scarf_z: Vec::new(),
            scarf_flow: Vec::new(),
        });
    };

    if !layer.base.is_empty() {
        // The loop sits half a line inside the area; lines fill what is left.
        let ring = geom::clean(
            geom::offset(&layer.base, -to_units(w / 2.0)),
            to_units(cfg.resolution),
        );
        for contour in ring.iter().flatten() {
            let mut pts = contour.clone();
            if let Some(&first) = pts.first() {
                pts.push(first);
            }
            push(Role::Support, pts, &mut pos);
        }
        let spacing_u = to_units(spacing);
        let min_span = spacing_u.saturating_mul(2);
        let wide_ring: Shapes = ring
            .iter()
            .filter(|s| {
                geom::shape_bounds(s)
                    .is_some_and(|(lo, hi)| hi.x - lo.x > min_span && hi.y - lo.y > min_span)
            })
            .cloned()
            .collect();
        let inside = if wide_ring.is_empty() {
            Vec::new()
        } else {
            geom::offset(&wide_ring, -spacing_u)
        };
        if !inside.is_empty() {
            // The first layer is denser so the columns stick to the plate.
            let pitch = if let (0, Some(r)) = (index, raft_layer) {
                spacing / r.first_density
            } else if index == 0 {
                spacing * 2.0
            } else {
                sup.base_spacing + spacing
            };
            let lines = infill::lines(&inside, sup.angle + 90.0, to_units(pitch), to_units(w), 0);
            for p in infill::connect(lines, to_units(pitch * 1.5), pos) {
                push(Role::Support, p, &mut pos);
            }
        }
    }
    if !layer.interface.is_empty() {
        let pitch = (sup.interface_spacing + spacing).max(spacing);
        // Turn 90° each layer so interface layers cross.
        let angle = sup.angle + if index.is_multiple_of(2) { 0.0 } else { 90.0 };
        let lines = infill::lines(&layer.interface, angle, to_units(pitch), to_units(w), 0);
        for p in infill::connect(lines, to_units(pitch * 1.9), pos) {
            push(Role::SupportInterface, p, &mut pos);
        }
    }
    out
}

/// Puts the raft in the first layers: the part's first layer (and any
/// support standing on it) grown by the raft expansion, more on the raft's
/// own first layer. Its top layers are dense interface for the part to sit
/// on; the rest is base.
pub fn with_raft(
    cfg: &Config,
    slices: &[Shapes],
    mut supports: Vec<SupportLayer>,
) -> Vec<SupportLayer> {
    let Some(raft) = &cfg.raft else {
        return supports;
    };
    let n = slices.len();
    supports.resize(n, SupportLayer::default());
    let r = raft.layers.min(n);
    let Some(first) = slices.get(r) else {
        return supports;
    };
    let mut under = first.clone();
    if let Some(sup) = supports.get(r) {
        under = geom::union(&under, &geom::union(&sup.base, &sup.interface));
    }
    let area = geom::offset(&under, to_units(raft.expansion));
    let interface = raft
        .support
        .top_interface_layers
        .max(1)
        .min(r.saturating_sub(1));
    for (k, layer) in supports.iter_mut().enumerate().take(r) {
        let here = if k == 0 {
            geom::offset(&area, to_units(raft.first_expansion))
        } else {
            area.clone()
        };
        *layer = if k >= r - interface {
            SupportLayer {
                base: Vec::new(),
                interface: here,
            }
        } else {
            SupportLayer {
                base: here,
                interface: Vec::new(),
            }
        };
    }
    supports
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::rect;
    use crate::slicer::plan_layers;
    use crate::testing::config;

    /// A 10 mm table top floating 5 mm over the plate on a thin leg.
    fn table(layers: &[Layer]) -> Vec<Shapes> {
        layers
            .iter()
            .map(|l| {
                if l.slice_z < 5.0 {
                    vec![rect(4.0, 4.0, 6.0, 6.0)]
                } else {
                    vec![rect(0.0, 0.0, 10.0, 10.0)]
                }
            })
            .collect()
    }

    fn on() -> Config {
        let mut cfg = config();
        cfg.support = Some(Support {
            threshold_angle: 30.0,
            top_z_distance: 0.2,
            bottom_z_distance: 0.2,
            xy_distance: 0.35,
            top_interface_layers: 2,
            bottom_interface_layers: 2,
            base_spacing: 2.5,
            interface_spacing: 0.5,
            width: 0.42,
            speed: 150.0,
            interface_speed: 80.0,
            angle: 0.0,
            expansion: 0.0,
            plate_only: false,
            remove_small: true,
            tree: None,
        });
        cfg
    }

    #[test]
    fn holds_up_the_table_top() {
        let cfg = on();
        let layers = plan_layers(&cfg, 6.0);
        let slices = table(&layers);
        let s = generate(&cfg, &layers, &slices);
        let top = layers
            .iter()
            .position(|l| l.slice_z >= 5.0)
            .expect("table top");
        // Right under the top, after the 0.2 mm gap: interface.
        assert!(s[top - 1].base.is_empty() && s[top - 1].interface.is_empty());
        assert!(geom::area_mm2(&s[top - 2].interface) > 50.0);
        // Lower down: base all the way to the plate, clear of the leg.
        assert!(geom::area_mm2(&s[3].base) > 50.0);
        assert!(geom::area_mm2(&s[0].base) > 50.0);
        let leg = geom::offset(&slices[3], to_units(0.3));
        assert!(geom::intersect(&s[3].base, &leg).is_empty());
        let p = paths(&cfg, &s[3], 3, Point::new(0, 0));
        assert!(p.iter().any(|p| p.role == Role::Support));
        let p = paths(&cfg, &s[top - 2], top - 2, Point::new(0, 0));
        assert!(p.iter().any(|p| p.role == Role::SupportInterface));
    }

    #[test]
    fn steep_walls_need_no_support() {
        let cfg = on();
        let layers = plan_layers(&cfg, 6.0);
        // A pyramid-ish wall moving out 0.1 mm a layer (about 63°).
        let slices: Vec<Shapes> = layers
            .iter()
            .map(|l| {
                let d = l.slice_z / 2.0;
                vec![rect(-d, -d, 10.0 + d, 10.0 + d)]
            })
            .collect();
        let s = generate(&cfg, &layers, &slices);
        assert!(
            s.iter()
                .all(|l| l.base.is_empty() && l.interface.is_empty())
        );
    }

    #[test]
    fn plate_only_skips_columns_on_the_model() {
        let mut cfg = on();
        if let Some(s) = &mut cfg.support {
            s.plate_only = true;
        }
        let layers = plan_layers(&cfg, 10.0);
        // A wide base, a thin neck, then a wide top over the base.
        let slices: Vec<Shapes> = layers
            .iter()
            .map(|l| {
                if l.slice_z < 2.0 || l.slice_z >= 6.0 {
                    vec![rect(0.0, 0.0, 10.0, 10.0)]
                } else {
                    vec![rect(4.0, 4.0, 6.0, 6.0)]
                }
            })
            .collect();
        let s = generate(&cfg, &layers, &slices);
        assert!(
            s.iter()
                .all(|l| l.base.is_empty() && l.interface.is_empty())
        );
    }
}
