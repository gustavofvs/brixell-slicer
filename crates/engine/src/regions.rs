//! Turns each layer's shapes into walls and the areas to fill.
//!
//! Walls follow the outline inward, one line width at a time. What is left
//! inside is split into solid skin (near the top and bottom of the model) and
//! sparse infill (the inside), by looking at the layers above and below.

use crate::config::{Config, GapFill};
use crate::gapfill;
use crate::geom::{self, Point, Shape, Shapes, to_units};
use crate::progress;
use crate::slicer::Layer;
use rayon::prelude::*;

/// One connected part of a layer.
#[derive(Debug, Clone, Default)]
pub struct Island {
    /// `walls[0]` is the outer wall, then each inner wall going in.
    pub walls: Vec<Shapes>,
    /// Inside the innermost wall, overlapping it a little so infill sticks.
    pub fill_area: Shapes,
    /// Which object of the plate it belongs to.
    pub object: usize,
    /// Thin strips no wall or infill reaches.
    pub gaps: Shapes,
    /// Parts thinner than the outer wall, printed as one line of their own
    /// width (variable-width walls only).
    pub thin: Shapes,
    /// Narrow interior cores between walls, printed as continuous variable-width
    /// inner walls when `wall_generator = "arachne"`.
    pub var_inner: Shapes,
    pub top: Shapes,
    pub bottom: Shapes,
    /// Skin over air (bottom surfaces above the first layer).
    pub bridge: Shapes,
    /// Solid skin over the sparse infill below: printed like a bridge
    /// because the grid under it holds it only every few millimetres.
    pub internal_bridge: Shapes,
    /// Second bridge layer over the bridge below (`enable_extra_bridge_layer`),
    /// printed across it with bridge settings.
    pub extra_bridge: Shapes,
    pub extra_internal_bridge: Shapes,
    /// Line angles of the two, degrees.
    pub extra_angles: (f64, f64),
    /// Overhang skin held on one side only (`extra_perimeters_on_overhangs`),
    /// and the part of the layer below that holds it.
    pub overhang_fill: Shapes,
    pub overhang_anchor: Shapes,
    /// Without supports: all that hangs around `overhang_fill`, walls too,
    /// which is where the waves may run.
    pub overhang_room: Shapes,
    pub solid: Shapes,
    pub sparse: Shapes,
    /// Part of `sparse` printed for the layers below too
    /// (`infill_combination`), `sparse_depth` mm thick in all.
    pub sparse_thick: Shapes,
    pub sparse_depth: f64,
    /// Settings it prints with (see `Path::region`).
    pub region: u16,
    /// Painted colour (slot from 0); `None` prints with the object's.
    pub tool: Option<u8>,
    /// Painted seam spots on this layer: drawn to, and kept off.
    pub seam_enforce: Vec<Point>,
    pub seam_block: Vec<Point>,
    /// Where the surface painted to print rough runs on this layer.
    pub fuzzy: Vec<(Point, Point)>,
}

#[derive(Debug, Clone, Default)]
pub struct LayerRegions {
    pub islands: Vec<Island>,
}

/// Line widths used on one layer (the first layer uses wider lines).
#[derive(Debug, Clone, Copy)]
pub struct Widths {
    pub outer: f64,
    pub inner: f64,
    pub sparse: f64,
    pub solid: f64,
    pub top: f64,
}

impl Widths {
    pub fn for_layer(cfg: &Config, index: usize) -> Self {
        if index == 0 {
            let w = cfg.first_layer_width;
            Self {
                outer: w,
                inner: w,
                sparse: w,
                solid: w,
                top: w,
            }
        } else {
            Self {
                outer: cfg.outer_wall_width,
                inner: cfg.inner_wall_width,
                sparse: cfg.sparse_width,
                solid: cfg.solid_width,
                top: cfg.top_width,
            }
        }
    }
}

/// Builds the walls of one island.
fn walls(cfg: &Config, shape: &Shape, layer: &Layer, w: Widths, loops: usize) -> Island {
    // Parts where two lines side by side would be thinner than allowed get
    // one line as wide as they are; the normal walls go around the rest.
    let thin = match cfg.thin_walls {
        Some(t) => thin_parts(shape, w.outer.max(2.0 * t.min_bead), t.min_feature),
        // Classic walls: what cannot hold two lines prints as one.
        None if cfg.detect_thin_wall => thin_parts(shape, 2.0 * w.outer, w.outer * 0.25),
        None => Vec::new(),
    };
    let rest = if thin.is_empty() {
        vec![shape.clone()]
    } else {
        geom::difference(std::slice::from_ref(shape), &thin)
    };
    let h = layer.height;
    let so = Config::spacing(w.outer, h);
    let si = Config::spacing(w.inner, h);
    let mut walls: Vec<Shapes> = Vec::new();
    let tol = to_units(cfg.resolution);
    let mut current = geom::clean(geom::offset(&rest, -to_units(w.outer / 2.0)), tol);
    let mut last_spacing = so;
    // Two sides of one inner wall may overlap by 40% like in Orca; closer
    // than that they would pile up, so one gap line fills the place instead.
    let squeeze = to_units(si * 0.6 / 2.0);
    for k in 0..loops {
        if current.is_empty() {
            break;
        }
        walls.push(current.clone());
        last_spacing = if k == 0 { so } else { si };
        if k + 1 < loops {
            let step = match k {
                // Side by side with no overlap: nothing pushes the outer wall out.
                0 if cfg.precise_outer_wall => (w.outer + w.inner) / 2.0,
                0 => (so + si) / 2.0,
                _ => si,
            };
            let core = geom::offset(&current, -(to_units(step) + squeeze));
            current = geom::clean(geom::offset(&core, squeeze), tol);
        }
    }
    // Inside the innermost wall. Parts too narrow for infill lines are left
    // to gap fill; the rest grows a little into the wall so infill sticks.
    let inside = match walls.last() {
        Some(inner) => geom::tidy(geom::offset(inner, -to_units(last_spacing / 2.0))),
        None => Vec::new(),
    };
    let wide = geom::open(&inside, to_units(si * 0.9));
    let fill_area = geom::tidy(geom::offset(
        &wide,
        to_units(cfg.solid_overlap.min(last_spacing / 2.0)),
    ));
    // Gaps between walls are always filled, as in Orca; `gap_fill_target`
    // only decides about gaps inside the infill ("nowhere" turns all off).
    // In Arachne mode, narrow wall cores become variable-width inner walls
    // instead of fragmented gap fill.
    let (gaps, var_inner) = if walls.is_empty() {
        (Vec::new(), Vec::new())
    } else if cfg.thin_walls.is_some() {
        let spacings: Vec<f64> = (0..walls.len())
            .map(|k| if k == 0 { so } else { si })
            .collect();
        let found = gapfill::find(&walls, &spacings, &inside, &fill_area, w.inner);
        (Vec::new(), found)
    } else if cfg.gap_fill == GapFill::Nowhere {
        (Vec::new(), Vec::new())
    } else {
        let spacings: Vec<f64> = (0..walls.len())
            .map(|k| if k == 0 { so } else { si })
            .collect();
        (
            gapfill::find(&walls, &spacings, &inside, &fill_area, w.inner),
            Vec::new(),
        )
    };
    Island {
        walls,
        fill_area,
        gaps,
        thin,
        var_inner,
        ..Island::default()
    }
}

