//! Printing objects one after another ("by object"): each object is
//! printed whole before the next starts, so the head must clear the
//! finished ones. Shorter objects go first, and every object but the last
//! must be lower than the gantry, as in Orca's sequential printing.
//!
//! Colour blocks (`brixell_color_blocks`) are the small version of it, for
//! plates with parts of different colours: each part grows a few millimetres,
//! less than the bare nozzle sticks out of the head, before the next one
//! catches up. One change then does for a dozen layers, at any height.

use crate::config::Config;
use crate::geom::{self, Point, to_units};
use crate::order;
use crate::skirt::NO_OBJECT;
use crate::toolpath::{LayerPaths, Path, Role};

/// Object outlines on the plate (the hull of all their layers) and heights.
fn footprints(paths: &[LayerPaths], objects: usize) -> (Vec<Vec<Point>>, Vec<f64>) {
    let mut points: Vec<Vec<Point>> = vec![Vec::new(); objects];
    let mut heights = vec![0.0f64; objects];
    for lp in paths {
        for p in lp.paths.iter().filter(|p| p.object < objects) {
            points[p.object].extend(p.points.iter().copied());
            heights[p.object] = heights[p.object].max(lp.layer.print_z);
        }
    }
    (points.into_iter().map(geom::convex_hull).collect(), heights)
}

fn is_support(p: &Path) -> bool {
    matches!(p.role, Role::Support | Role::SupportInterface)
}

/// The part each support line stands by: supports and rafts are drawn for the
/// whole plate, but here they have to print with their own part.
fn support_homes(paths: &[LayerPaths], hulls: &[Vec<Point>]) -> Vec<Vec<usize>> {
    let boxes: Vec<Option<[i64; 4]>> = hulls
        .iter()
        .map(|h| {
            let (x, y) = (h.iter().map(|p| p.x), h.iter().map(|p| p.y));
            Some([x.clone().min()?, y.clone().min()?, x.max()?, y.max()?].map(i64::from))
        })
        .collect();
    let nearest = |p: Point| {
        let (x, y) = (i64::from(p.x), i64::from(p.y));
        (0..boxes.len())
            .filter_map(|o| {
                let [x0, y0, x1, y1] = boxes[o]?;
                let (dx, dy) = ((x0 - x).max(x - x1).max(0), (y0 - y).max(y - y1).max(0));
                Some((dx * dx + dy * dy, o))
            })
            .min()
            .map_or(NO_OBJECT, |(_, o)| o)
    };
    paths
        .iter()
        .map(|lp| {
            lp.paths
                .iter()
                .map(|p| match p.points.first() {
                    Some(&at) if is_support(p) => nearest(at),
                    _ => p.object,
                })
                .collect()
        })
        .collect()
}

/// Re-orders the layers object by object, or says why the objects cannot
/// be printed that way: a code and the parts, by index.
pub fn by_object(
    cfg: &Config,
    paths: Vec<LayerPaths>,
    objects: usize,
) -> Result<Vec<LayerPaths>, (&'static str, Vec<usize>)> {
    let (mut hulls, heights) = footprints(&paths, objects);
    let homes = support_homes(&paths, &hulls);
    if paths.iter().any(|lp| lp.paths.iter().any(is_support)) {
        for (o, hull) in hulls.iter_mut().enumerate() {
            let own = paths.iter().zip(&homes).flat_map(|(lp, homes)| {
                lp.paths
                    .iter()
                    .zip(homes)
                    .filter(|(p, home)| **home == o && is_support(p))
                    .flat_map(|(p, _)| p.points.iter().copied())
            });
            *hull = geom::convex_hull(own.chain(hull.iter().copied()).collect::<Vec<_>>());
        }
    }
    let mut order: Vec<usize> = (0..objects).filter(|&o| hulls[o].len() >= 3).collect();
    order.sort_by(|&a, &b| heights[a].total_cmp(&heights[b]));
    if let Some((_, rest)) = order.split_last()
        && let Some(&tall) = rest
            .iter()
            .find(|&&o| heights[o] > cfg.clearance_height + 1e-6)
    {
        return Err(("tooTallInTurns", vec![tall]));
    }
    // Each footprint grown by half the head's radius must not touch another.
    let grown: Vec<_> = hulls
        .iter()
        .map(|h| geom::offset_round(&[vec![h.clone()]], to_units(cfg.clearance_radius / 2.0)))
        .collect();
    for (i, &a) in order.iter().enumerate() {
        for &b in &order[i + 1..] {
            if !geom::intersect(&grown[a], &grown[b]).is_empty() {
                return Err(("tooCloseInTurns", vec![a, b]));
            }
        }
    }
    let mut out = Vec::new();
    for (k, &o) in order.iter().enumerate() {
        for (lp, homes) in paths.iter().zip(&homes) {
            // The skirt (shared, no object) prints with the first object.
            let mine: Vec<_> = lp
                .paths
                .iter()
                .zip(homes)
                .filter(|(_, home)| **home == o || (k == 0 && **home == NO_OBJECT))
                .map(|(p, _)| p.clone())
                .collect();
            if !mine.is_empty() {
                out.push(LayerPaths {
                    layer: lp.layer,
                    index: lp.index,
                    paths: mine,
                });
            }
        }
    }
    Ok(out)
}

/// Share of the bare nozzle's length a block may stand above the parts next
/// to it, and the gap those parts need, mm: the nozzle is a cone, and Orca
/// asks 4 mm between parts lower than the nozzle.
const BLOCK_SHARE: f64 = 0.75;
const BLOCK_GAP: f64 = 5.0;

/// Parts that print together: never crossed by anything else's travels.
struct Unit {
    objects: Vec<usize>,
    hull: Vec<Point>,
    tools: Vec<u8>,
}

