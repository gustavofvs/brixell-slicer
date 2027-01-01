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
/// Arms that meet within this height (mm) are an arch, which holds itself.
const CROWN: f64 = 1.0;
/// Nothing falls from lower than this (mm) over the plate.
const FLOOR: f64 = 0.41;
/// A point that starts in mid air counts once it goes up alone this far
/// (mm). A shorter one is texture under something that is held anyway.
const ALONE: f64 = 1.0;
/// Radius (mm) of the pad that carries such a point.
const PAD: f64 = 1.0;

/// How far a filament reaches over air, as a share of what PLA does: it sets
/// at once under the fan, while the others stay soft for longer. Cautious
/// values of ours, not measured in prints yet.
pub fn stretch(material: &str) -> f64 {
    let m = material.to_ascii_uppercase();
    let is = |names: &[&str]| names.iter().any(|n| m.starts_with(n));
    if is(&["TPU", "TPE", "PEBA"]) {
        0.5
    } else if is(&["PETG", "PCTG", "PET"]) {
        0.7
    } else if is(&["ABS", "ASA", "HIPS", "PC", "PA", "PP"]) {
        0.8
    } else {
        1.0
    }
}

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

/// Whether the strands over `area` that do hold carry all of `piece`: what is
/// up to `ledge` mm beside one of them leans on it. One odd edge then asks for
/// nothing under a bridge that holds, and neither does a slope next to it.
fn carried(
    piece: &[Shape],
    area: &[Shape],
    below: &Shapes,
    max: f64,
    slack: f64,
    ledge: f64,
) -> bool {
    if spans(area, below, max, slack) {
        return true;
    }
    if below.is_empty() {
        return false;
    }
    let holds = ShapeIndex::new(below);
    let reach = slack * geom::SCALE;
    let held = |p| holds.contains(p) || holds.border_within(p, reach).is_some();
    let longest = max * geom::SCALE;
    let thin = |s: &[Shape]| geom::area_mm2(&geom::open(s, to_units(0.05))) <= 0.01;
    (0..12).any(|k| {
        let strands: Shapes = infill::lines(area, f64::from(k) * 15.0, to_units(0.4), 0, 0)
            .iter()
            .filter_map(|l| {
                let len = (geom::dist2(l.a, l.b) as f64).sqrt();
                let sure = len > 2.0 * reach || (holds.contains(l.a) && holds.contains(l.b));
                if len < 1.0 || len > longest || !sure || !held(l.a) || !held(l.b) {
                    return None;
                }
                let side = f64::from(to_units(0.2)) / len;
                let (dx, dy) = (
                    (f64::from(l.b.y - l.a.y) * side) as i32,
                    (f64::from(l.a.x - l.b.x) * side) as i32,
                );
                let at = |p: geom::Point, s: i32| geom::Point::new(p.x + s * dx, p.y + s * dy);
                let quad = vec![at(l.a, 1), at(l.b, 1), at(l.b, -1), at(l.a, -1)];
                geom::shapes_from_loops(vec![quad]).pop()
            })
            .collect();
        !strands.is_empty()
            && thin(&geom::difference(
                piece,
                &geom::offset(&geom::union_all(&strands), to_units(ledge)),
            ))
    })
}