/// The parts of `shape` too thin for a wall of `width` but at least
/// `min_feature` wide.
fn thin_parts(shape: &Shape, width: f64, min_feature: f64) -> Shapes {
    let shape = std::slice::from_ref(shape);
    let half = to_units(width / 2.0);
    let wide = geom::offset(&geom::offset(shape, -half), half);
    let thin = geom::difference(shape, &wide);
    // Drop the slivers every rounded corner leaves and what is too thin.
    let keep = geom::offset(&thin, -to_units(min_feature / 2.0));
    if keep.is_empty() {
        return Vec::new();
    }
    let grown = geom::offset(&keep, to_units(min_feature / 2.0));
    geom::intersect(&thin, &grown)
}

/// The outline of layer `index` after the size corrections: outlines and
/// holes grown by the XY compensations, and the first layers pulled in
/// against elephant foot, less on each layer until it fades out.
fn compensate(cfg: &Config, shapes: &Shapes, index: usize) -> Shapes {
    let mut out = shapes.clone();
    if cfg.xy_contour != 0.0 || cfg.xy_hole != 0.0 {
        out = Vec::new();
        for shape in shapes {
            let Some(outline) = shape.first() else {
                continue;
            };
            let mut grown = geom::offset(&[vec![outline.clone()]], to_units(cfg.xy_contour));
            let holes: Shapes = shape[1..]
                .iter()
                .map(|h| vec![h.iter().rev().copied().collect()])
                .collect();
            if !holes.is_empty() {
                grown = geom::difference(&grown, &geom::offset(&holes, to_units(cfg.xy_hole)));
            }
            out.extend(grown);
        }
        // Pieces that were side by side may have grown into each other: they
        // are one now, or the shared strip would print twice.
        if shapes.len() > 1 && cfg.xy_contour.max(-cfg.xy_hole) > 0.0 {
            out = geom::union_all(&out);
        }
    }
    let n = cfg.elephant_foot_layers.max(1);
    if cfg.elephant_foot > 0.0 && index < n {
        let pull = cfg.elephant_foot * (1.0 - index as f64 / n as f64);
        out = geom::offset(&out, -to_units(pull));
    }
    out
}

/// Walls and fill areas for every layer.
pub fn build(cfg: &Config, layers: &[Layer], slices: &[Shapes]) -> Vec<LayerRegions> {
    let regions = walled(cfg, layers, slices, slices, false);
    fill(cfg, layers, slices, regions)
}

/// The same when `sized` already holds the outlines after the size
/// corrections, made together with what stands beside it.
pub fn build_sized(
    cfg: &Config,
    layers: &[Layer],
    slices: &[Shapes],
    sized: &[Shapes],
) -> Vec<LayerRegions> {
    let regions = walled(cfg, layers, sized, slices, true);
    fill(cfg, layers, slices, regions)
}

/// The same for a part in several colours, with the area of each by layer.
/// Every colour gets walls of its own, but what is inside is one part: where
/// one colour goes on over another nothing ends, so nothing is closed there.
/// `whole` is the part without its colours.
pub fn build_colors(
    cfg: &Config,
    layers: &[Layer],
    whole: &[Shapes],
    colors: &[(u8, Vec<Shapes>)],
) -> Vec<LayerRegions> {
    let mut regions = vec![LayerRegions::default(); layers.len()];
    let sized = size_together(cfg, whole, colors);
    for (k, (slot, slices)) in colors.iter().enumerate() {
        let (slices, done) = sized.as_ref().map_or((slices, false), |s| (&s[k], true));
        for (layer, add) in regions
            .iter_mut()
            .zip(walled(cfg, layers, slices, whole, done))
        {
            layer.islands.extend(add.islands.into_iter().map(|mut isl| {
                isl.tool = Some(slot.saturating_sub(1));
                isl
            }));
        }
    }
    fill(cfg, layers, whole, regions)
}

