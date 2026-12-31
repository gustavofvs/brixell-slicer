//! Tree supports: thin branches from each overhang down to the plate.
//!
//! Tips are spread over every contact area. Going down a layer at a time,
//! each branch leans toward its neighbours (never more than the branch
//! angle allows), steps aside from the model, thickens a little, and joins
//! a neighbour it meets. A branch that cannot get around the model rests on
//! it, unless only the build plate may carry supports. Each layer's support
//! is the union of the branch circles, with dense interface right under the
//! overhang, so it prints with the same paths as normal supports.

use crate::config::{Config, Support, Tree};
use crate::geom::{self, Contour, Point, Shapes, to_units};
use crate::slicer::Layer;
use crate::support::SupportLayer;
use rayon::prelude::*;
use std::collections::HashMap;

/// Sides of the polygon drawn for a branch.
const CIRCLE_SIDES: usize = 16;
/// Layers below a tip where the branch stays slender for easier removal.
const NECK_LAYERS: u16 = 2;
/// Radius (mm) of a branch that holds a spot alone: with no other to join, a
/// thin one would shake under the nozzle.
const LONE: f64 = 1.0;
/// Highest spot (mm over the plate) whose branches go around the part to
/// reach the plate. From farther up the trunk costs more plastic and time
/// than the marks it saves.
const FROM: f64 = 40.0;

#[derive(Debug, Clone, Copy)]
struct Node {
    x: f64,
    y: f64,
    r: f64,
    /// Layers descended below the contact tip (keeps removal necks slender).
    age: u16,
    /// Holds a spot of the part by itself.
    lone: bool,
    /// Goes around the part when that takes it to the plate.
    seeks: bool,
}

