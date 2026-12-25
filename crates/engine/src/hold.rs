//! What a part can hold up by itself, and what really needs support.
//!
//! A slope angle alone (Orca's rule) asks for support under things that
//! print well without it: the top of a screw hole, a slot, the lip of a lid,
//! engraved letters. Here every place that hangs is looked at as it prints:
//! how far it reaches past what is already there, and whether straight
//! strands could span it from one hold to another.

use crate::geom::{self, Shape, Shapes, to_units};
use crate::infill;
use crate::overhang::ShapeIndex;
use crate::slicer::Layer;
use brixell_mesh::Mesh;
use rayon::prelude::*;

/// A ledge up to this long (mm) hangs from the walls beside it.
const LEDGE: f64 = 1.5;
/// Strands up to this long (mm) hold straight between two sides.
const SPAN: f64 = 15.0;
/// How far down (mm) the slope of a hanging place is followed. A gentle
/// slope passes over a few layers and sags when it goes on for long.
const LOOK_BACK: [f64; 4] = [0.4, 1.0, 3.0, 6.0];
/// The slope (degrees from the plate) a part keeps up for any length.
const SAFE_SLOPE: f64 = 30.0;
/// Bits smaller than this (mm²) are left by the slicing, not by the model.
const SPECK: f64 = 0.2;

/// Whether straight strands in some direction go over `area` from one part
/// of `below` to another, none longer than `max` mm. `slack` is how far from
/// `below` (mm) a strand may end.
pub fn spans(area: &[Shape], below: &Shapes, max: f64, slack: f64) -> bool {
    if area.is_empty() || below.is_empty() {
        return area.is_empty();
    }
    let holds = ShapeIndex::new(below);
    let reach = slack * geom::SCALE;
    let held = |p| holds.contains(p) || holds.border_within(p, reach).is_some();
    let longest = max * geom::SCALE;
    (0..12).any(|k| {
        let lines = infill::lines(area, f64::from(k) * 15.0, to_units(0.4), 0, 0);
        let (mut all, mut good) = (0.0, 0.0);
        for l in &lines {
            let len = (geom::dist2(l.a, l.b) as f64).sqrt();
            all += len;
            // A strand no longer than the slack is near a hold at both ends
            // even when it sticks out from it.
            let sure = len > 2.0 * reach || (holds.contains(l.a) && holds.contains(l.b));
            if sure && len <= longest && held(l.a) && held(l.b) {
                good += len;
            }
        }
        // The odd short strand in a corner leans on its neighbours.
        all > 0.0 && good >= all * 0.95
    })
}

/// Whether `piece`, which hangs from layer `i`, would fall or sag without
/// support. `angle` is the slope from which support is asked for: more than
/// the usual 30° means the person wants more of it, so less is let through.
pub fn falls(
    piece: &Shape,
    i: usize,
    layers: &[Layer],
    slices: &[Shapes],
    angle: f64,
    width: f64,
) -> bool {
    let one = std::slice::from_ref(piece);
    let strict = if angle > SAFE_SLOPE {
        SAFE_SLOPE / angle
    } else {
        1.0
    };
    let (ledge, span) = (LEDGE * strict, SPAN * strict);
    let slope = if angle > 0.0 { angle } else { SAFE_SLOPE };
    let rise = 1.0 / slope.to_radians().tan();
    let Some((lo, hi)) = geom::bounds(one) else {
        return false;
    };
    // Only what stands near the piece can hold it.
    let near = |from: &Shapes, reach: f64| -> Shapes {
        let r = to_units(reach);
        geom::filter_overlapping(
            from,
            (
                geom::Point::new(lo.x - r, lo.y - r),
                geom::Point::new(hi.x + r, hi.y + r),
            ),
        )
    };
    let step = layers[i].height * rise + width;
    let below = near(&slices[i - 1], step + span);
    let touching = geom::intersect(&geom::offset(one, to_units(step)), &below);
    if touching.is_empty() {
        return true;
    }
    let sticks_out = |reach: f64, held: &Shapes| {
        let far = geom::difference(one, &geom::offset(held, to_units(reach)));
        geom::area_mm2(&geom::open(&far, to_units(0.05))) > 0.01
    };
    if sticks_out(ledge, &below) && !spans(one, &below, span, step) {
        return true;
    }
    // The same, further down the slope it stands on.
    let whole = near(&slices[i], 0.0);
    LOOK_BACK.iter().any(|&depth| {
        let from = layers[i].print_z - layers[i].height - depth;
        let Some(j) = layers[..i].iter().rposition(|l| l.print_z <= from + 1e-6) else {
            return false;
        };
        let deep = layers[i].print_z - layers[j].print_z;
        let reach = ledge + deep * rise;
        let held = near(&slices[j], reach + span);
        if !sticks_out(reach, &held) {
            return false;
        }
        if held.is_empty() {
            return true;
        }
        let mut open = geom::difference(&whole, &held);
        open.retain(|s| !geom::intersect(std::slice::from_ref(s), one).is_empty());
        !spans(&open, &held, span, width)
    })
}