/// The size corrections belong to the whole part: colours grown or shrunk one
/// by one would run into each other, or leave a gap where they meet. `None`
/// when there is nothing to correct.
pub fn size_together(
    cfg: &Config,
    whole: &[Shapes],
    colors: &[(u8, Vec<Shapes>)],
) -> Option<Vec<Vec<Shapes>>> {
    let xy = cfg.xy_contour != 0.0 || cfg.xy_hole != 0.0;
    if !xy && cfg.elephant_foot <= 0.0 {
        return None;
    }
    let reach = to_units(cfg.xy_contour.max(-cfg.xy_hole).max(0.0));
    let by_layer: Vec<Vec<Shapes>> = whole
        .par_iter()
        .enumerate()
        .map(|(i, whole)| {
            let of = |k: usize| colors[k].1.get(i).cloned().unwrap_or_default();
            if !xy && i >= cfg.elephant_foot_layers.max(1) {
                return (0..colors.len()).map(of).collect();
            }
            let right = compensate(cfg, whole, i);
            // What the part gains goes to the colour next to it.
            let mut gained = if reach > 0 {
                geom::difference(&right, whole)
            } else {
                Vec::new()
            };
            (0..colors.len())
                .map(|k| {
                    let own = of(k);
                    if own.is_empty() {
                        return own;
                    }
                    let kept = geom::intersect(&own, &right);
                    if gained.is_empty() {
                        return kept;
                    }
                    // Mitred corners reach further than the sides.
                    let near = geom::offset(&own, reach + 1);
                    let take = geom::intersect(&gained, &near);
                    gained = geom::difference(&gained, &near);
                    geom::union(&kept, &take)
                })
                .collect()
        })
        .collect();
    let mut out = vec![Vec::with_capacity(whole.len()); colors.len()];
    for layer in by_layer {
        for (k, shapes) in layer.into_iter().enumerate() {
            out[k].push(shapes);
        }
    }
    Some(out)
}

/// The islands of every layer with their walls. `whole` is what stands over
/// them; `sized` when the size corrections are already in the slices.
fn walled(
    cfg: &Config,
    layers: &[Layer],
    slices: &[Shapes],
    whole: &[Shapes],
    sized: bool,
) -> Vec<LayerRegions> {
    layers
        .par_iter()
        .zip(slices.par_iter())
        .enumerate()
        .map(|(i, (layer, shapes))| {
            cfg.progress.step(
                (progress::WALLS - progress::CUT) / layers.len() as f64,
                progress::WALLS,
            );
            let w = Widths::for_layer(cfg, i);
            let shapes = if sized {
                shapes.clone()
            } else {
                compensate(cfg, shapes, i)
            };
            let loops = if i == 0 && cfg.one_wall_first_layer {
                cfg.wall_loops.min(1)
            } else if cfg.alternate_extra_wall && i % 2 == 1 {
                cfg.wall_loops + 1
            } else {
                cfg.wall_loops
            };
            let above = whole.get(i + 1);
            let min_top = to_units(cfg.min_top_width / 2.0);
            LayerRegions {
                islands: shapes
                    .iter()
                    .map(|s| {
                        // Nothing above this part: one wall leaves the top
                        // skin room, when the top is wide enough to count.
                        let uncovered = cfg.one_wall_top
                            && i > 0
                            && above.is_none_or(|a| !geom::overlaps(s, a))
                            && geom::survives_open(s, min_top);
                        let loops = if uncovered { loops.min(1) } else { loops };
                        walls(cfg, s, layer, w, loops)
                    })
                    .filter(|isl| !isl.walls.is_empty() || !isl.thin.is_empty())
                    .collect(),
            }
        })
        .collect()
}

/// What goes inside the walls: skins, solid and sparse infill, bridges.
fn fill(
    cfg: &Config,
    layers: &[Layer],
    slices: &[Shapes],
    mut regions: Vec<LayerRegions>,
) -> Vec<LayerRegions> {
    classify(cfg, slices, &mut regions);
    if cfg.top_layers == 0 || cfg.bottom_layers == 0 {
        // No skin of that kind: the surface is filled like the inside.
        for island in regions.iter_mut().flat_map(|r| r.islands.iter_mut()) {
            let mut moved = Vec::new();
            if cfg.top_layers == 0 {
                moved.append(&mut island.top);
            }
            if cfg.bottom_layers == 0 {
                moved.append(&mut island.bottom);
            }
            if !moved.is_empty() {
                island.sparse = geom::union(&island.sparse, &moved);
            }
        }
    }
    if cfg.density >= 1.0 {
        // Full: patterns with cells cross themselves or stay hollow (lightning
        // most of all), so the inside is solid layers, as in Orca.
        for island in regions.iter_mut().flat_map(|r| r.islands.iter_mut()) {
            let inside = std::mem::take(&mut island.sparse);
            if !inside.is_empty() {
                island.solid = geom::union(&island.solid, &inside);
            }
        }
    }
    shells(cfg, &mut regions);
    internal_bridges(cfg, &mut regions);
    if cfg.supportless {
        hang_free(cfg, slices, &mut regions);
    } else if cfg.overhang_perimeters {
        overhang_perimeters(cfg, slices, &mut regions);
    }
    if cfg.extra_bridge != (false, false) {
        extra_bridges(cfg, slices, &mut regions);
    }
    if let Some(max) = cfg.infill_combination {
        combine_infill(layers, max, &mut regions);
    }
    regions
}

/// Sparse infill every few layers (`infill_combination`): runs of layers no
/// thicker than `max` together print the sparse area they all share once,
/// on the top layer of the run, as thick as the whole run. Walls and skins
/// keep every layer. Orca's idea: fewer, thicker infill lines are quicker.
fn combine_infill(layers: &[Layer], max: f64, regions: &mut [LayerRegions]) {
    let mut start = 0;
    while start < regions.len() {
        let mut end = start;
        let mut depth = layers[start].height;
        while end + 1 < regions.len() && depth + layers[end + 1].height <= max + 1e-9 {
            end += 1;
            depth += layers[end].height;
        }
        if end > start {
            let mut shared: Shapes = regions[start]
                .islands
                .iter()
                .flat_map(|i| i.sparse.clone())
                .collect();
            for r in &regions[start + 1..=end] {
                if shared.is_empty() {
                    break;
                }
                let all: Shapes = r.islands.iter().flat_map(|i| i.sparse.clone()).collect();
                shared = geom::intersect(&shared, &all);
            }
            if !shared.is_empty() {
                for r in &mut regions[start..end] {
                    for island in &mut r.islands {
                        if !island.sparse.is_empty() {
                            island.sparse = geom::difference(&island.sparse, &shared);
                        }
                    }
                }
                for island in &mut regions[end].islands {
                    let thick = geom::intersect(&island.sparse, &shared);
                    if !thick.is_empty() {
                        island.sparse = geom::difference(&island.sparse, &thick);
                        island.sparse_thick = thick;
                        island.sparse_depth = depth;
                    }
                }
            }
        }
        start = end + 1;
    }
}