pub fn generate(
    cfg: &Config,
    sup: &Support,
    tree: &Tree,
    layers: &[Layer],
    slices: &[Shapes],
    contact: &[Shapes],
) -> Vec<SupportLayer> {
    let n = layers.len();
    let clear: Vec<Obstacle> = crate::support::clearance(sup, slices)
        .into_par_iter()
        .map(Obstacle::new)
        .collect();
    let max_r = tree.max_radius.max(tree.tip_diameter / 2.0);
    let tips: Vec<Vec<Node>> = contact.par_iter().map(|c| tips(c, tree)).collect();
    let lean = tree.branch_angle.to_radians().tan();
    // Gathering with neighbours may lean less than dodging the part.
    let gather = tree
        .slow_angle
        .map_or(lean, |a| a.min(tree.branch_angle).to_radians().tan());
    let thicken = tree.diameter_angle.to_radians().tan();
    let bottom_gap = crate::support::layers_in(sup.bottom_z_distance, cfg.layer_height);

    let avoid = if sup.auto {
        no_way_down(&clear, contact, layers, lean)
    } else {
        Vec::new()
    };

    // Branches, top down.
    let mut circles: Vec<Vec<Node>> = vec![Vec::new(); n];
    let mut nodes: Vec<Node> = Vec::new();
    for j in (0..n).rev() {
        let step = lean * layers[j].height;
        let slow = gather * layers[j].height;
        let mut next: Vec<Node> = Vec::with_capacity(nodes.len() + tips[j].len());
        // Existing branches move down one layer.
        let pull = attraction(&nodes, tree.branch_distance);
        for (node, (dx, dy)) in nodes.iter().zip(pull) {
            let age = node.age.saturating_add(1);
            // Keep the first NECK_LAYERS slender right under the overhang so tips snap off cleanly.
            let trunk = if node.lone {
                tree.branch_radius.max(LONE)
            } else {
                tree.branch_radius
            };
            let next_r = if age < NECK_LAYERS {
                node.r
            } else {
                (node.r.max(trunk) + thicken * layers[j].height).min(max_r)
            };
            let mut nd = Node {
                x: node.x + dx.clamp(-slow, slow),
                y: node.y + dy.clamp(-slow, slow),
                r: next_r,
                age,
                lone: node.lone,
                seeks: node.seeks,
            };
            // While there is a way to the plate, stay on it, even if that
            // means leaving the neighbours.
            if let Some(ob) = avoid.get(j).filter(|_| node.seeks)
                && !ob.push_out(&mut nd, step)
            {
                (nd.x, nd.y) = (node.x, node.y);
                ob.lead_out(&mut nd, step);
            }
            // Step aside from the model (and its top just below).
            let mut blocked = false;
            for k in 0..=bottom_gap {
                let Some(ob) = j.checked_sub(k).map(|i| &clear[i]) else {
                    break;
                };
                if !ob.push_out(&mut nd, step) {
                    blocked = true;
                    break;
                }
            }
            if !blocked {
                next.push(nd);
            }
            // A blocked branch ends here: it rests on the model below.
        }
        // Nudge tips that sit slightly too close to a vertical wall instead of dropping them.
        for &(mut t) in &tips[j] {
            t.seeks = layers[j].print_z <= FROM;
            let max_nudge = sup.xy_distance + t.r;
            if clear[j].clearance(t.x, t.y) >= t.r || clear[j].push_out(&mut t, max_nudge) {
                next.push(t);
            }
        }
        nodes = merge(next, max_r);
        circles[j] = nodes.clone();
    }

    if sup.plate_only {
        // Keep only branches that reach the plate: walk up from layer 0 and
        // drop circles with nothing under them.
        for j in 1..n {
            let (lower, upper) = circles.split_at_mut(j);
            let below = &lower[j - 1];
            upper[0].retain(|c| {
                below.iter().any(|b| {
                    let d = (c.x - b.x).hypot(c.y - b.y);
                    d <= b.r.max(c.r)
                })
            });
        }
    }

    (0..n)
        .into_par_iter()
        .map(|j| {
            let mut interface: Shapes = Vec::new();
            for m in 0..sup.top_interface_layers {
                if let Some(c) = contact.get(j + m) {
                    interface.extend(c.iter().cloned());
                }
            }
            let interface = if interface.is_empty() {
                interface
            } else {
                geom::difference(&geom::union_all(&interface), &clear[j].shapes)
            };
            let branches: Shapes = circles[j]
                .iter()
                .map(|c| {
                    let flared = if j == 0 {
                        Node {
                            r: c.r + tree.brim,
                            ..*c
                        }
                    } else {
                        *c
                    };
                    vec![circle(&flared)]
                })
                .collect();
            let base = if branches.is_empty() {
                Vec::new()
            } else {
                let all = geom::union_all(&branches);
                let all = geom::difference(&all, &clear[j].shapes);
                geom::difference(&all, &interface)
            };
            let min = to_units(sup.width * 0.5);
            SupportLayer {
                base: geom::open(&base, min),
                interface: geom::open(&interface, min),
                ..Default::default()
            }
        })
        .collect()
}

/// Where, on each layer up to the highest contact, a branch that leans no
/// more than `lean` can no longer get past the part to the plate.
fn no_way_down(
    clear: &[Obstacle],
    contact: &[Shapes],
    layers: &[Layer],
    lean: f64,
) -> Vec<Obstacle> {
    /// Detail (µm) the way around a part does not need.
    const COARSE: i32 = 50;
    /// Share of the lean that is counted on: branches also get thicker and
    /// join others on the way, and need the rest for that.
    const SPARE: f64 = 0.8;
    let from_here = |(c, l): (&Shapes, &Layer)| !c.is_empty() && l.print_z <= FROM;
    let Some(top) = contact.iter().zip(layers).rposition(from_here) else {
        return Vec::new();
    };
    let mut closed: Shapes = Vec::new();
    let mut out = Vec::with_capacity(top + 1);
    for (ob, layer) in clear.iter().zip(layers).take(top + 1) {
        // One layer up, a step more of the ground opens on every side.
        let over = geom::offset(&closed, -to_units(lean * SPARE * layer.height));
        let here = geom::clean(ob.shapes.clone(), COARSE);
        closed = if over.is_empty() {
            here
        } else {
            geom::clean(geom::union(&over, &here), COARSE)
        };
        out.push(Obstacle::new(closed.clone()));
    }
    out
}