/// Re-orders the layers in blocks, one part after another inside each, so a
/// colour prints many layers per change. When that saves nothing or the plate
/// does not allow it, a word says why, for the app to explain.
pub fn color_blocks(
    cfg: &Config,
    paths: &[LayerPaths],
    object_tool: &[u8],
    costs: &order::Costs,
) -> Result<Vec<LayerPaths>, &'static str> {
    let height = cfg.nozzle_height * BLOCK_SHARE;
    // Lines of no object above the first layer (a tall skirt) belong to the
    // whole plate at once.
    if paths
        .iter()
        .skip(1)
        .any(|lp| lp.paths.iter().any(|p| p.object == NO_OBJECT))
    {
        return Err("supports");
    }
    let mut units = units(paths, object_tool);
    let alone = units.len() == 1;
    let joined = units.iter().any(|u| u.objects.len() > 1);
    // Parts of several colours share their changes, so they go layer by
    // layer together. Their travels cross the plate: they print first, while
    // every other part is still below them.
    let (mixed, mut single): (Vec<Unit>, Vec<Unit>) =
        units.drain(..).partition(|u| u.tools.len() > 1);
    let mixed: Vec<usize> = mixed.into_iter().flat_map(|u| u.objects).collect();
    single.sort_by_key(|u| u.objects[0]);
    if single.len() + usize::from(!mixed.is_empty()) < 2 {
        return Err(match (joined, alone) {
            (true, _) => "near",
            (false, true) => "single",
            (false, false) => "painted",
        });
    }

    let mut blocks: Vec<std::ops::Range<usize>> = Vec::new();
    let mut from = 0;
    while from < paths.len() {
        let bottom = paths[from].layer.print_z - paths[from].layer.height;
        let mut to = from + 1;
        while to < paths.len() && paths[to].layer.print_z <= bottom + height + 1e-6 {
            to += 1;
        }
        blocks.push(from..to);
        from = to;
    }
    let printed =
        |objects: &[usize], lp: &LayerPaths| lp.paths.iter().any(|p| objects.contains(&p.object));
    // Which colours each block needs: its mixed parts first, then the others.
    let sorted = |mut t: Vec<u8>| {
        t.sort_unstable();
        t.dedup();
        t
    };
    let mut sets = Vec::with_capacity(blocks.len() * 2);
    for b in &blocks {
        let layers = &paths[b.clone()];
        let ends = layers
            .iter()
            .flat_map(|lp| &lp.paths)
            .filter(|p| mixed.contains(&p.object))
            .filter_map(|p| p.tool.or_else(|| object_tool.get(p.object).copied()));
        sets.push(sorted(ends.collect()));
        let used = single
            .iter()
            .filter(|u| layers.iter().any(|lp| printed(&u.objects, lp)));
        sets.push(sorted(used.map(|u| u.tools[0]).collect()));
    }
    let orders = order::cheapest(&sets, costs);

    let mut out: Vec<LayerPaths> = Vec::with_capacity(paths.len() * 2);
    let mut push = |lp: &LayerPaths, objects: &[usize], shared: bool| {
        let mine: Vec<_> = lp
            .paths
            .iter()
            .filter(|p| objects.contains(&p.object) || (shared && p.object == NO_OBJECT))
            .cloned()
            .collect();
        if !mine.is_empty() {
            out.push(LayerPaths {
                layer: lp.layer,
                index: lp.index,
                paths: mine,
            });
        }
    };
    for (k, b) in blocks.iter().enumerate() {
        // The skirt and the brims print with whatever goes first.
        let mut shared = k == 0;
        let layers = &paths[b.clone()];
        if !mixed.is_empty() {
            for lp in layers {
                push(lp, &mixed, std::mem::take(&mut shared));
            }
        }
        for &tool in &orders[2 * k + 1] {
            for u in single.iter().filter(|u| u.tools[0] == tool) {
                for lp in layers {
                    push(lp, &u.objects, std::mem::take(&mut shared));
                }
            }
        }
    }
    Ok(out)
}

/// The plate's parts, those too close to pass between joined.
fn units(paths: &[LayerPaths], object_tool: &[u8]) -> Vec<Unit> {
    let (hulls, _) = footprints(paths, object_tool.len());
    let mut units: Vec<Unit> = hulls
        .into_iter()
        .enumerate()
        .filter(|(_, h)| h.len() >= 3)
        .map(|(o, hull)| {
            let mut tools: Vec<u8> = paths
                .iter()
                .flat_map(|lp| &lp.paths)
                .filter(|p| p.object == o)
                .map(|p| p.tool.unwrap_or(object_tool[o]))
                .collect();
            tools.sort_unstable();
            tools.dedup();
            Unit {
                objects: vec![o],
                hull,
                tools,
            }
        })
        .collect();
    let near = |a: &Unit, b: &Unit| {
        let grow = |u: &Unit| geom::offset(&[vec![u.hull.clone()]], to_units(BLOCK_GAP / 2.0));
        !geom::intersect(&grow(a), &grow(b)).is_empty()
    };
    let mut a = 0;
    while a < units.len() {
        let Some(b) = (a + 1..units.len()).find(|&b| near(&units[a], &units[b])) else {
            a += 1;
            continue;
        };
        let other = units.remove(b);
        let one = &mut units[a];
        one.objects.extend(other.objects);
        one.hull.extend(other.hull);
        one.hull = geom::convex_hull(std::mem::take(&mut one.hull));
        one.tools.extend(other.tools);
        one.tools.sort_unstable();
        one.tools.dedup();
        // The joined hull may now reach parts already passed.
        a = 0;
    }
    units
}
