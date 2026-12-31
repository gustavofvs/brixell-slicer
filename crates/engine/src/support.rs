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

use crate::config::{Config, Support, SupportBase, SupportInterface, SupportStyle};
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
    /// Interface standing on the part, at the bottom interface spacing.
    pub bottom: Shapes,
    /// The top contact layer when it is printed as loops.
    pub top: Shapes,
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
    let contact = contacts(sup, layers, slices, masks);
    let mut out = match &sup.tree {
        Some(tree) if tree.hybrid => {
            // Wide flat overhangs get columns, the rest branches.
            let wide_min = to_units(tree.branch_distance);
            let (wide, narrow): (Vec<Shapes>, Vec<Shapes>) = contact
                .par_iter()
                .map(|c| {
                    if c.is_empty() {
                        return (Vec::new(), Vec::new());
                    }
                    let wide = geom::open(c, wide_min);
                    if wide.is_empty() {
                        return (Vec::new(), c.clone());
                    }
                    let core = geom::intersect(c, &geom::offset(&wide, wide_min));
                    (core.clone(), geom::difference(c, &core))
                })
                .unzip();
            let columns = columns(cfg, sup, layers, slices, &wide);
            let branches = crate::tree::generate(cfg, sup, tree, layers, slices, &narrow);
            columns
                .into_par_iter()
                .zip(branches)
                .map(|(a, b)| SupportLayer {
                    base: merge(&a.base, &b.base),
                    interface: merge(&a.interface, &b.interface),
                    bottom: merge(&a.bottom, &b.bottom),
                    top: Vec::new(),
                })
                .collect()
        }
        Some(tree) => crate::tree::generate(cfg, sup, tree, layers, slices, &contact),
        None => columns(cfg, sup, layers, slices, &contact),
    };
    if sup.interface_loops {
        // The interface right under the overhang is printed as loops.
        out.par_iter_mut().enumerate().for_each(|(j, l)| {
            let Some(c) = contact.get(j).filter(|c| !c.is_empty()) else {
                return;
            };
            if l.interface.is_empty() {
                return;
            }
            let top = geom::intersect(&l.interface, c);
            if !top.is_empty() {
                l.interface = geom::difference(&l.interface, &top);
                l.top = top;
            }
        });
    }
    out
}

fn merge(a: &Shapes, b: &Shapes) -> Shapes {
    match (a.is_empty(), b.is_empty()) {
        (true, _) => b.clone(),
        (_, true) => a.clone(),
        _ => geom::union(a, b),
    }
}

/// Model areas to keep clear of: the XY gap, or the first layer gap on the
/// first layer.
pub fn clearance(sup: &Support, slices: &[Shapes]) -> Vec<Shapes> {
    slices
        .par_iter()
        .enumerate()
        .map(|(i, s)| {
            let gap = if i == 0 {
                sup.first_layer_gap
            } else {
                sup.xy_distance
            };
            geom::offset(s, to_units(gap))
        })
        .collect()
}

/// Columns under each contact area, down to the plate or the part.
fn columns(
    cfg: &Config,
    sup: &Support,
    layers: &[Layer],
    slices: &[Shapes],
    contact: &[Shapes],
) -> Vec<SupportLayer> {
    let n = layers.len();
    let clear = clearance(sup, slices);
    let bottom_gap = layers_in(sup.bottom_z_distance, cfg.layer_height);
    // Grid style closes nearby columns into blocks along the support lines.
    let grid = matches!(sup.style, SupportStyle::Default | SupportStyle::Grid)
        .then(|| to_units(sup.base_spacing + sup.width));

    // 2. Columns, top down.
    let mut areas: Vec<Shapes> = vec![Vec::new(); n];
    let mut carry: Shapes = Vec::new();
    for j in (0..n).rev() {
        let mut here = if contact[j].is_empty() {
            carry.clone()
        } else {
            let joined = geom::union(&carry, &contact[j]);
            match grid {
                Some(r) => geom::offset(&geom::offset(&joined, r), -r),
                None => joined,
            }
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
            let mut under: Shapes = Vec::new();
            if !sup.plate_only {
                for m in 1..=sup.bottom_interface_layers {
                    if let Some(below) = j.checked_sub(bottom_gap + m) {
                        under.extend(slices[below].iter().cloned());
                    }
                }
            }
            let interface = if near.is_empty() {
                Vec::new()
            } else {
                geom::intersect(area, &geom::union_all(&near))
            };
            let bottom = if under.is_empty() {
                Vec::new()
            } else {
                let b = geom::intersect(area, &geom::union_all(&under));
                if interface.is_empty() {
                    b
                } else {
                    geom::difference(&b, &interface)
                }
            };
            let base = geom::difference(area, &merge(&interface, &bottom));
            // Bits too thin to print are dropped.
            let min = to_units(w * 0.5);
            SupportLayer {
                base: geom::open(&base, min),
                interface: geom::open(&interface, min),
                bottom: geom::open(&bottom, min),
                top: Vec::new(),
            }
        })
        .collect()
}