/// Tip positions over a contact area: a grid half the branch distance
/// apart, and at least one per piece.
fn tips(contact: &Shapes, tree: &Tree) -> Vec<Node> {
    let r = tree.tip_diameter / 2.0;
    let mut out = Vec::new();
    if contact.is_empty() {
        return out;
    }
    let pitch = (tree.branch_distance / 2.0 * tree.tip_pitch).max(tree.tip_diameter * 2.0);
    for shape in contact {
        let one = std::slice::from_ref(shape);
        let inner = geom::offset(one, -to_units(r));
        let area = if inner.is_empty() {
            one.to_vec()
        } else {
            inner
        };
        let before = out.len();
        if let Some((lo, hi)) = geom::bounds(&area) {
            let p = to_units(pitch);
            let (x0, y0) = (lo.x.div_euclid(p) * p, lo.y.div_euclid(p) * p);
            let mut y = y0;
            while y <= hi.y {
                let mut x = x0;
                while x <= hi.x {
                    if inside(&area, Point::new(x, y)) {
                        out.push(Node {
                            x: geom::to_mm(x),
                            y: geom::to_mm(y),
                            r,
                            age: 0,
                            lone: false,
                            seeks: false,
                        });
                    }
                    x += p;
                }
                y += p;
            }
        }
        if out.len() == before
            && let Some(c) = area.first().and_then(|s| s.first())
        {
            // A small piece: its middle (vertex average) or first corner.
            let (sx, sy) = c.iter().fold((0.0, 0.0), |(sx, sy), p| {
                (sx + geom::to_mm(p.x), sy + geom::to_mm(p.y))
            });
            let k = c.len().max(1) as f64;
            let mid = Point::new(to_units(sx / k), to_units(sy / k));
            let at = if inside(&area, mid) { mid } else { c[0] };
            out.push(Node {
                x: geom::to_mm(at.x),
                y: geom::to_mm(at.y),
                r,
                age: 0,
                lone: false,
                seeks: false,
            });
        }
        if let [only] = &mut out[before..] {
            only.lone = true;
        }
    }
    out
}

/// How each branch would like to move: toward its nearest neighbour within
/// `reach`, so branches gather and merge.
fn attraction(nodes: &[Node], reach: f64) -> Vec<(f64, f64)> {
    let cell = reach.max(1.0);
    let key = |n: &Node| ((n.x / cell).floor() as i64, (n.y / cell).floor() as i64);
    let mut grid: HashMap<(i64, i64), Vec<usize>> = HashMap::new();
    for (i, n) in nodes.iter().enumerate() {
        grid.entry(key(n)).or_default().push(i);
    }
    nodes
        .iter()
        .enumerate()
        .map(|(i, n)| {
            let (cx, cy) = key(n);
            let mut best: Option<(f64, f64, f64)> = None;
            for gx in cx - 1..=cx + 1 {
                for gy in cy - 1..=cy + 1 {
                    for &k in grid.get(&(gx, gy)).map_or(&[][..], Vec::as_slice) {
                        if k == i {
                            continue;
                        }
                        let o = &nodes[k];
                        let d = (o.x - n.x).hypot(o.y - n.y);
                        if d <= reach && best.is_none_or(|b| d < b.2) {
                            best = Some((o.x - n.x, o.y - n.y, d));
                        }
                    }
                }
            }
            // Meet halfway: each of the pair moves half the gap.
            best.map_or((0.0, 0.0), |(dx, dy, _)| (dx / 2.0, dy / 2.0))
        })
        .collect()
}