/// Bridge skin that touches the layer below in one spot only cannot span:
/// straight strands would hang from one end. It is printed instead as curves
/// that grow out from that spot, each one resting on the one before.
fn overhang_perimeters(cfg: &Config, slices: &[Shapes], regions: &mut [LayerRegions]) {
    regions
        .par_iter_mut()
        .enumerate()
        .skip(1)
        .for_each(|(i, layer)| {
            let below = &slices[i - 1];
            let w = to_units(Widths::for_layer(cfg, i).outer);
            for island in &mut layer.islands {
                if island.bridge.is_empty() {
                    continue;
                }
                let (mut hanging, mut held) = (Vec::new(), Vec::new());
                let mut anchors = Vec::new();
                for piece in std::mem::take(&mut island.bridge) {
                    let touch =
                        geom::intersect(&geom::offset(std::slice::from_ref(&piece), w), below);
                    // Two separate holds: a real bridge. One: a cantilever.
                    if touch.len() == 1 {
                        hanging.push(piece);
                        anchors.extend(touch);
                    } else {
                        held.push(piece);
                    }
                }
                island.bridge = held;
                island.overhang_fill = hanging;
                island.overhang_anchor = anchors;
            }
        });
}

/// Without supports: skin that straight strands cannot span grows in waves
/// from what holds it (see `supportless.rs`).
fn hang_free(cfg: &Config, slices: &[Shapes], regions: &mut [LayerRegions]) {
    use crate::supportless::{self, STRAIGHT};
    regions
        .par_iter_mut()
        .enumerate()
        .skip(1)
        .for_each(|(i, layer)| {
            let below = &slices[i - 1];
            let open_air = geom::difference(&slices[i], below);
            if open_air.is_empty() {
                return;
            }
            let width = Widths::for_layer(cfg, i).inner;
            let w = to_units(width);
            let step = to_units(supportless::pitch(cfg.nozzle));
            let seeds = supportless::seeds(&slices[i], below);
            for island in &mut layer.islands {
                let (mut hanging, held): (Shapes, Shapes) = std::mem::take(&mut island.bridge)
                    .into_iter()
                    .partition(|p| {
                        let one = std::slice::from_ref(p);
                        !crate::hold::spans(one, below, STRAIGHT, width)
                    });
                island.bridge = held;
                // A lip so wide that even its innermost wall is in the air:
                // waves fill the gap first, or that wall has no neighbour.
                let mut gap = geom::intersect(&island.fill_area, &open_air);
                gap = geom::difference(&gap, &geom::offset(&island.bridge, w));
                gap = geom::open(&geom::difference(&gap, &hanging), w / 8);
                if !gap.is_empty() {
                    let strip = geom::difference(
                        &geom::intersect(&geom::offset(&gap, 2 * step), &island.fill_area),
                        &island.bridge,
                    );
                    // The top too: a skin one layer thick over air is a wave.
                    for area in [
                        &mut island.solid,
                        &mut island.gaps,
                        &mut island.sparse,
                        &mut island.top,
                        &mut island.bottom,
                    ] {
                        *area = geom::difference(area, &strip);
                    }
                    hanging = geom::union(&hanging, &strip);
                }
                if hanging.is_empty() {
                    continue;
                }
                // What rests on the layer below is plain solid infill, but
                // for the strip where the first wave is laid.
                let firm = geom::offset(below, -step);
                let resting = geom::open(&geom::intersect(&hanging, &firm), w / 2);
                if !resting.is_empty() {
                    island.solid = geom::union(&island.solid, &resting);
                }
                island.overhang_fill = geom::difference(&hanging, &resting);
                let mut room = open_air.clone();
                room.retain(|s| {
                    let one = std::slice::from_ref(s);
                    !geom::boxes_disjoint(one, &hanging)
                        && !geom::intersect(one, &hanging).is_empty()
                });
                let around = geom::offset(&room, 2 * w);
                let mut anchor = geom::intersect(&around, below);
                for seed in &seeds {
                    let start = supportless::disc(*seed, supportless::SEED_START);
                    if !geom::intersect(std::slice::from_ref(&start), &room).is_empty() {
                        anchor.push(start);
                    }
                }
                island.overhang_anchor = anchor;
                island.overhang_room = room;
            }
        });
}

/// Solid angle of a layer, as the toolpath fills it.
pub fn solid_angle(cfg: &Config, index: usize) -> f64 {
    cfg.solid_angle
        + if cfg.rotate_solid && index % 2 == 1 {
            90.0
        } else {
            0.0
        }
}

/// The solid layer right over a bridge becomes a second bridge, across the
/// first: its lines rest on every strand below instead of along them, so
/// the solid infill above sits on a firm, closed floor.
fn extra_bridges(cfg: &Config, slices: &[Shapes], regions: &mut [LayerRegions]) {
    let firsts: Vec<(Shapes, Shapes)> = regions
        .iter()
        .map(|r| {
            let ext: Shapes = r.islands.iter().flat_map(|i| i.bridge.clone()).collect();
            let int: Shapes = r
                .islands
                .iter()
                .flat_map(|i| i.internal_bridge.clone())
                .collect();
            (ext, int)
        })
        .collect();
    regions
        .par_iter_mut()
        .enumerate()
        .skip(1)
        .for_each(|(i, layer)| {
            let (ext, int) = &firsts[i - 1];
            let w = Widths::for_layer(cfg, i - 1);
            let spacing = to_units(Config::spacing(w.solid, 0.2));
            for island in &mut layer.islands {
                if island.solid.is_empty() {
                    continue;
                }
                if cfg.extra_bridge.0 && !ext.is_empty() {
                    let over = geom::open(&geom::intersect(&island.solid, ext), spacing / 2);
                    if !over.is_empty() {
                        let first = if cfg.bridge_angle != 0.0 {
                            cfg.bridge_angle
                        } else if i >= 2 {
                            let under = geom::intersect(ext, &geom::offset(&over, spacing));
                            crate::overhang::bridge_angle(
                                &under,
                                &slices[i - 2],
                                spacing,
                                to_units(w.solid),
                            )
                        } else {
                            solid_angle(cfg, i - 1)
                        };
                        island.solid = geom::difference(&island.solid, &over);
                        island.extra_bridge = over;
                        island.extra_angles.0 = first + 90.0;
                    }
                }
                if cfg.extra_bridge.1 && !int.is_empty() {
                    let over = geom::open(&geom::intersect(&island.solid, int), spacing / 2);
                    if !over.is_empty() {
                        let first = if cfg.internal_bridge_angle != 0.0 {
                            cfg.internal_bridge_angle
                        } else {
                            solid_angle(cfg, i - 1)
                        };
                        island.solid = geom::difference(&island.solid, &over);
                        island.extra_internal_bridge = over;
                        island.extra_angles.1 = first + 90.0;
                    }
                }
            }
        });
}