/// Whether `piece`, which hangs from layer `i`, would fall or sag without
/// support. `angle` is the slope from which support is asked for: more than
/// the usual 30° means the person wants more of it, so less is let through.
/// `stretch` is what [`stretch`] says of the filament.
pub fn falls(
    piece: &Shape,
    i: usize,
    layers: &[Layer],
    slices: &[Shapes],
    angle: f64,
    width: f64,
    stretch: f64,
) -> bool {
    // So close to the plate there is no room for a support and the gap over
    // it, and nowhere to fall either.
    if layers[i].print_z - layers[i].height <= FLOOR {
        return false;
    }
    let one = std::slice::from_ref(piece);
    let strict = if angle > SAFE_SLOPE {
        SAFE_SLOPE / angle
    } else {
        1.0
    };
    let (ledge, span) = (LEDGE * strict * stretch, SPAN * strict * stretch);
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
    // What of the piece is farther than `reach` from what holds it.
    let far = |reach: f64, held: &Shapes| {
        let out = geom::difference(one, &geom::offset(held, to_units(reach)));
        geom::open(&out, to_units(0.05))
    };
    let sticks_out = |reach: f64, held: &Shapes| geom::area_mm2(&far(reach, held)) > 0.01;
    if sticks_out(ledge, &below) && !carried(&far(ledge, &below), one, &below, span, step, ledge) {
        return true;
    }
    // The same, further down the slope it stands on.
    let whole = near(&slices[i], 0.0);
    // The two arms of an arch reach out alone for a few layers and then meet.
    let crown = layers[i].print_z + CROWN;
    let top = (i + 1..layers.len())
        .take_while(|&k| layers[k].print_z <= crown + 1e-6)
        .last()
        .unwrap_or(i);
    let met = near(&slices[top], 0.0);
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
        let opening = |layer: &Shapes| -> Shapes {
            let mut open = geom::difference(layer, &held);
            open.retain(|s| !geom::intersect(std::slice::from_ref(s), one).is_empty());
            open
        };
        let open = opening(&whole);
        // A hole that closes little by little is a ring at every layer, and a
        // ring holds itself: what counts is how wide the whole of it is.
        let closing: Shapes = open.iter().map(|s| s[..1].to_vec()).collect();
        let out = far(reach, &held);
        ![open, closing, opening(&met)]
            .iter()
            .any(|over| carried(&out, over, &held, span, width, ledge))
    })
}

/// The points of layer `i` that start in mid air and are too small for the
/// overhang rules to notice, each as a pad wide enough to stand on. The tip
/// of a cone that hangs is a dot, and every layer over it leans on the one
/// before: by its slope alone nothing there would ask for support.
pub fn points(i: usize, layers: &[Layer], slices: &[Shapes], width: f64) -> Shapes {
    let small = small(width);
    slices[i]
        .iter()
        .filter(|s| geom::shape_area_mm2(s) < small)
        .filter(|s| !geom::overlaps(s, &slices[i - 1]) && goes_up_alone(s, i, layers, slices))
        .flat_map(|s| {
            let r = (geom::shape_area_mm2(s) / std::f64::consts::PI).sqrt();
            geom::offset_round(std::slice::from_ref(s), to_units((PAD - r).max(0.0)))
        })
        .collect()
}

/// Area (mm²) of a piece the overhang rules may leave out.
fn small(width: f64) -> f64 {
    4.0 * width * width
}

/// Whether what starts at `piece` is still on its own [`ALONE`] mm higher.
fn goes_up_alone(piece: &Shape, i: usize, layers: &[Layer], slices: &[Shapes]) -> bool {
    let mut own = vec![piece.clone()];
    for j in i + 1..layers.len() {
        let next: Shapes = slices[j]
            .iter()
            .filter(|s| geom::overlaps(s, &own))
            .cloned()
            .collect();
        // What it grows into: more points like it, or something that is held.
        let held = slices[j - 1]
            .iter()
            .filter(|s| geom::overlaps(s, &next) && !geom::overlaps(s, &own))
            .any(|s| geom::shape_area_mm2(s) >= small(0.42));
        if next.is_empty() || held {
            return false;
        }
        if layers[j].print_z - layers[i].print_z >= ALONE - 1e-6 {
            return true;
        }
        own = next;
    }
    false
}

/// What a part asks of its supports.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Need {
    /// Surface (mm²) that would fall or sag: 0 when it prints well with none.
    pub area: f64,
    /// Separate places where that happens.
    pub places: usize,
    /// How many of them start in mid air, with nothing at all under them.
    pub floating: usize,
    /// How many are worth a warning: they start in mid air or reach twice as
    /// far as what holds. The others come out rough underneath and no more.
    pub serious: usize,
}