/// Joins branches that touch into one, at their weighted middle.
fn merge(mut nodes: Vec<Node>, max_r: f64) -> Vec<Node> {
    if nodes.len() < 2 {
        return nodes;
    }
    nodes.sort_unstable_by(|a, b| a.x.total_cmp(&b.x));
    let mut out: Vec<Node> = Vec::with_capacity(nodes.len());
    let mut used = vec![false; nodes.len()];
    for i in 0..nodes.len() {
        if used[i] {
            continue;
        }
        let mut a = nodes[i];
        for k in i + 1..nodes.len() {
            let b = nodes[k];
            if b.x - a.x > max_r * 2.0 {
                break;
            }
            if used[k] {
                continue;
            }
            let d = (a.x - b.x).hypot(a.y - b.y);
            if d <= (a.r + b.r) * 0.5 {
                let (wa, wb) = (a.r * a.r, b.r * b.r);
                let w = wa + wb;
                a = Node {
                    x: (a.x * wa + b.x * wb) / w,
                    y: (a.y * wa + b.y * wb) / w,
                    // Area of both, as one round branch.
                    r: w.sqrt().min(max_r).max(a.r.max(b.r)),
                    age: a.age.max(b.age),
                    lone: a.lone || b.lone,
                    seeks: a.seeks || b.seeks,
                };
                used[k] = true;
            }
        }
        out.push(a);
    }
    out
}

fn circle(n: &Node) -> Contour {
    (0..CIRCLE_SIDES)
        .map(|i| {
            let t = std::f64::consts::TAU * i as f64 / CIRCLE_SIDES as f64;
            Point::new(to_units(n.x + n.r * t.cos()), to_units(n.y + n.r * t.sin()))
        })
        .collect()
}

/// Model area to keep away from on one layer.
struct Obstacle {
    shapes: Shapes,
    /// Every contour with its bounding box (µm).
    contours: Vec<(Point, Point, Contour)>,
}

impl Obstacle {
    fn new(shapes: Shapes) -> Self {
        let contours = shapes
            .iter()
            .flatten()
            .filter(|c| c.len() >= 3)
            .filter_map(|c| {
                let (lo, hi) = geom::bounds(&[vec![c.clone()]])?;
                Some((lo, hi, c.clone()))
            })
            .collect();
        Self { shapes, contours }
    }

    /// Bounding-box accelerated even-odd point-in-obstacle test.
    fn contains(&self, p: Point) -> bool {
        let mut odd = false;
        for (lo, hi, c) in &self.contours {
            if p.x < lo.x || p.x > hi.x || p.y < lo.y || p.y > hi.y {
                continue;
            }
            let n = c.len();
            for i in 0..n {
                let (a, b) = (c[i], c[(i + 1) % n]);
                if (a.y > p.y) != (b.y > p.y) {
                    let t = f64::from(p.y - a.y) / f64::from(b.y - a.y);
                    let x = f64::from(a.x) + t * f64::from(b.x - a.x);
                    if f64::from(p.x) < x {
                        odd = !odd;
                    }
                }
            }
        }
        odd
    }

    /// Distance (mm) from a point to the area: negative inside.
    fn clearance(&self, x: f64, y: f64) -> f64 {
        if self.contours.is_empty() {
            return f64::MAX;
        }
        let p = Point::new(to_units(x), to_units(y));
        let (d, _) = self.nearest(p, f64::MAX);
        if self.contains(p) { -d } else { d }
    }