/// Surface (mm²) of a part, as it stands, that would fall or sag without
/// support: 0 when it prints well with none. The part is all of `solids`
/// joined, less `cuts`. `angle` as in [`falls`].
pub fn support_need(solids: &[Mesh], cuts: &[Mesh], layer_height: f64, angle: f64) -> f64 {
    let bounds: Vec<_> = solids.iter().filter_map(Mesh::bounds).collect();
    let floor = bounds.iter().map(|b| b.min.z).fold(f32::INFINITY, f32::min);
    let top = bounds
        .iter()
        .map(|b| b.max.z)
        .fold(f32::NEG_INFINITY, f32::max);
    if floor >= top {
        return 0.0;
    }
    let height = f64::from(top - floor);
    // Tall parts are looked at in thicker layers: the answer is the same and
    // it stays quick.
    let h = layer_height.clamp(0.1, 0.4).max(height / 800.0);
    let layers = even_layers(height, h);
    let slice = |mesh: &Mesh| {
        let mut standing = mesh.clone();
        for v in &mut standing.vertices {
            v.z -= floor;
        }
        crate::slicer::slice_mesh(&standing, &layers, 20)
    };
    let mut slices = vec![Shapes::new(); layers.len()];
    for (meshes, cut) in [(solids, false), (cuts, true)] {
        for mesh in meshes {
            for (all, one) in slices.iter_mut().zip(slice(mesh)) {
                if cut {
                    *all = geom::difference(all, &one);
                } else if all.is_empty() {
                    *all = one;
                } else {
                    *all = geom::union(all, &one);
                }
            }
        }
    }
    let width = 0.42;
    (1..layers.len())
        .into_par_iter()
        .map(|i| {
            let hanging = hanging(i, &layers, &slices, angle);
            hanging
                .iter()
                .filter(|s| geom::shape_area_mm2(s) >= SPECK)
                .filter(|s| falls(s, i, &layers, &slices, angle, width))
                .map(geom::shape_area_mm2)
                .sum::<f64>()
        })
        .sum()
}

fn even_layers(height: f64, h: f64) -> Vec<Layer> {
    (0..(height / h).ceil() as usize)
        .map(|i| Layer {
            print_z: (i + 1) as f64 * h,
            height: h,
            slice_z: (i as f64 + 0.5) * h,
        })
        .collect()
}

/// What of layer `i` leans out more than `angle` allows.
fn hanging(i: usize, layers: &[Layer], slices: &[Shapes], angle: f64) -> Shapes {
    if slices[i].is_empty() {
        return Vec::new();
    }
    let slope = if angle > 0.0 { angle } else { SAFE_SLOPE };
    let reach = layers[i].height / slope.to_radians().tan();
    let held = geom::offset(&slices[i - 1], to_units(reach));
    geom::open(&geom::difference(&slices[i], &held), to_units(0.02))
}