/// Carries every top skin down through the top shell layers, and every
/// bottom or bridge skin up through the bottom ones, as solid infill. The
/// geometric test in `classify` misses skins that grew past the wall above.
fn shells(cfg: &Config, regions: &mut [LayerRegions]) {
    let tops: Vec<Shapes> = regions
        .iter()
        .map(|r| r.islands.iter().flat_map(|i| i.top.clone()).collect())
        .collect();
    let bottoms: Vec<Shapes> = regions
        .iter()
        .map(|r| {
            r.islands
                .iter()
                .flat_map(|i| i.bottom.iter().chain(&i.bridge).cloned())
                .collect()
        })
        .collect();
    let n = regions.len();
    let (top_n, bottom_n) = (cfg.top_layers, cfg.bottom_layers);
    let min_sparse = cfg.min_sparse_area;
    regions.par_iter_mut().enumerate().for_each(|(i, layer)| {
        let mut skins: Shapes = Vec::new();
        for k in 1..top_n.min(n - i) {
            skins.extend(tops[i + k].iter().cloned());
        }
        for k in 1..bottom_n.min(i + 1) {
            skins.extend(bottoms[i - k].iter().cloned());
        }
        if skins.is_empty() {
            return;
        }
        let skins = geom::union_all(&skins);
        for island in &mut layer.islands {
            if island.sparse.is_empty() {
                continue;
            }
            let local_skins = if skins.len() > 1 {
                let Some(b) = geom::bounds(&island.sparse) else {
                    continue;
                };
                geom::filter_overlapping(&skins, b)
            } else {
                skins.clone()
            };
            if local_skins.is_empty() {
                continue;
            }
            let add = geom::intersect(&island.sparse, &local_skins);
            if add.is_empty() {
                continue;
            }
            let rest = geom::difference(&island.sparse, &add);
            let (keep, small): (Shapes, Shapes) = rest
                .into_iter()
                .partition(|s| geom::shape_area_mm2(s) >= min_sparse);
            island.sparse = keep;
            island.solid = geom::union(&island.solid, &geom::union(&add, &small));
        }
    });
}

/// The first solid layer over sparse infill becomes an internal bridge. Only
/// well inside the sparse area: the narrow strips a leaning wall leaves along
/// its border, layer after layer, hold on to the solid beside them.
fn internal_bridges(cfg: &Config, regions: &mut [LayerRegions]) {
    let sparse_below: Vec<Shapes> = regions
        .par_iter()
        .map(|r| {
            let all: Shapes = r.islands.iter().flat_map(|i| i.sparse.clone()).collect();
            all
        })
        .collect();
    regions
        .par_iter_mut()
        .enumerate()
        .skip(1)
        .for_each(|(i, layer)| {
            let below = &sparse_below[i - 1];
            if below.is_empty() {
                return;
            }
            let w = Widths::for_layer(cfg, i);
            let spacing = to_units(Config::spacing(w.solid, 0.2));
            for island in &mut layer.islands {
                if island.solid.is_empty() {
                    continue;
                }
                let local_below = if below.len() > 1 {
                    let Some(b) = geom::bounds(&island.solid) else {
                        continue;
                    };
                    geom::filter_overlapping(below, b)
                } else {
                    below.clone()
                };
                if local_below.is_empty() {
                    continue;
                }
                // Where the border runs exactly makes no difference this far in.
                let local_below = geom::clean(local_below, spacing / 20);
                let inner = geom::offset(&local_below, -3 * spacing);
                let core = geom::intersect(&island.solid, &inner);
                if core.is_empty() {
                    continue;
                }
                // Back to the border and one line on, onto what holds it.
                let reach = geom::offset(&core, 4 * spacing);
                let over = geom::open(&geom::intersect(&island.solid, &reach), spacing / 2);
                if !over.is_empty() {
                    island.solid = geom::difference(&island.solid, &over);
                    island.internal_bridge = over;
                }
            }
        });
}