    /// Nearest point on the outline within `limit` mm (distance, point).
    fn nearest(&self, p: Point, limit: f64) -> (f64, Option<(f64, f64)>) {
        let (px, py) = (f64::from(p.x), f64::from(p.y));
        let lim = if limit.is_finite() {
            limit * geom::SCALE
        } else {
            f64::MAX
        };
        let mut best = (f64::MAX, None);
        for (lo, hi, c) in &self.contours {
            // Skip contours whose box is farther than the best so far.
            let gap_x = (f64::from(lo.x) - px).max(px - f64::from(hi.x)).max(0.0);
            let gap_y = (f64::from(lo.y) - py).max(py - f64::from(hi.y)).max(0.0);
            let box_d = gap_x.hypot(gap_y);
            if box_d > best.0.min(lim) {
                continue;
            }
            let n = c.len();
            for i in 0..n {
                let (a, b) = (c[i], c[(i + 1) % n]);
                let (ax, ay, bx, by) = (
                    f64::from(a.x),
                    f64::from(a.y),
                    f64::from(b.x),
                    f64::from(b.y),
                );
                let (ex, ey) = (bx - ax, by - ay);
                let len2 = ex * ex + ey * ey;
                let t = if len2 > 0.0 {
                    (((px - ax) * ex + (py - ay) * ey) / len2).clamp(0.0, 1.0)
                } else {
                    0.0
                };
                let (qx, qy) = (ax + ex * t, ay + ey * t);
                let d = (px - qx).hypot(py - qy);
                if d < best.0 {
                    best = (d, Some((qx, qy)));
                }
            }
        }
        (
            best.0 / geom::SCALE,
            best.1.map(|(x, y)| (x / geom::SCALE, y / geom::SCALE)),
        )
    }

    /// Moves `n` as far as `step` allows out of the area, when it is not
    /// farther in than its own radius: a branch that got thicker, or joined
    /// another, may need a few layers to clear it again.
    fn lead_out(&self, n: &mut Node, step: f64) {
        let p = Point::new(to_units(n.x), to_units(n.y));
        let (d, q) = self.nearest(p, n.r + step + 1.0);
        let Some((qx, qy)) = q else {
            return;
        };
        let is_in = self.contains(p);
        if d < 1e-9 || (is_in && d > n.r) {
            return;
        }
        let go = if is_in { -step } else { step } / d;
        n.x += (n.x - qx) * go;
        n.y += (n.y - qy) * go;
    }

    /// Moves `n` (by at most `step` mm) until it clears the area by its
    /// radius. False when it cannot.
    fn push_out(&self, n: &mut Node, step: f64) -> bool {
        if self.contours.is_empty() {
            return true;
        }
        let p = Point::new(to_units(n.x), to_units(n.y));
        let (d, q) = self.nearest(p, n.r + step + 1.0);
        let Some((qx, qy)) = q else {
            return true;
        };
        let is_in = self.contains(p);
        let clearance = if is_in { -d } else { d };
        if clearance >= n.r {
            return true;
        }
        let need = n.r - clearance;
        if need > step + 1e-9 {
            return false;
        }
        // Away from the nearest outline point (through it when inside).
        let (mut ux, mut uy) = (n.x - qx, n.y - qy);
        if is_in {
            (ux, uy) = (-ux, -uy);
        }
        let len = ux.hypot(uy);
        if len < 1e-9 {
            return false;
        }
        n.x += ux / len * need;
        n.y += uy / len * need;
        true
    }
}

