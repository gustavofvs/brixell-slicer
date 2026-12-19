//! Printing objects one after another ("by object"): each object is
//! printed whole before the next starts, so the head must clear the
//! finished ones. Shorter objects go first, and every object but the last
//! must be lower than the gantry, as in Orca's sequential printing.

use crate::config::Config;
use crate::geom::{self, Point, to_units};
use crate::skirt::NO_OBJECT;
use crate::toolpath::LayerPaths;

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

/// Re-orders the layers object by object, or says why the objects cannot
/// be printed that way.
pub fn by_object(
    cfg: &Config,
    paths: Vec<LayerPaths>,
    objects: usize,
) -> Result<Vec<LayerPaths>, String> {
    let (hulls, heights) = footprints(&paths, objects);
    let mut order: Vec<usize> = (0..objects).filter(|&o| hulls[o].len() >= 3).collect();
    order.sort_by(|&a, &b| heights[a].total_cmp(&heights[b]));
    if let Some((_, rest)) = order.split_last() {
        if let Some(&tall) = rest
            .iter()
            .find(|&&o| heights[o] > cfg.clearance_height + 1e-6)
        {
            return Err(format!(
                "object {} is {:.1} mm tall, above the {:.0} mm the print head clears when printing one object at a time",
                tall + 1,
                heights[tall],
                cfg.clearance_height
            ));
        }
    }
    // Each footprint grown by half the head's radius must not touch another.
    let grown: Vec<_> = hulls
        .iter()
        .map(|h| geom::offset(&[vec![h.clone()]], to_units(cfg.clearance_radius / 2.0)))
        .collect();
    for (i, &a) in order.iter().enumerate() {
        for &b in &order[i + 1..] {
            if !geom::intersect(&grown[a], &grown[b]).is_empty() {
                return Err(format!(
                    "objects {} and {} are closer than the print head's {:.0} mm clearance",
                    a + 1,
                    b + 1,
                    cfg.clearance_radius
                ));
            }
        }
    }
    let mut out = Vec::new();
    for (k, &o) in order.iter().enumerate() {
        for lp in &paths {
            // The skirt (shared, no object) prints with the first object.
            let mine: Vec<_> = lp
                .paths
                .iter()
                .filter(|p| p.object == o || (k == 0 && p.object == NO_OBJECT))
                .cloned()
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