/// Translates every point in `regions` by `(dx, dy)` micrometres and assigns `object`.
pub fn translate_regions(
    regions: &[LayerRegions],
    dx: i32,
    dy: i32,
    object: usize,
) -> Vec<LayerRegions> {
    let shift_pts = |pts: &[Point]| -> Vec<Point> {
        if dx == 0 && dy == 0 {
            pts.to_vec()
        } else {
            pts.iter().map(|p| Point::new(p.x + dx, p.y + dy)).collect()
        }
    };
    regions
        .iter()
        .map(|layer| LayerRegions {
            islands: layer
                .islands
                .iter()
                .map(|isl| Island {
                    walls: isl
                        .walls
                        .iter()
                        .map(|w| geom::translate_shapes(w, dx, dy))
                        .collect(),
                    fill_area: geom::translate_shapes(&isl.fill_area, dx, dy),
                    object,
                    gaps: geom::translate_shapes(&isl.gaps, dx, dy),
                    thin: geom::translate_shapes(&isl.thin, dx, dy),
                    var_inner: geom::translate_shapes(&isl.var_inner, dx, dy),
                    top: geom::translate_shapes(&isl.top, dx, dy),
                    bottom: geom::translate_shapes(&isl.bottom, dx, dy),
                    bridge: geom::translate_shapes(&isl.bridge, dx, dy),
                    internal_bridge: geom::translate_shapes(&isl.internal_bridge, dx, dy),
                    extra_bridge: geom::translate_shapes(&isl.extra_bridge, dx, dy),
                    extra_internal_bridge: geom::translate_shapes(
                        &isl.extra_internal_bridge,
                        dx,
                        dy,
                    ),
                    extra_angles: isl.extra_angles,
                    overhang_fill: geom::translate_shapes(&isl.overhang_fill, dx, dy),
                    overhang_anchor: geom::translate_shapes(&isl.overhang_anchor, dx, dy),
                    overhang_room: geom::translate_shapes(&isl.overhang_room, dx, dy),
                    solid: geom::translate_shapes(&isl.solid, dx, dy),
                    sparse: geom::translate_shapes(&isl.sparse, dx, dy),
                    sparse_thick: geom::translate_shapes(&isl.sparse_thick, dx, dy),
                    sparse_depth: isl.sparse_depth,
                    region: isl.region,
                    tool: isl.tool,
                    seam_enforce: shift_pts(&isl.seam_enforce),
                    seam_block: shift_pts(&isl.seam_block),
                    fuzzy: isl
                        .fuzzy
                        .iter()
                        .map(|(p, q)| {
                            let at = |p: &Point| Point::new(p.x + dx, p.y + dy);
                            (at(p), at(q))
                        })
                        .collect(),
                })
                .collect(),
        })
        .collect()
}

/// What runs of `len` layers in a row have in common. Neighbour layers look at
/// almost the same run, so the work is shared: runs of 2, 4, 8… layers are
/// built once from two halves, and two of those (maybe overlapping) make any run.
struct Common<'a> {
    slices: &'a [Shapes],
    len: usize,
    /// How many layers each entry of `runs` spans.
    span: usize,
    /// `runs[i]`: layers `i..i + span`. Empty when `span` is 1.
    runs: Vec<Shapes>,
}

impl<'a> Common<'a> {
    fn new(slices: &'a [Shapes], len: usize) -> Self {
        let mut span = 1;
        let mut runs: Vec<Shapes> = Vec::new();
        while span * 2 <= len {
            let half = if span == 1 { slices } else { &runs };
            let longer = (0..half.len().saturating_sub(span))
                .into_par_iter()
                .map(|i| geom::tidy(geom::intersect(&half[i], &half[i + span])))
                .collect();
            runs = longer;
            span *= 2;
        }
        Self {
            slices,
            len,
            span,
            runs,
        }
    }

    /// The shapes whose intersection is what layers `from..from + len` share.
    /// Outside the model there is nothing.
    fn parts(&self, from: isize) -> [Option<&Shapes>; 2] {
        static NOTHING: Shapes = Vec::new();
        if self.len == 0 {
            return [None, None];
        }
        if from < 0 || from as usize + self.len > self.slices.len() {
            return [Some(&NOTHING), None];
        }
        let from = from as usize;
        let all = if self.span == 1 {
            self.slices
        } else {
            &self.runs
        };
        let second = from + self.len - self.span;
        [Some(&all[from]), (second > from).then(|| &all[second])]
    }
}

/// Several areas as one list, not joined: a boolean operation takes shapes that
/// touch or overlap as they are, and joining them first costs as much again.
fn together(areas: &[&Shapes]) -> Shapes {
    areas.iter().flat_map(|a| a.iter().cloned()).collect()
}

/// Width of the wall band (outer wall centre to the innermost wall's inner
/// edge) times √2: how far top and bridge skins grow into solid next to them.
fn skin_margin(cfg: &Config, w: Widths) -> f64 {
    if cfg.wall_loops == 0 {
        return 0.0;
    }
    let h = 0.2;
    let band = 0.5 * w.outer
        + Config::spacing(w.outer, h)
        + Config::spacing(w.inner, h) * (cfg.wall_loops - 1) as f64;
    band * std::f64::consts::SQRT_2
}