/// Even-odd point in shapes.
fn inside(shapes: &Shapes, p: Point) -> bool {
    let mut odd = false;
    for c in shapes.iter().flatten() {
        let n = c.len();
        for i in 0..n {
            let (a, b) = (c[i], c[(i + 1) % n]);
            if (a.y > p.y) != (b.y > p.y) {
                let t = f64::from(p.y - a.y) / f64::from(b.y - a.y);
                let x = f64::from(a.x) + t * f64::from(b.x - a.x);
                if f64::from(p.x) < x {
                    odd = !odd;
                }
            }
        }
    }
    odd
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Support;
    use crate::geom::rect;
    use crate::slicer::plan_layers;
    use crate::testing::config;

    fn tree_cfg() -> Config {
        let mut cfg = config();
        cfg.support = Some(Support {
            tree: Some(Tree::default()),
            ..Default::default()
        });
        cfg
    }

    #[test]
    fn branches_hold_a_floating_plate_and_get_around_a_leg() {
        let cfg = tree_cfg();
        let layers = plan_layers(&cfg, 12.0);
        // A 20 mm plate 10 mm up, on a leg in its middle.
        let slices: Vec<Shapes> = layers
            .iter()
            .map(|l| {
                if l.slice_z < 10.0 {
                    vec![rect(8.0, 8.0, 12.0, 12.0)]
                } else {
                    vec![rect(0.0, 0.0, 20.0, 20.0)]
                }
            })
            .collect();
        let s = crate::support::generate(&cfg, &layers, &slices);
        let top = layers
            .iter()
            .position(|l| l.slice_z >= 10.0)
            .expect("plate");
        assert!(geom::area_mm2(&s[top - 2].interface) > 300.0);
        // Branches reach the plate, thinner than a full column.
        let at_plate = geom::area_mm2(&s[0].base);
        assert!(at_plate > 5.0, "{at_plate}");
        assert!(at_plate < 250.0, "{at_plate}");
        // And never touch the leg.
        for j in 0..top {
            let leg = geom::offset(&slices[j], to_units(0.3));
            assert!(geom::intersect(&s[j].base, &leg).is_empty(), "layer {j}");
        }
    }

    #[test]
    fn neighbours_merge() {
        let a = Node {
            x: 0.0,
            y: 0.0,
            r: 1.0,
            age: 0,
            lone: false,
            seeks: false,
        };
        let b = Node {
            x: 0.5,
            y: 0.0,
            r: 1.0,
            age: 0,
            lone: false,
            seeks: false,
        };
        let c = Node {
            x: 10.0,
            y: 0.0,
            r: 1.0,
            age: 0,
            lone: false,
            seeks: false,
        };
        let m = merge(vec![a, b, c], 3.0);
        assert_eq!(m.len(), 2);
    }

    #[test]
    fn tip_near_wall_nudges_clear_and_neck_stays_slender() {
        let cfg = tree_cfg();
        let layers = plan_layers(&cfg, 6.0);
        // Vertical wall at x=0..10; overhang extends immediately beside it from x=10..14.
        let slices: Vec<Shapes> = layers
            .iter()
            .map(|l| {
                if l.slice_z < 5.0 {
                    vec![rect(0.0, 0.0, 10.0, 10.0)]
                } else {
                    vec![rect(0.0, 0.0, 14.0, 10.0)]
                }
            })
            .collect();
        let s = crate::support::generate(&cfg, &layers, &slices);
        let top = layers
            .iter()
            .position(|l| l.slice_z >= 5.0)
            .expect("overhang");
        // Neck layer right below interface stays thin; base layer 0 flares for bed adhesion.
        let neck_area = geom::area_mm2(&s[top - 3].base);
        let bed_area = geom::area_mm2(&s[0].base);
        assert!(
            bed_area > neck_area,
            "bed {bed_area} should flare > neck {neck_area}"
        );
        // Branch never enters the wall clearance zone.
        for (j, layer) in s.iter().enumerate().take(top) {
            let wall = geom::offset(&slices[j], to_units(0.3));
            assert!(geom::intersect(&layer.base, &wall).is_empty(), "layer {j}");
        }
    }

    #[test]
    fn trunk_brim_widens_the_first_layer() {
        let mut cfg = tree_cfg();
        let layers = plan_layers(&cfg, 12.0);
        let slices: Vec<Shapes> = layers
            .iter()
            .map(|l| {
                if l.slice_z >= 10.0 {
                    vec![rect(0.0, 0.0, 20.0, 20.0)]
                } else {
                    Vec::new()
                }
            })
            .collect();
        let first = |cfg: &Config| {
            let s = crate::support::generate(cfg, &layers, &slices);
            geom::area_mm2(&s[0].base)
        };
        let auto = first(&cfg);
        if let Some(Tree { brim, .. }) = cfg.support.as_mut().and_then(|s| s.tree.as_mut()) {
            *brim = 3.0;
        }
        assert!(first(&cfg) > auto + 5.0);
    }
}