/// What of a part, as it stands, would fall or sag without support. The part
/// is all of `solids` joined, less `cuts`. `angle` and `stretch` as in
/// [`falls`].
pub fn support_need(
    solids: &[Mesh],
    cuts: &[Mesh],
    layer_height: f64,
    angle: f64,
    stretch: f64,
) -> Need {
    let bounds: Vec<_> = solids.iter().filter_map(Mesh::bounds).collect();
    let floor = bounds.iter().map(|b| b.min.z).fold(f32::INFINITY, f32::min);
    let top = bounds
        .iter()
        .map(|b| b.max.z)
        .fold(f32::NEG_INFINITY, f32::max);
    if floor >= top {
        return Need::default();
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
    let found: Vec<Vec<Spot>> = (1..layers.len())
        .into_par_iter()
        .map(|i| {
            let hanging = hanging(i, &layers, &slices, angle);
            let mut out: Vec<Spot> = hanging
                .iter()
                .filter(|s| geom::shape_area_mm2(s) >= SPECK)
                .filter(|s| falls(s, i, &layers, &slices, angle, width, stretch))
                .filter_map(|s| {
                    let floating = in_mid_air(s, &slices[i], &slices[i - 1]);
                    let serious = floating
                        // Narrower than a line, it leans on the line beside it.
                        || geom::survives_open(s, to_units(width / 2.0))
                            && falls(s, i, &layers, &slices, angle, width, 2.0 * stretch);
                    Spot::new(s, i, floating, serious)
                })
                .collect();
            let points = points(i, &layers, &slices, width);
            out.extend(points.iter().filter_map(|s| Spot::new(s, i, true, true)));
            out
        })
        .collect();
    gather(&found, &layers)
}

/// Whether a hanging piece belongs to an island with nothing under it, and
/// not to a ledge of something that stands.
fn in_mid_air(piece: &Shape, layer: &Shapes, below: &Shapes) -> bool {
    layer
        .iter()
        .filter(|island| geom::overlaps(island, std::slice::from_ref(piece)))
        .all(|island| !geom::overlaps(island, below))
}

/// A piece of one layer that would fall.
struct Spot {
    layer: usize,
    lo: geom::Point,
    hi: geom::Point,
    area: f64,
    floating: bool,
    serious: bool,
}

impl Spot {
    fn new(s: &Shape, layer: usize, floating: bool, serious: bool) -> Option<Self> {
        let (lo, hi) = geom::shape_bounds(s)?;
        let area = geom::shape_area_mm2(s);
        Some(Self {
            layer,
            lo,
            hi,
            area,
            floating,
            serious,
        })
    }
}

/// Counts the places: pieces beside each other, in layers close to each
/// other, are one.
fn gather(found: &[Vec<Spot>], layers: &[Layer]) -> Need {
    const NEAR: f64 = 2.0;
    /// Less than this (mm²) reaching too far is a loose thread, not a place.
    const CRUMB: f64 = 2.0;
    struct Place {
        lo: geom::Point,
        hi: geom::Point,
        z: f64,
        floating: bool,
        /// mm² of it that reach too far.
        far: f64,
    }
    let near = to_units(NEAR);
    let mut need = Need::default();
    let mut open: Vec<Place> = Vec::new();
    for s in found.iter().flatten() {
        need.area += s.area;
        let z = layers[s.layer].print_z;
        let mut place = Place {
            lo: s.lo,
            hi: s.hi,
            z,
            floating: s.floating,
            far: if s.serious { s.area } else { 0.0 },
        };
        // One piece can join places that were apart until here.
        open.retain(|p| {
            let touches = p.lo.x - near <= place.hi.x
                && place.lo.x - near <= p.hi.x
                && p.lo.y - near <= place.hi.y
                && place.lo.y - near <= p.hi.y;
            if !touches || z - p.z > NEAR {
                return true;
            }
            place.lo = geom::Point::new(place.lo.x.min(p.lo.x), place.lo.y.min(p.lo.y));
            place.hi = geom::Point::new(place.hi.x.max(p.hi.x), place.hi.y.max(p.hi.y));
            place.floating |= p.floating;
            place.far += p.far;
            false
        });
        open.push(place);
    }
    need.places = open.len();
    need.floating = open.iter().filter(|p| p.floating).count();
    need.serious = open.iter().filter(|p| p.floating || p.far >= CRUMB).count();
    need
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