/// Overhang areas, filed under the layer whose top must hold them (a
/// `top_z_distance` gap below).
fn contacts(sup: &Support, layers: &[Layer], slices: &[Shapes], masks: &Masks) -> Vec<Shapes> {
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
                overhang(sup, i, layers, slices)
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
fn overhang(sup: &Support, index: usize, layers: &[Layer], slices: &[Shapes]) -> Shapes {
    let out = leaning(sup, index, layers, slices);
    let points = crate::hold::points(index, layers, slices, sup.width);
    if points.is_empty() {
        out
    } else {
        merge(&out, &points)
    }
}

fn leaning(sup: &Support, index: usize, layers: &[Layer], slices: &[Shapes]) -> Shapes {
    let (layer, slice, below) = (&layers[index], &slices[index], &slices[index - 1]);
    let reach = if index < sup.enforce_layers {
        // The first layers get support under anything that hangs.
        0.0
    } else if sup.threshold_angle > 0.0 {
        layer.height / sup.threshold_angle.to_radians().tan()
    } else {
        // Held when at least the overlap share of a line rests below.
        sup.width * (1.0 - sup.threshold_overlap)
    };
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
    if sup.critical_only && !out.is_empty() {
        // Islands that start in mid air, and parts sticking out more than
        // 3 mm past the layer below (cantilevers).
        let far = geom::offset(below, to_units(3.0));
        out.retain(|s| {
            let one = std::slice::from_ref(s);
            let anchored =
                !geom::intersect(&geom::offset(one, to_units(sup.width)), below).is_empty();
            !anchored || !geom::difference(one, &far).is_empty()
        });
    }
    if sup.bridge_no_support && sup.max_bridge_length > 0.0 && !out.is_empty() {
        // A bridge: held below on two or more sides and narrower than the
        // longest bridge the printer can span.
        let half = to_units(sup.max_bridge_length / 2.0);
        let touch = to_units(sup.width);
        out.retain(|s| {
            let one = std::slice::from_ref(s);
            let anchors = geom::intersect(&geom::offset(one, touch), below);
            let narrow = geom::open(one, half).is_empty();
            !(anchors.len() >= 2 && narrow)
        });
    }
    if !sup.everything && index >= sup.enforce_layers {
        // Short bridges, ledges and the tops of holes hold themselves.
        out.retain(|s| {
            crate::hold::falls(
                s,
                index,
                layers,
                slices,
                sup.threshold_angle,
                sup.width,
                sup.stretch,
            )
        });
    }
    if sup.expansion != 0.0 && !out.is_empty() {
        out = geom::offset_round(&out, to_units(sup.expansion));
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
        // The loops sit half a line inside the area; lines fill what is left.
        let mut ring = geom::clean(
            geom::offset(&layer.base, -to_units(w / 2.0)),
            to_units(cfg.resolution),
        );
        let spacing_u = to_units(spacing);
        for k in 0..sup.walls.max(1) {
            if k > 0 {
                ring = geom::offset(&ring, -spacing_u);
            }
            for contour in ring.iter().flatten() {
                let mut pts = contour.clone();
                if let Some(&first) = pts.first() {
                    pts.push(first);
                }
                push(Role::Support, pts, &mut pos);
            }
        }
        let min_span = spacing_u.saturating_mul(2);
        let wide_ring: Shapes = ring
            .iter()
            .filter(|s| {
                geom::shape_bounds(s)
                    .is_some_and(|(lo, hi)| hi.x - lo.x > min_span && hi.y - lo.y > min_span)
            })
            .cloned()
            .collect();
        let pattern = if raft_layer.is_some() {
            SupportBase::Default
        } else {
            sup.base_pattern
        };
        let inside = if wide_ring.is_empty() || pattern == SupportBase::Hollow {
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
            } else if pattern == SupportBase::Lightning {
                (sup.base_spacing + spacing) * 2.0
            } else {
                sup.base_spacing + spacing
            };
            let mut angle = sup.angle + 90.0;
            if pattern == SupportBase::RectilinearGrid && !index.is_multiple_of(2) {
                angle += 90.0;
            }
            if pattern == SupportBase::Honeycomb && index > 0 {
                let density = (spacing / pitch).clamp(0.05, 1.0);
                // It fills the whole box around the area: only what is inside counts.
                let cells = crate::curves::honeycomb(
                    &inside,
                    Point::new(0, 0),
                    sup.angle,
                    spacing,
                    density,
                );
                let cut = crate::curves::clip(&cells, &inside, w * geom::SCALE, 0, true);
                for (l, mid) in cut.lines.iter().zip(cut.inner) {
                    push(
                        Role::Support,
                        [vec![l.a], mid, vec![l.b]].concat(),
                        &mut pos,
                    );
                }
            } else {
                let lines = infill::lines(&inside, angle, to_units(pitch), to_units(w), 0);
                for p in infill::connect(lines, to_units(pitch * 1.5), pos) {
                    push(Role::Support, p, &mut pos);
                }
            }
        }
    }
    let start = pos;
    let interface_lines = |area: &Shapes, gap: f64, out: &mut dyn FnMut(Vec<Point>)| {
        let pitch = (gap + spacing).max(spacing);
        let pattern = if raft_layer.is_some() {
            SupportInterface::Auto
        } else {
            sup.interface_pattern
        };
        let turn = if index.is_multiple_of(2) { 0.0 } else { 90.0 };
        let angles: &[f64] = match pattern {
            SupportInterface::Rectilinear => &[0.0],
            SupportInterface::Grid => &[0.0, 90.0],
            SupportInterface::Concentric => {
                for c in crate::curves::concentric(
                    &geom::offset(area, -to_units(w / 2.0)),
                    to_units(pitch),
                    to_units(cfg.resolution),
                ) {
                    out(c);
                }
                return;
            }
            // Turn 90° each layer so interface layers cross.
            SupportInterface::Auto | SupportInterface::RectilinearInterlaced => &[turn],
        };
        for a in angles {
            let lines = infill::lines(area, sup.angle + a, to_units(pitch), to_units(w), 0);
            for p in infill::connect(lines, to_units(pitch * 1.9), start) {
                out(p);
            }
        }
    };
    let mut interface: Vec<Vec<Point>> = Vec::new();
    if !layer.interface.is_empty() {
        interface_lines(&layer.interface, sup.interface_spacing, &mut |p| {
            interface.push(p)
        });
    }
    if !layer.bottom.is_empty() {
        interface_lines(&layer.bottom, sup.bottom_interface_spacing, &mut |p| {
            interface.push(p)
        });
    }
    if !layer.top.is_empty() {
        let pitch = to_units(spacing);
        interface.extend(crate::curves::concentric(
            &geom::offset(&layer.top, -to_units(w / 2.0)),
            pitch,
            to_units(cfg.resolution),
        ));
    }
    for p in interface {
        push(Role::SupportInterface, p, &mut pos);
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
    let area = geom::offset_round(&under, to_units(raft.expansion));
    let interface = raft
        .support
        .top_interface_layers
        .max(1)
        .min(r.saturating_sub(1));
    for (k, layer) in supports.iter_mut().enumerate().take(r) {
        let here = if k == 0 {
            geom::offset_round(&area, to_units(raft.first_expansion))
        } else {
            area.clone()
        };
        *layer = if k >= r - interface {
            SupportLayer {
                interface: here,
                ..Default::default()
            }
        } else {
            SupportLayer {
                base: here,
                ..Default::default()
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
            tree: None,
            ..Default::default()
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

    /// A wall leaning out 0.5 mm a layer: past the 30° limit, but anchored
    /// all along.
    fn slope(layers: &[Layer]) -> Vec<Shapes> {
        layers
            .iter()
            .map(|l| {
                let d = l.slice_z * 2.5;
                vec![rect(-d, 0.0, 10.0, 10.0)]
            })
            .collect()
    }

    fn total(s: &[SupportLayer]) -> f64 {
        s.iter()
            .map(|l| {
                geom::area_mm2(&l.base) + geom::area_mm2(&l.interface) + geom::area_mm2(&l.bottom)
            })
            .sum()
    }

    #[test]
    fn critical_regions_only_skips_gentle_slopes_but_holds_the_table() {
        let mut cfg = on();
        let layers = plan_layers(&cfg, 4.0);
        let slices = slope(&layers);
        assert!(total(&generate(&cfg, &layers, &slices)) > 1.0);
        if let Some(s) = &mut cfg.support {
            s.critical_only = true;
        }
        assert!(total(&generate(&cfg, &layers, &slices)) < 1e-6);
        let layers = plan_layers(&cfg, 6.0);
        assert!(total(&generate(&cfg, &layers, &table(&layers))) > 50.0);
    }

    #[test]
    fn zero_angle_uses_the_overlap() {
        let mut cfg = on();
        let layers = plan_layers(&cfg, 4.0);
        let slices = slope(&layers);
        if let Some(s) = &mut cfg.support {
            s.threshold_angle = 0.0;
            // 0.5 mm out on a 0.42 mm line: even 0% overlap leaves it hanging.
            s.threshold_overlap = 0.0;
        }
        assert!(total(&generate(&cfg, &layers, &slices)) > 1.0);
        let gentle: Vec<Shapes> = layers
            .iter()
            .map(|l| vec![rect(-l.slice_z, 0.0, 10.0, 10.0)])
            .collect();
        // 0.2 mm out: held with a 50% overlap, not with 90%.
        if let Some(s) = &mut cfg.support {
            s.threshold_overlap = 0.5;
        }
        assert!(total(&generate(&cfg, &layers, &gentle)) < 1e-6);
        if let Some(s) = &mut cfg.support {
            s.threshold_overlap = 0.9;
        }
        assert!(total(&generate(&cfg, &layers, &gentle)) > 1.0);
    }

    #[test]
    fn bridges_go_unsupported_when_short_enough() {
        let mut cfg = on();
        let layers = plan_layers(&cfg, 6.0);
        // Two 3 mm posts 6 mm apart with a deck across them at 4 mm.
        let slices: Vec<Shapes> = layers
            .iter()
            .map(|l| {
                if l.slice_z < 4.0 {
                    vec![rect(0.0, 0.0, 3.0, 10.0), rect(9.0, 0.0, 12.0, 10.0)]
                } else {
                    vec![rect(0.0, 0.0, 12.0, 10.0)]
                }
            })
            .collect();
        assert!(total(&generate(&cfg, &layers, &slices)) > 20.0);
        if let Some(s) = &mut cfg.support {
            s.bridge_no_support = true;
            s.max_bridge_length = 10.0;
        }
        assert!(total(&generate(&cfg, &layers, &slices)) < 1e-6);
        // Longer than the limit: supported again.
        if let Some(s) = &mut cfg.support {
            s.max_bridge_length = 3.0;
        }
        assert!(total(&generate(&cfg, &layers, &slices)) > 20.0);
    }

    #[test]
    fn first_layer_gap_widens_only_the_first_layer() {
        let mut cfg = on();
        let layers = plan_layers(&cfg, 6.0);
        let slices = table(&layers);
        let near = |s: &[SupportLayer], i: usize| {
            let zone = geom::offset(&slices[i], to_units(1.0));
            geom::area_mm2(&geom::intersect(&s[i].base, &zone))
        };
        let before = generate(&cfg, &layers, &slices);
        if let Some(s) = &mut cfg.support {
            s.first_layer_gap = 1.0;
        }
        let after = generate(&cfg, &layers, &slices);
        assert!(near(&before, 0) > 0.5);
        assert!(near(&after, 0) < 1e-6);
        assert!((near(&before, 3) - near(&after, 3)).abs() < 1e-6);
    }

    #[test]
    fn base_and_interface_patterns_draw_differently() {
        let cfg = on();
        let layers = plan_layers(&cfg, 6.0);
        let slices = table(&layers);
        let s = generate(&cfg, &layers, &slices);
        let draw = |f: &dyn Fn(&mut Support), j: usize| {
            let mut c = cfg.clone();
            if let Some(sup) = &mut c.support {
                f(sup);
            }
            paths(&c, &s[j], j, Point::new(0, 0))
                .iter()
                .map(|p| p.points.clone())
                .collect::<Vec<_>>()
        };
        let top = layers.iter().position(|l| l.slice_z >= 5.0).unwrap() - 2;
        let plain = draw(&|_| {}, 3);
        for b in [
            SupportBase::RectilinearGrid,
            SupportBase::Honeycomb,
            SupportBase::Lightning,
            SupportBase::Hollow,
        ] {
            let lines = draw(&|s| s.base_pattern = b, 3);
            assert_ne!(lines, plain, "{b:?}");
            // Nothing of it beside the support, where the part may be.
            let room = crate::overhang::ShapeIndex::new(&geom::offset(&s[3].base, 10));
            for p in lines.iter().flatten() {
                assert!(room.contains(*p), "{b:?} {p:?}");
            }
        }
        let hollow = draw(&|s| s.base_pattern = SupportBase::Hollow, 3);
        assert!(hollow.len() < plain.len());
        let plain = draw(&|_| {}, top);
        for i in [SupportInterface::Concentric, SupportInterface::Grid] {
            assert_ne!(draw(&|s| s.interface_pattern = i, top), plain, "{i:?}");
        }
        assert_ne!(draw(&|s| s.walls = 3, 3), draw(&|_| {}, 3));
    }
}