/// Splits fill areas into top, bottom, solid and sparse.
fn classify(cfg: &Config, slices: &[Shapes], regions: &mut [LayerRegions]) {
    let n = slices.len();
    let empty: Shapes = Vec::new();
    let slice_at = |i: isize| -> &Shapes {
        if i < 0 || i as usize >= n {
            &empty
        } else {
            &slices[i as usize]
        }
    };
    // Inner areas (inside the walls) of every layer: where a wall leans, the
    // walls of the layers near it stand on solid, not on sparse lines.
    let inner: Vec<Shapes> = regions
        .par_iter()
        .map(|r| r.islands.iter().flat_map(|i| i.fill_area.clone()).collect())
        .collect();
    let (reach_up, reach_down) = (
        cfg.vertical_shell.reach(cfg.top_layers),
        cfg.vertical_shell.reach(cfg.bottom_layers),
    );
    // The layer itself counts too: what is outside its own walls is not filled
    // anyway, and one run from below to above costs less than one on each side.
    let around = if reach_up + reach_down == 0 {
        0
    } else {
        reach_down + 1 + reach_up
    };
    let walls = Common::new(&inner, around);
    let min_sparse = cfg.min_sparse_area;
    let top_layers = cfg.top_layers as isize;
    let bottom_layers = cfg.bottom_layers as isize;

    // The model over `top_layers` up and `bottom_layers` down from a layer. The
    // inner areas lie inside it, so layers they already look at are left out.
    let inside = cfg.xy_contour == 0.0 && cfg.xy_hole == 0.0;
    let seen = |reach: usize, shell: usize| if inside { reach.min(shell) } else { 0 };
    let seen_up = seen(reach_up, cfg.top_layers);
    let seen_down = seen(reach_down, cfg.bottom_layers);
    let up = Common::new(slices, cfg.top_layers - seen_up);
    let down = Common::new(slices, cfg.bottom_layers - seen_down);

    regions.par_iter_mut().enumerate().for_each(|(i, layer)| {
        cfg.progress.step(
            (progress::INSIDE - progress::WALLS) / n as f64,
            progress::INSIDE,
        );
        let i = i as isize;
        let w = Widths::for_layer(cfg, i as usize);
        // Where the model goes on for `top_layers` above and `bottom_layers`
        // below, the inside can be sparse. Everywhere else it must be solid.
        let mut covered: Option<Shapes> = None;
        let mut narrow = |other: &Shapes| {
            covered = Some(match covered.take() {
                None => other.clone(),
                Some(c) => geom::intersect(&c, other),
            });
        };
        // The inner areas are the smallest: they go first.
        for part in walls.parts(i - reach_down as isize).into_iter().flatten() {
            narrow(part);
        }
        for part in up.parts(i + 1 + seen_up as isize).into_iter().flatten() {
            narrow(part);
        }
        for part in down.parts(i - bottom_layers).into_iter().flatten() {
            narrow(part);
        }
        let covered = covered.unwrap_or_else(|| slice_at(i).clone());
        let above = slice_at(i + 1);
        let below = slice_at(i - 1);
        // Strips narrower than 1.5 lines are too thin for straight skin lines.
        let sliver = to_units(Config::spacing(w.solid, 0.2) * 0.75);
        // Skins grow by the wall band width times √2, like Orca.
        let margin = to_units(skin_margin(cfg, w));

        for island in &mut layer.islands {
            let fill = &island.fill_area;
            if fill.is_empty() {
                continue;
            }
            let fill_bounds = geom::bounds(fill);
            let local = |src: &Shapes| -> Shapes {
                if src.len() > 1
                    && let Some(b) = fill_bounds
                {
                    geom::filter_overlapping(src, b)
                } else {
                    src.clone()
                }
            };
            let local_covered = if top_layers == 0 && bottom_layers == 0 {
                Vec::new()
            } else {
                local(&covered)
            };
            // What may be sparse, and what must be solid.
            let (within, solid_all) = if top_layers == 0 && bottom_layers == 0 {
                (fill.clone(), Vec::new())
            } else {
                geom::split(fill, &local_covered)
            };
            let (top_raw, bottom_raw) = if i == 0 {
                (Vec::new(), fill.clone())
            } else {
                let top = geom::difference(fill, &local(above));
                let bottom = geom::difference(fill, &together(&[&local(below), &top]));
                (top, bottom)
            };
            // Skin strips too thin for straight lines get a gap-fill line.
            let raw_skins = together(&[&top_raw, &bottom_raw]);
            let solid_raw = geom::tidy(geom::difference(&solid_all, &raw_skins));
            let (top, thin_top) = geom::open_split(&top_raw, sliver);
            let (bottom, thin_bottom) = geom::open_split(&bottom_raw, sliver);
            let (mut solid, thin_solid) = geom::open_split(&solid_raw, sliver);
            // Thin strips of inner solid nobody sees: sparse lines run on
            // through them to the wall instead of stopping short of it.
            let mut open_strips = Vec::new();
            if cfg.gap_fill != GapFill::Nowhere {
                let mut thin = together(&[&thin_top, &thin_bottom]);
                if cfg.gap_fill == GapFill::Everywhere {
                    thin.extend(thin_solid);
                } else {
                    open_strips = thin_solid;
                }
                if !thin.is_empty() {
                    island.gaps = geom::union_all(&together(&[&island.gaps, &thin]));
                }
            }
            // Top and bridge skins reach a little into the solid around
            // them, so their edges rest on solid lines instead of ending
            // where the classification happened to cut (Orca does the same).
            let grow = |skin: Shapes, solid: &mut Shapes| -> Shapes {
                if skin.is_empty() || solid.is_empty() {
                    return skin;
                }
                let (reach, rest) = geom::split(solid, &geom::offset(&skin, margin));
                if reach.is_empty() {
                    return skin;
                }
                *solid = rest;
                geom::union(&skin, &reach)
            };
            let top = grow(top, &mut solid);
            let bottom = if i == 0 {
                bottom
            } else {
                grow(bottom, &mut solid)
            };
            let sparse = geom::difference(&within, &together(&[&top, &bottom]));
            // Tiny sparse pockets print better as solid.
            let (keep, small): (Shapes, Shapes) = sparse
                .into_iter()
                .partition(|s| geom::shape_area_mm2(s) >= min_sparse);
            if !small.is_empty() {
                solid = geom::union(&solid, &small);
            }
            island.top = top;
            if i == 0 {
                island.bottom = bottom;
            } else {
                island.bridge = bottom;
            }
            island.solid = solid;
            island.sparse = if cfg.density > 0.0 {
                let mut keep = keep;
                if !open_strips.is_empty() && !keep.is_empty() {
                    keep = geom::union(&keep, &open_strips);
                    // A strip on its own holds no lines.
                    keep.retain(|s| geom::survives_open(s, sliver));
                }
                geom::tidy(keep)
            } else {
                Vec::new()
            };
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::slicer::{plan_layers, slice_mesh};
    use crate::testing::{config, cube};

    #[test]
    fn a_change_of_colour_closes_nothing_inside() {
        let cfg = config();
        let layers = plan_layers(&cfg, 20.0);
        let whole = slice_mesh(&cube(0.0, 0.0, 20.0, 20.0), &layers, 12);
        let half = layers.len() / 2;
        let only = |keep: fn(usize, usize) -> bool| -> Vec<Shapes> {
            whole
                .iter()
                .enumerate()
                .map(|(i, s)| if keep(i, half) { s.clone() } else { Vec::new() })
                .collect()
        };
        let parts = [(1, only(|i, h| i < h)), (2, only(|i, h| i >= h))];
        let colors = build_colors(&cfg, &layers, &whole, &parts);
        let plain = build(&cfg, &layers, &whole);
        for (i, (a, b)) in colors.iter().zip(&plain).enumerate() {
            assert_eq!(a.islands.len(), 1, "layer {i}");
            let (a, b) = (&a.islands[0], &b.islands[0]);
            assert_eq!(a.tool, Some(u8::from(i >= half)), "layer {i}");
            assert_eq!(a.sparse, b.sparse, "layer {i}");
            assert_eq!(a.solid, b.solid, "layer {i}");
            assert_eq!(a.top, b.top, "layer {i}");
        }
    }

    #[test]
    fn size_corrections_keep_colours_together() {
        let layers = plan_layers(&config(), 4.0);
        let n = layers.len();
        let whole = vec![vec![geom::rect(0.0, 0.0, 20.0, 10.0)]; n];
        let side = |x: f64| vec![vec![geom::rect(x, 0.0, x + 10.0, 10.0)]; n];
        let colors = [(1, side(0.0)), (2, side(10.0))];
        for (xy, foot) in [(0.3, 0.0), (-0.3, 0.0), (0.0, 0.2)] {
            let mut cfg = config();
            (cfg.xy_contour, cfg.elephant_foot) = (xy, foot);
            let parts = size_together(&cfg, &whole, &colors).unwrap();
            let right = compensate(&cfg, &whole[0], 0);
            let both = geom::union(&parts[0][0], &parts[1][0]);
            let sum = geom::area_mm2(&parts[0][0]) + geom::area_mm2(&parts[1][0]);
            assert!((geom::area_mm2(&both) - geom::area_mm2(&right)).abs() < 0.02);
            assert!(
                (sum - geom::area_mm2(&right)).abs() < 0.02,
                "{xy} {foot} {sum}"
            );
            assert_eq!(both.len(), 1, "no gap where they meet");
        }
    }

    #[test]
    fn pieces_that_grow_into_each_other_become_one() {
        let mut cfg = config();
        cfg.xy_contour = 0.3;
        let two = vec![
            geom::rect(0.0, 0.0, 10.0, 10.0),
            geom::rect(10.4, 0.0, 20.0, 10.0),
        ];
        let sized = compensate(&cfg, &two, 5);
        assert_eq!(sized.len(), 1);
        assert!((geom::area_mm2(&sized) - 20.6 * 10.6).abs() < 0.2);
    }

    #[test]
    fn a_full_part_has_no_sparse_infill() {
        let mut cfg = config();
        cfg.density = 1.0;
        let layers = plan_layers(&cfg, 6.0);
        let slices = slice_mesh(&cube(0.0, 0.0, 20.0, 6.0), &layers, 12);
        for (i, l) in build(&cfg, &layers, &slices).iter().enumerate() {
            let isl = &l.islands[0];
            assert!(isl.sparse.is_empty() && isl.sparse_thick.is_empty());
            let full: f64 = [&isl.solid, &isl.top, &isl.bottom]
                .into_iter()
                .map(|s| geom::area_mm2(s))
                .sum();
            assert!(full > 300.0, "layer {i}: {full}");
        }
    }

    #[test]
    fn shared_runs_match_the_layer_by_layer_intersection() {
        // Squares that shift to the right one step per layer.
        let slices: Vec<Shapes> = (0..12)
            .map(|i| vec![geom::rect(f64::from(i), 0.0, f64::from(i) + 20.0, 10.0)])
            .collect();
        for len in 0..=7 {
            let common = Common::new(&slices, len);
            for from in -2..12isize {
                let parts: Vec<&Shapes> = common.parts(from).into_iter().flatten().collect();
                if len == 0 {
                    assert!(parts.is_empty());
                    continue;
                }
                let found = parts
                    .into_iter()
                    .cloned()
                    .reduce(|a, b| geom::intersect(&a, &b))
                    .unwrap();
                let fits = from >= 0 && from as usize + len <= slices.len();
                let expected = if fits { (21 - len) as f64 * 10.0 } else { 0.0 };
                assert!(
                    (geom::area_mm2(&found) - expected).abs() < 0.01,
                    "{len} layers from {from}"
                );
            }
        }
    }

    #[test]
    fn walls_never_pile_up_in_a_thin_bar() {
        let cfg = config();
        let w = Widths::for_layer(&cfg, 1);
        let layer = plan_layers(&cfg, 2.0)[1];
        for tenths in 8..30 {
            let thick = f64::from(tenths) * 0.1;
            let bar = geom::rect(0.0, 0.0, 40.0, thick);
            let island = walls(&cfg, &bar, &layer, w, 4);
            // Lines side by side across the bar, far from its ends.
            let mut sides: Vec<f64> = island
                .walls
                .iter()
                .flatten()
                .flat_map(|s| s.iter())
                .flat_map(|c| c.iter().map(|p| geom::to_mm(p.y)))
                .collect();
            sides.sort_by(f64::total_cmp);
            sides.dedup_by(|a, b| (*a - *b).abs() < 0.005);
            // The outer wall has to go around; the ones inside must fit.
            let inner = &sides[1..sides.len() - 1];
            let least = Config::spacing(w.inner, layer.height) * 0.59;
            for pair in inner.windows(2) {
                assert!(pair[1] - pair[0] > least, "{thick} mm: {sides:?}");
            }
        }
    }

    #[test]
    fn a_box_gets_walls_skins_and_infill() {
        let cfg = config();
        let mesh = cube(50.0, 50.0, 20.0, 10.0);
        let layers = plan_layers(&cfg, 10.0);
        let slices = slice_mesh(&mesh, &layers, 12);
        let regions = build(&cfg, &layers, &slices);
        assert_eq!(regions.len(), 50);

        let mid = &regions[25].islands[0];
        assert_eq!(mid.walls.len(), cfg.wall_loops);
        assert!(mid.solid.is_empty() && mid.top.is_empty() && mid.bottom.is_empty());
        assert!(geom::area_mm2(&mid.sparse) > 300.0);

        // First layer: all bottom skin. Last layer: all top skin.
        assert!(regions.iter().all(|r| r.islands[0].bridge.is_empty()));
        let first = &regions[0].islands[0];
        assert!(geom::area_mm2(&first.bottom) > 300.0);
        assert!(first.sparse.is_empty());
        let last = &regions[49].islands[0];
        assert!(geom::area_mm2(&last.top) > 300.0);
        assert!(last.sparse.is_empty());

        // Just under the top skin: solid, not sparse.
        let near_top = &regions[47].islands[0];
        assert!(geom::area_mm2(&near_top.solid) > 300.0);
        assert!(near_top.sparse.is_empty());
    }
}
