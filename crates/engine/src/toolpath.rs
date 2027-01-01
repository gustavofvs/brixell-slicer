//! Puts each layer's lines in printing order: island by island, walls first
//! (inner walls, then the outer wall, unless set otherwise), then skins and
//! infill.

use crate::anchor;
use crate::arachne;
use crate::config::{Config, Fuzzy, FuzzyWhere, IronWhere, Pattern, ScarfSeam, ScarfType, Seam};
use crate::curves;
use crate::gapfill;
use crate::geom::{self, Contour, Point, Shape, Shapes, to_units};
use crate::guides;
use crate::infill;
use crate::overhang::{self, Support};
use crate::progress;
use crate::regions::{Island, LayerRegions, Widths};
use crate::skirt;
use crate::slicer::Layer;
use crate::support::{self, SupportLayer};
use crate::tour;
use rayon::prelude::*;

/// What a line is, which decides speed, width and the preview colour.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    OuterWall,
    InnerWall,
    SparseInfill,
    SolidInfill,
    TopSurface,
    BottomSurface,
    /// A wall with nothing under it.
    OverhangWall,
    /// Skin printed over air, from one support to another.
    Bridge,
    /// First solid layer over sparse infill.
    InternalBridge,
    /// One line of varying width in a thin gap.
    GapFill,
    /// Loops around the print that prime the nozzle.
    Skirt,
    /// Loops stuck to the first layer that hold the part down.
    Brim,
    /// Columns under overhangs.
    Support,
    /// Dense top (or bottom) layers of a support column.
    SupportInterface,
    /// Where a new colour primes after a filament change.
    PrimeTower,
    /// A second, nearly dry pass that smooths a top surface.
    Ironing,
}

impl Role {
    /// Name written after `;TYPE:`, the same words Orca uses.
    pub fn type_name(self) -> &'static str {
        match self {
            Self::OuterWall => "Outer wall",
            Self::InnerWall => "Inner wall",
            Self::SparseInfill => "Sparse infill",
            Self::SolidInfill => "Internal solid infill",
            Self::TopSurface => "Top surface",
            Self::BottomSurface => "Bottom surface",
            Self::OverhangWall => "Overhang wall",
            Self::Bridge => "Bridge",
            Self::InternalBridge => "Internal Bridge",
            Self::GapFill => "Gap infill",
            Self::Skirt => "Skirt",
            Self::Brim => "Brim",
            Self::Support => "Support",
            Self::SupportInterface => "Support interface",
            Self::PrimeTower => "Prime tower",
            Self::Ironing => "Ironing",
        }
    }
}

#[derive(Debug, Clone)]
pub struct Path {
    pub role: Role,
    /// Line width in mm.
    pub width: f64,
    pub points: Vec<Point>,
    /// For walls: share of the width (%) past the layer below ([`Support::hang`]).
    pub overhang: u8,
    /// Width of the segment ending at each point (gap fill); empty when all
    /// segments use `width`.
    pub widths: Vec<f64>,
    /// Object of the plate (for skipping one object mid-print).
    pub object: usize,
    /// The move to this path stays over printed plastic, so no retraction.
    pub travel_inside: bool,
    /// Filament that prints it (ACE slot from 0); `None` until colours
    /// are assigned, which keeps whichever is loaded.
    pub tool: Option<u8>,
    /// Settings it prints with: 0 is the plate's, n is `Tools::regions[n]`
    /// (an object's own settings, a height range or a modifier).
    pub region: u16,
    /// Scarf seam Z offset (mm, relative to `layer.print_z`, <= 0) per point.
    /// Empty when scarf seam is not applied to this path.
    pub scarf_z: Vec<f64>,
    /// Scarf seam flow multiplier (0.0..=1.0) for the segment ending at each point.
    /// Empty when scarf seam is not applied to this path.
    pub scarf_flow: Vec<f64>,
}

impl Path {
    fn empty() -> Self {
        Self {
            role: Role::GapFill,
            width: 0.0,
            points: Vec::new(),
            overhang: 0,
            widths: Vec::new(),
            object: 0,
            travel_inside: false,
            tool: None,
            region: 0,
            scarf_z: Vec::new(),
            scarf_flow: Vec::new(),
        }
    }

    /// Runs the other way. Widths belong to the segment ending at each point.
    fn turn(&mut self) {
        self.points.reverse();
        if let Some(rest) = self.widths.get_mut(1..) {
            rest.reverse();
        }
    }
}

#[derive(Debug, Clone)]
pub struct LayerPaths {
    pub layer: Layer,
    pub index: usize,
    pub paths: Vec<Path>,
}

/// `slices` are the layer outlines, used to find what hangs over air.
#[cfg(test)]
pub fn plan(
    cfg: &Config,
    layers: &[Layer],
    regions: &[LayerRegions],
    slices: &[Shapes],
    supports: &[SupportLayer],
) -> Vec<LayerPaths> {
    plan_with(cfg, &[], layers, regions, slices, supports)
}

/// [`plan`] where islands with `region` n > 0 print with `region_cfgs[n]`.
pub fn plan_with(
    cfg: &Config,
    region_cfgs: &[Config],
    layers: &[Layer],
    regions: &[LayerRegions],
    slices: &[Shapes],
    supports: &[SupportLayer],
) -> Vec<LayerPaths> {
    // Height of each object: its last layer is its topmost surface.
    let mut heights: Vec<f64> = Vec::new();
    for (layer, region) in layers.iter().zip(regions) {
        for isl in &region.islands {
            if heights.len() <= isl.object {
                heights.resize(isl.object + 1, 0.0);
            }
            heights[isl.object] = heights[isl.object].max(layer.print_z);
        }
    }
    let centers = object_centers(regions, heights.len());
    let guides = guides::plan((cfg, region_cfgs), layers, regions, slices, &centers);
    // Skirt and brim come from the first layer and print before it. Over a
    // raft the skirt goes round the raft and there is no brim.
    let (brim, skirt) = match (&cfg.raft, supports.first(), regions.first()) {
        (Some(_), Some(raft), _) => {
            let area = geom::union(&raft.base, &raft.interface);
            let w = Widths::for_layer(cfg, 0).outer;
            let outline = LayerRegions {
                islands: vec![Island {
                    walls: vec![geom::offset(&area, -to_units(w / 2.0))],
                    ..Default::default()
                }],
            };
            (Vec::new(), skirt::skirt(cfg, &outline, &[]))
        }
        (_, _, Some(first)) => {
            let brim = skirt::brim(cfg, first, &heights);
            let skirt = skirt::skirt(cfg, first, &brim);
            (brim, skirt)
        }
        _ => (Vec::new(), Vec::new()),
    };
    // Supports beside the part stand on its brim, not through it.
    let footing = supports.first().filter(|_| !brim.is_empty()).map(|sup| {
        let brim = skirt::covered(&brim);
        let less = |area: &Shapes| {
            if area.is_empty() {
                return Vec::new();
            }
            geom::open(
                &geom::difference(area, &brim),
                to_units(cfg.first_layer_width / 2.0),
            )
        };
        SupportLayer {
            base: less(&sup.base),
            interface: less(&sup.interface),
            bottom: less(&sup.bottom),
            top: less(&sup.top),
        }
    });
    let tallest = heights.iter().copied().fold(0.0, f64::max);
    layers
        .par_iter()
        .zip(regions.par_iter())
        .enumerate()
        .map(|(index, (layer, region))| {
            cfg.progress.step(
                (progress::PATHS - progress::SUPPORTS) / layers.len() as f64,
                progress::PATHS,
            );
            // The part's first layer over a raft has no part below it: like
            // Orca, its walls are not overhangs.
            let raft = cfg.raft.as_ref().map_or(0, |r| r.layers);
            let below = index
                .checked_sub(1)
                .filter(|_| index > raft)
                .map(|i| &slices[i]);
            let two_below = index
                .checked_sub(2)
                .filter(|_| index > raft + 1)
                .map(|i| &slices[i]);
            let mut paths = Vec::new();
            if index < cfg.skirt_height {
                paths.extend(skirt.iter().cloned());
            } else if cfg.draft_shield && layer.print_z <= tallest + 1e-6 {
                // The draft shield climbs with the print; one loop when asked.
                if cfg.draft_single_loop {
                    paths.extend(skirt.last().cloned());
                } else {
                    paths.extend(skirt.iter().cloned());
                }
            }
            if index == 0 {
                paths.extend(brim.iter().cloned());
            }
            paths.extend(plan_layer(
                (cfg, region_cfgs),
                layer,
                index,
                (region, &guides[index]),
                (below, two_below),
                (&heights, &centers),
            ));
            let sup = footing.as_ref().filter(|_| index == 0);
            if let Some(sup) = sup.or(supports.get(index)) {
                let at = paths
                    .last()
                    .and_then(|p| p.points.last().copied())
                    .unwrap_or_else(|| geom::point_mm(cfg.bed_min.0, cfg.bed_min.1));
                paths.extend(support::paths(cfg, sup, index, at));
            }
            LayerPaths {
                layer: *layer,
                index,
                paths,
            }
        })
        .collect()
}

/// Centre of each object's outline over all its layers: sparse infill is
/// laid out from it, as Orca does, so the lines land where Orca's land.
fn object_centers(regions: &[LayerRegions], objects: usize) -> Vec<Point> {
    let mut boxes = vec![(i32::MAX, i32::MAX, i32::MIN, i32::MIN); objects];
    for region in regions {
        for isl in &region.islands {
            let b = &mut boxes[isl.object];
            for p in isl.walls.iter().take(1).flatten().flatten().flatten() {
                *b = (b.0.min(p.x), b.1.min(p.y), b.2.max(p.x), b.3.max(p.y));
            }
        }
    }
    boxes
        .into_iter()
        .map(|(x0, y0, x1, y1)| {
            if x0 > x1 {
                Point::new(0, 0)
            } else {
                Point::new(
                    ((i64::from(x0) + i64::from(x1)) / 2) as i32,
                    ((i64::from(y0) + i64::from(y1)) / 2) as i32,
                )
            }
        })
        .collect()
}

/// Fuzzy skin on a closed loop: new points every half to one
/// `point_distance` along it, each pushed sideways at random within
/// ±thickness/2. The same seed gives the same skin, so slicing again
/// changes nothing. The loop stays closed at its seam.
/// Where `on` says no, the loop keeps its own points.
fn fuzz(
    points: &[Point],
    f: Fuzzy,
    (seed, z): (u64, f64),
    on: impl Fn(Point) -> bool,
) -> Vec<Point> {
    let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    let mut rand = move || {
        // xorshift64*: plenty for a surface texture.
        state ^= state >> 12;
        state ^= state << 25;
        state ^= state >> 27;
        (state.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 11) as f64 / (1u64 << 53) as f64
    };
    let step = f.point_distance * geom::SCALE;
    let half = f.thickness * geom::SCALE / 2.0;
    let mut out = vec![points[0]];
    let mut next = step * (0.5 + 0.5 * rand());
    let mut walked = 0.0;
    let mut was = on(points[0]);
    for w in points.windows(2) {
        let (a, b) = (w[0], w[1]);
        let (dx, dy) = (f64::from(b.x - a.x), f64::from(b.y - a.y));
        let len = dx.hypot(dy);
        if len <= 0.0 {
            continue;
        }
        let (nx, ny) = (-dy / len, dx / len);
        while next < walked + len {
            let t = (next - walked) / len;
            let here = Point::new(
                (f64::from(a.x) + dx * t).round() as i32,
                (f64::from(a.y) + dy * t).round() as i32,
            );
            let rough = on(here);
            if rough != was {
                // The plain stretch starts and ends on the line itself.
                out.push(here);
                was = rough;
            }
            if !rough {
                next += step * (0.5 + 0.5 * rand());
                continue;
            }
            let off = if f.noise == crate::config::FuzzyNoise::Classic {
                half * (2.0 * rand() - 1.0)
            } else {
                // A texture fixed in space: the same bump on every layer.
                let at = [
                    (f64::from(a.x) + dx * t) / geom::SCALE,
                    (f64::from(a.y) + dy * t) / geom::SCALE,
                    z,
                ];
                half * crate::noise::sample(f.noise, at, f.scale, f.octaves, f.persistence)
            };
            out.push(Point::new(
                (f64::from(a.x) + dx * t + nx * off).round() as i32,
                (f64::from(a.y) + dy * t + ny * off).round() as i32,
            ));
            next += step * (0.5 + 0.5 * rand());
        }
        walked += len;
        if !on(b) {
            out.push(b);
        }
    }
    // Close back onto the seam without a sliver.
    if out.len() > 2
        && geom::dist2(*out.last().expect("points"), points[0]) < (step * step / 16.0) as i64
    {
        out.pop();
    }
    out.push(points[0]);
    out
}

/// Where an infill fill gets its lines from.
enum Source<'a> {
    /// Straight sets: (angle, pitch, shift of the rows), mm and degrees.
    Sets(&'a [(f64, f64, f64)]),
    /// One straight set drawn row after row in one direction: (angle, pitch,
    /// whether the rows are joined).
    Sweep(f64, f64, bool),
    /// Curves to cut to the area and join with anchors.
    Curves(Vec<Vec<Point>>),
    /// Lines like curves, that may stop inside the area.
    Branches(&'a [Vec<Point>]),
    /// Closed loops printed as they are.
    Loops(Vec<Vec<Point>>),
}

/// `origin` moved `shift` mm across lines running at `angle_deg`, so their
/// rows (laid out from it) move by that much.
fn shifted(origin: Point, angle_deg: f64, shift: f64) -> Point {
    let (sin, cos) = angle_deg.to_radians().sin_cos();
    Point::new(
        origin.x + (-sin * shift * geom::SCALE).round() as i32,
        origin.y + (cos * shift * geom::SCALE).round() as i32,
    )
}

/// What the layer below offers, built once per layer.
struct Below<'a> {
    shapes: &'a Shapes,
    support: Support,
}

fn plan_layer(
    (cfg, region_cfgs): (&Config, &[Config]),
    layer: &Layer,
    index: usize,
    (region, guides): (&LayerRegions, &[Vec<Vec<Point>>]),
    (below, two_below): (Option<&Shapes>, Option<&Shapes>),
    (heights, centers): (&[f64], &[Point]),
) -> Vec<Path> {
    let w = Widths::for_layer(cfg, index);
    let below = below.filter(|_| cfg.detect_overhangs).map(|shapes| {
        let mut support = Support::new(shapes, w.outer);
        if cfg.slow_curled
            && let Some(two) = two_below
        {
            // The part of the layer below that hung out over the one under
            // it: its edge curled up as it cooled.
            let curled = geom::difference(shapes, &geom::offset(two, to_units(w.outer / 2.0)));
            if !curled.is_empty() {
                support = support.with_curled(&geom::offset(&curled, to_units(w.outer / 2.0)));
            }
        }
        Below { shapes, support }
    });
    let mut paths: Vec<Path> = Vec::new();
    let mut pos = geom::point_mm(cfg.bed_min.0, cfg.bed_min.1);
    let mut left: Vec<(&Island, &[Vec<Point>])> = region
        .islands
        .iter()
        .zip(guides.iter().map(Vec::as_slice))
        .collect();
    while !left.is_empty() {
        // Next island: the one whose outline starts closest.
        let (k, _) = left
            .iter()
            .enumerate()
            .map(|(k, (isl, _))| {
                let d = isl
                    .walls
                    .first()
                    .and_then(|w| w.first())
                    .and_then(|s| s.first())
                    .map_or(i64::MAX, |c| nearest_vertex(c, pos).1);
                // In list order, the nearest island of the first object left.
                let order = if cfg.objects_as_listed { isl.object } else { 0 };
                (k, (order, d))
            })
            .min_by_key(|&(_, d)| d)
            .expect("islands left");
        let (island, guide) = left.swap_remove(k);
        let first = paths.len();
        let cfg = region_cfgs
            .get(usize::from(island.region))
            .filter(|_| island.region > 0)
            .unwrap_or(cfg);
        let w = if island.region > 0 {
            Widths::for_layer(cfg, index)
        } else {
            w
        };
        let topmost = heights
            .get(island.object)
            .is_some_and(|&h| layer.print_z >= h - 1e-6);
        island_paths(
            cfg,
            layer,
            index,
            (island, guide),
            (
                w,
                topmost,
                centers.get(island.object).copied().unwrap_or_default(),
            ),
            below.as_ref(),
            &mut paths,
        );
        for p in &mut paths[first..] {
            p.object = island.object;
            p.region = island.region;
            if island.tool.is_some() {
                p.tool = island.tool;
            } else if island.region > 0 {
                // A feature's own filament, from the object's settings.
                let k = match p.role {
                    Role::OuterWall | Role::InnerWall | Role::OverhangWall => Some(0),
                    Role::SparseInfill => Some(1),
                    Role::SolidInfill
                    | Role::TopSurface
                    | Role::BottomSurface
                    | Role::Bridge
                    | Role::InternalBridge
                    | Role::GapFill
                    | Role::Ironing => Some(2),
                    _ => None,
                };
                if let Some(t) = k.and_then(|k| cfg.role_tools[k]) {
                    p.tool = Some(t);
                }
            }
        }
        // The next layer starts about where this one did.
        let home = paths
            .get(if left.is_empty() { 0 } else { usize::MAX })
            .and_then(|p| p.points.first().copied());
        if !cfg.supportless {
            shorten_fill(cfg, island, &mut paths[first..], home);
        }
        if cfg.infill_first {
            // Infill and skins go before the walls (ironing stays last).
            let is_fill = |r: Role| {
                matches!(
                    r,
                    Role::SparseInfill
                        | Role::SolidInfill
                        | Role::BottomSurface
                        | Role::TopSurface
                        | Role::Bridge
                        | Role::InternalBridge
                )
            };
            paths[first..].sort_by_key(|p| match p.role {
                r if is_fill(r) => 0,
                Role::Ironing => 2,
                _ => 1,
            });
        }
        keep_travel_inside(island, &mut paths[first..]);
        if let Some(p) = paths.last().and_then(|p| p.points.last()) {
            pos = *p;
        }
    }
    paths
}

fn island_paths(
    cfg: &Config,
    layer: &Layer,
    index: usize,
    (island, guide): (&Island, &[Vec<Point>]),
    (w, topmost, origin): (Widths, bool, Point),
    below: Option<&Below<'_>>,
    out: &mut Vec<Path>,
) {
    let island_start = out.len();
    let seam_target = seam_target(island);
    // Painted seams: the loops get a vertex right where the paint is.
    let painted;
    let walls: &[Shapes] = if island.seam_enforce.is_empty() {
        &island.walls
    } else {
        painted = with_seam_points(&island.walls, &island.seam_enforce);
        &painted
    };
    // The line runs half its width inside the painted surface.
    let rough = (!island.fuzzy.is_empty() && (index > 0 || cfg.fuzzy_paint.first_layer))
        .then(|| crate::paint::Near::new(&island.fuzzy, to_units(w.outer / 2.0 + 0.2)));
    // A wall over air leans on the one inside it, which must be there.
    let outer_first = cfg.outer_wall_first && !cfg.supportless;
    // The outer wall's seams; inner loops start right next to them, so
    // going from one loop to the next is a short move with no retraction.
    let outer_seams: Vec<Point> = walls
        .first()
        .into_iter()
        .flatten()
        .flatten()
        .filter(|c| c.len() >= 3)
        .map(|c| c[pick_seam(cfg, c, seam_target, index, island)])
        .collect();
    let from = out.last().and_then(|p| p.points.last().copied());
    for round in wall_rounds(walls, &outer_seams, from, outer_first) {
        for (k, hole, contour) in round {
            let (role, width) = if k == 0 {
                (Role::OuterWall, w.outer)
            } else {
                (Role::InnerWall, w.inner)
            };
            if contour.len() < 3 {
                continue;
            }
            let start = match outer_seams
                .iter()
                .map(|&p| nearest_vertex(contour, p))
                .min_by_key(|&(_, d)| d)
            {
                Some((i, _)) if k > 0 && cfg.staggered_seams => {
                    // Each wall going in starts a little further back. The
                    // one next to the outer wall does not, unless it is the
                    // only one: it would end away from the visible seam, and
                    // the pull back and push out on the way there leave a
                    // rough line down the corner.
                    match if walls.len() > 2 { k - 1 } else { k } {
                        0 => i,
                        k => step_back(contour, i, k as f64 * 2.0 * cfg.nozzle),
                    }
                }
                Some((i, _)) if k > 0 => i,
                _ => pick_seam(cfg, contour, seam_target, index, island),
            };
            let mut points: Vec<Point> = contour[start..]
                .iter()
                .chain(&contour[..start])
                .copied()
                .collect();
            points.push(points[0]);
            // A set wall direction turns loops that go the other way; the
            // seam stays where it was since the loop is closed.
            if let Some(ccw) = cfg.wall_ccw
                && (geom::signed_area2(&points) > 0) != ccw
            {
                points.reverse();
            }
            // Over an overhang, odd layers go the other way round, so the
            // curl of one layer is pressed flat by the next.
            if let (Some((threshold, holes_only)), Some(b)) = (cfg.overhang_reverse, below)
                && index % 2 == 1
                && (hole || !holes_only)
                && overhang::split(&points, &b.support, to_units(1.0))
                    .iter()
                    .any(|(hang, _)| *hang >= threshold)
            {
                points.reverse();
            }
            let seed = (index as u64) << 20 ^ (k as u64) << 10 ^ points.len() as u64;
            let all_rough = cfg.fuzzy.filter(|f| match f.walls {
                FuzzyWhere::Outside => k == 0 && !hole,
                FuzzyWhere::Outer => k == 0,
                FuzzyWhere::All => true,
            });
            if let Some(f) = all_rough {
                if index > 0 || f.first_layer {
                    points = fuzz(&points, f, (seed, layer.print_z), |_| true);
                }
            } else if k == 0
                && let Some(near) = &rough
            {
                points = fuzz(&points, cfg.fuzzy_paint, (seed, layer.print_z), |p| {
                    near.has(p)
                });
            }
            let scarf_data = if index > 0 && !cfg.spiral {
                cfg.scarf.as_ref().and_then(|sc| {
                    let wall_ok = k == 0 || sc.inner_walls;
                    let kind_ok = sc.kind == ScarfType::ContourAndHole || !hole;
                    if wall_ok && kind_ok {
                        apply_scarf(&points, layer.height, sc)
                    } else {
                        None
                    }
                })
            } else {
                None
            };
            // Slow and fan-cooled over air like any other wall; a ramp there
            // has nothing to press against, so the loop keeps a plain seam.
            let too_hanging = |runs: &Vec<_>| {
                cfg.scarf.is_some_and(|sc| {
                    sc.conditional
                        && runs.iter().any(|(hang, _): &(u8, _)| {
                            f64::from(*hang) > sc.overhang_threshold * 100.0
                        })
                })
            };
            if let Some(runs) = scarf_data
                .and_then(|s| split_scarf(s, below))
                .filter(|r| !too_hanging(r))
            {
                for (k, (hang, (points, scarf_z, scarf_flow))) in runs.into_iter().enumerate() {
                    out.push(Path {
                        role: if hang == overhang::IN_AIR {
                            Role::OverhangWall
                        } else {
                            role
                        },
                        width: if hang == overhang::IN_AIR {
                            w.inner
                        } else {
                            width
                        },
                        points,
                        overhang: hang,
                        widths: Vec::new(),
                        travel_inside: k > 0,
                        tool: None,
                        object: 0,
                        region: Default::default(),
                        scarf_z,
                        scarf_flow,
                    });
                }
                continue;
            }
            if !cfg.spiral {
                clip_end(&mut points, f64::from(to_units(cfg.seam_gap)));
            }
            let runs = match below {
                Some(b) => overhang::split(&points, &b.support, to_units(1.0)),
                None => vec![(0, points)],
            };
            for (k, (hang, points)) in runs.into_iter().enumerate() {
                out.push(Path {
                    role: if hang == overhang::IN_AIR {
                        Role::OverhangWall
                    } else {
                        role
                    },
                    width: if hang == overhang::IN_AIR {
                        w.inner
                    } else {
                        width
                    },
                    points,
                    overhang: hang,
                    widths: Vec::new(),
                    // Runs after the first continue the same loop.
                    travel_inside: k > 0,
                    tool: None,
                    object: 0,
                    region: Default::default(),
                    scarf_z: Vec::new(),
                    scarf_flow: Vec::new(),
                });
            }
        }
    }

    // Variable-width walls (Arachne): thin exterior features as OuterWall and
    // narrow cores between walls as continuous InnerWall beads.
    if let Some(t) = cfg.thin_walls {
        let min_bead = if index == 0 {
            t.first_layer_min_bead
        } else {
            t.min_bead
        };
        let at = out.last().and_then(|p| p.points.last().copied());
        out.extend(arachne::build_beads(
            &island.thin,
            arachne::BeadSpec {
                role: Role::OuterWall,
                min_feature: t.min_feature,
                min_bead,
                max_bead: w.outer * 2.0,
                transition_len: t.transition_length,
                filter: t.transition_filter,
                min_length: cfg.min_length_factor * w.outer,
                default_width: w.outer,
                rounding: 0.0,
            },
            at,
        ));
        let at = out.last().and_then(|p| p.points.last().copied());
        out.extend(arachne::build_beads(
            &island.var_inner,
            arachne::BeadSpec {
                role: Role::InnerWall,
                min_feature: t.min_feature,
                min_bead: min_bead * 0.6,
                max_bead: w.inner * 2.0,
                transition_len: t.transition_length,
                filter: t.transition_filter,
                min_length: cfg.min_length_factor * w.inner,
                default_width: w.inner,
                rounding: Config::rounding(layer.height),
            },
            at,
        ));
    } else if cfg.detect_thin_wall && !island.thin.is_empty() {
        // Classic walls: parts too thin for two lines get one line as wide
        // as they are.
        let at = out.last().and_then(|p| p.points.last().copied());
        out.extend(arachne::build_beads(
            &island.thin,
            arachne::BeadSpec {
                role: Role::OuterWall,
                min_feature: w.outer * 0.25,
                min_bead: w.outer * 0.5,
                max_bead: w.outer * 2.0,
                transition_len: cfg.nozzle,
                filter: 0.0,
                min_length: cfg.min_length_factor * w.outer,
                default_width: w.outer,
                rounding: 0.0,
            },
            at,
        ));
    }

    // Gaps between the walls, right after them, nearest first.
    let mut beads: Vec<gapfill::Bead> = island
        .gaps
        .iter()
        .flat_map(|gap| gapfill::centerlines(gap, cfg.layer_height * 0.6, w.inner * 2.0))
        .filter(|(points, _)| {
            points.len() >= 2
                && (cfg.filter_gap_fill <= 0.0 || polyline_mm(points) >= cfg.filter_gap_fill)
        })
        .collect();
    let mut at = out.last().and_then(|p| p.points.last().copied());
    while !beads.is_empty() {
        let here = at.unwrap_or(beads[0].0[0]);
        let (k, flip) = beads
            .iter()
            .enumerate()
            .map(|(k, (pts, _))| {
                let a = geom::dist2(here, pts[0]);
                let b = geom::dist2(here, pts[pts.len() - 1]);
                (k, b < a, a.min(b))
            })
            .min_by_key(|&(_, _, d)| d)
            .map(|(k, flip, _)| (k, flip))
            .expect("beads left");
        let (mut points, mut widths) = beads.swap_remove(k);
        if flip {
            points.reverse();
            widths[1..].reverse();
        }
        // The gap is the room between lines, so its line is as much wider as
        // any line is over its spacing.
        for w in widths.iter_mut().skip(1) {
            *w += Config::rounding(layer.height);
        }
        at = points.last().copied();
        out.push(Path {
            role: Role::GapFill,
            width: w.inner,
            points,
            overhang: 0,
            widths,
            travel_inside: false,
            tool: None,
            object: 0,
            region: Default::default(),
            scarf_z: Vec::new(),
            scarf_flow: Vec::new(),
        });
    }

    let h = layer.height;
    let solid_angle = crate::regions::solid_angle(cfg, index);
    let mut pos = out
        .last()
        .and_then(|p| p.points.last().copied())
        .unwrap_or(seam_target);
    // Width that carries the plastic of a thicker layer, for sparse lines
    // printed for several layers at once.
    let thick_width: std::cell::Cell<Option<f64>> = std::cell::Cell::new(None);
    // `join` < 0: join sparse lines along the outline with anchors.
    let mut fill = |shapes: &Shapes, role: Role, width: f64, src: Source, join: f64| {
        if shapes.is_empty() {
            return;
        }
        let anchors = |lines, inner: &[Vec<Point>], pos| {
            // Orca's output joins neighbours about two anchors apart and
            // leaves farther ones to anchors; `infill_anchor_max` caps both.
            anchor::connect(
                lines,
                inner,
                shapes,
                cfg.infill_anchor * geom::SCALE,
                cfg.infill_anchor_max.min(cfg.infill_anchor * 2.0) * geom::SCALE,
                pos,
            )
        };
        let paths = match src {
            Source::Sets(sets) => {
                let mut lines = Vec::new();
                for (set, &(angle, spacing, shift)) in sets.iter().enumerate() {
                    let from = if join < 0.0 {
                        shifted(origin, angle, shift)
                    } else {
                        Point::new(0, 0)
                    };
                    lines.extend(infill::lines_from(
                        shapes,
                        angle,
                        to_units(spacing),
                        to_units(width),
                        set as u8,
                        from,
                    ));
                }
                if join < 0.0 {
                    anchors(lines, &[], pos)
                } else {
                    infill::connect(lines, to_units(join), pos)
                }
            }
            Source::Sweep(angle, spacing, joined) => {
                let s = to_units(spacing);
                let lines =
                    infill::lines_from(shapes, angle, s, to_units(width), 0, Point::new(0, 0));
                let reach = if joined { to_units(join) } else { 0 };
                infill::sweep(lines, s, reach, pos)
            }
            Source::Curves(curves) => {
                let cut = curves::clip(&curves, shapes, f64::from(to_units(width)), 0, false);
                anchors(cut.lines, &cut.inner, pos)
            }
            Source::Branches(lines) => {
                let cut = curves::clip(lines, shapes, f64::from(to_units(width)), 0, true);
                anchors(cut.lines, &cut.inner, pos)
            }
            Source::Loops(loops) => anchor::order(loops, pos),
        };
        for points in paths {
            let points = drop_tiny_steps(points);
            // Over a finished top the nozzle would scratch it; on to the next
            // line it only runs along the edge.
            let shows = matches!(role, Role::TopSurface | Role::Ironing);
            let near = f64::from(to_units(NEXT_LINE)).powi(2) as i64;
            let inside = (!shows || geom::dist2(pos, points[0]) <= near)
                && point_inside_travel(&island.fill_area, pos, points[0]);
            pos = *points.last().expect("paths have points");
            out.push(Path {
                role,
                width: thick_width.get().unwrap_or(width),
                points,
                overhang: 0,
                widths: Vec::new(),
                travel_inside: inside,
                tool: None,
                object: 0,
                region: Default::default(),
                scarf_z: Vec::new(),
                scarf_flow: Vec::new(),
            });
        }
    };

    // A solid skin in its pattern: loops going in from the outline, or
    // lines (turning each layer, or always the same way when aligned).
    let skin_fill = |shapes: &Shapes,
                     pattern: Pattern,
                     width: f64|
     -> (Option<Source<'static>>, Vec<(f64, f64, f64)>) {
        let s = Config::spacing(width, h);
        match pattern {
            Pattern::Concentric => {
                let inside = geom::offset(shapes, -to_units(s / 2.0));
                (
                    Some(Source::Loops(curves::concentric(
                        &inside,
                        to_units(s),
                        to_units(cfg.resolution).max(1),
                    ))),
                    Vec::new(),
                )
            }
            Pattern::Aligned => (None, vec![(cfg.solid_angle, s, 0.0)]),
            Pattern::Monotonic => (Some(Source::Sweep(solid_angle, s, true)), Vec::new()),
            Pattern::MonotonicLine => (Some(Source::Sweep(solid_angle, s, false)), Vec::new()),
            _ => (None, vec![(solid_angle, s, 0.0)]),
        }
    };
    let bottom_role = Role::BottomSurface;
    let sb = Config::spacing(w.solid, h);
    // Narrow strips of solid infill go round as loops: quicker than short
    // zig-zags (`detect_narrow_internal_solid_infill`).
    let (narrow, wide): (Shapes, Shapes) =
        if cfg.narrow_solid_loops {
            island.solid.iter().cloned().partition(|sh| {
                geom::offset(std::slice::from_ref(sh), -to_units(1.5 * sb)).is_empty()
            })
        } else {
            (Vec::new(), island.solid.clone())
        };
    for (shapes, role, pattern) in [
        (&island.bottom, bottom_role, cfg.bottom_pattern),
        (&wide, Role::SolidInfill, cfg.solid_pattern),
        (&narrow, Role::SolidInfill, Pattern::Concentric),
    ] {
        let (loops, sets) = skin_fill(shapes, pattern, w.solid);
        let src = loops.unwrap_or(Source::Sets(&sets));
        fill(shapes, role, w.solid, src, sb * 1.9);
    }
    // Sparse infill, then the part printed for the layers below too
    // (`infill_combination`): same lines, as much plastic as that depth.
    for (area, depth) in [
        (&island.sparse, 0.0),
        (&island.sparse_thick, island.sparse_depth),
    ] {
        if cfg.density <= 0.0 || area.is_empty() {
            continue;
        }
        let ws = w.sparse;
        let angle = cfg.infill_angle;
        let s = Config::spacing(ws, h);
        let d = cfg.density;
        let z = layer.print_z;
        // Straight families: (angle, pitch, shift of the rows from the
        // object's centre). Several sets cross on the same layer.
        let sets: Vec<(f64, f64, f64)> = match cfg.sparse_pattern {
            Pattern::Grid => vec![(angle, 2.0 * s / d, 0.0), (angle + 90.0, 2.0 * s / d, 0.0)],
            Pattern::Triangles | Pattern::Stars | Pattern::Cubic => {
                let pitch = 3.0 * s / d;
                // Cubic slides its sets with height so the layers build
                // cubes; stars move one set half a pitch.
                let slide = if cfg.sparse_pattern == Pattern::Cubic {
                    z * 0.5f64.sqrt()
                } else {
                    0.0
                };
                let third = if cfg.sparse_pattern == Pattern::Stars {
                    pitch / 2.0
                } else {
                    slide
                };
                vec![
                    (angle, pitch, slide),
                    (angle + 60.0, pitch, -slide),
                    (angle + 120.0, pitch, third),
                ]
            }
            Pattern::Aligned => vec![(angle, s / d, 0.0)],
            Pattern::Lines | Pattern::Monotonic | Pattern::MonotonicLine => {
                let a = angle + if index % 2 == 1 { 90.0 } else { 0.0 };
                vec![(a, s / d, 0.0)]
            }
            _ => Vec::new(),
        };
        // Orca stops sparse lines half a line further from the walls than
        // the solid fill, and counts the overlap from the wall's spacing.
        let si = Config::spacing(w.inner, h);
        // The fill area reaches into the walls by the solid overlap.
        let extra = s / 2.0
            + cfg.infill_overlap * (1.0 - si / w.inner)
            + (cfg.solid_overlap.min(si / 2.0) - cfg.infill_overlap.min(si / 2.0));
        let sparse = geom::offset(area, -to_units(extra));
        let src = match cfg.sparse_pattern {
            // Orca turns these 45° less than the straight patterns.
            Pattern::Gyroid => {
                Source::Curves(curves::gyroid(&sparse, origin, angle - 45.0, z, s, d))
            }
            Pattern::Honeycomb => {
                // Sized from the line width: that matches Orca's weight.
                Source::Curves(curves::honeycomb(&sparse, origin, angle - 45.0, ws, d))
            }
            Pattern::CrossHatch => {
                Source::Curves(curves::cross_hatch(&sparse, origin, angle, z, s / d))
            }
            Pattern::Honeycomb3d => Source::Curves(curves::honeycomb_3d(
                &sparse,
                origin,
                angle,
                (z, index),
                s,
                d,
            )),
            Pattern::AdaptiveCubic | Pattern::Lightning => Source::Branches(guide),
            Pattern::Concentric => Source::Loops(curves::concentric(
                &sparse,
                to_units(s / d),
                to_units(cfg.resolution).max(1),
            )),
            _ => Source::Sets(&sets),
        };
        thick_width.set((depth > h).then(|| Config::width_for(ws, depth, h)));
        fill(&sparse, Role::SparseInfill, ws, src, -1.0);
        thick_width.set(None);
    }
    if !island.bridge.is_empty() {
        let s = Config::spacing(w.solid, h);
        let angle = match below {
            // A set bridge angle wins over the one that spans best.
            _ if cfg.bridge_angle != 0.0 => cfg.bridge_angle,
            Some(b) => {
                overhang::bridge_angle(&island.bridge, b.shapes, to_units(s), to_units(w.solid))
            }
            None => solid_angle,
        };
        // Thick bridges: round strands one nozzle wide, side by side.
        let (s, width) = if cfg.thick_bridges {
            (cfg.nozzle, cfg.nozzle)
        } else {
            (s, w.solid)
        };
        let pitch = s / cfg.bridge_density;
        fill(
            &island.bridge,
            Role::Bridge,
            width,
            Source::Sets(&[(angle, pitch, 0.0)]),
            pitch * 1.9,
        );
    }
    if !island.internal_bridge.is_empty() {
        let s = Config::spacing(w.solid, h);
        let angle = if cfg.internal_bridge_angle != 0.0 {
            cfg.internal_bridge_angle
        } else {
            solid_angle
        };
        let (s, width) = if cfg.thick_internal_bridges {
            (cfg.nozzle, cfg.nozzle)
        } else {
            (s, w.solid)
        };
        let pitch = s / cfg.internal_bridge_density;
        fill(
            &island.internal_bridge,
            Role::InternalBridge,
            width,
            Source::Sets(&[(angle, pitch, 0.0)]),
            pitch * 1.9,
        );
    }
    if !island.overhang_fill.is_empty() && !cfg.supportless {
        // Rings around the hold, one line apart, cut to the overhang: each
        // one is printed against the one before.
        let s = to_units(Config::spacing(w.inner, h));
        let mut rings = Vec::new();
        for k in 1..=400 {
            let grown = geom::offset(&island.overhang_anchor, k * s - s / 2);
            for c in grown.iter().flatten() {
                if c.len() >= 3 {
                    let mut l = c.clone();
                    l.push(c[0]);
                    rings.push(l);
                }
            }
            if geom::difference(&island.overhang_fill, &grown).is_empty() {
                break;
            }
        }
        fill(
            &island.overhang_fill,
            Role::OverhangWall,
            w.inner,
            Source::Branches(&rings),
            -1.0,
        );
    }
    // Second bridge layers: bridge settings, across the strands below.
    for (area, role, angle, density) in [
        (
            &island.extra_bridge,
            Role::Bridge,
            island.extra_angles.0,
            cfg.bridge_density,
        ),
        (
            &island.extra_internal_bridge,
            Role::InternalBridge,
            island.extra_angles.1,
            cfg.internal_bridge_density,
        ),
    ] {
        if area.is_empty() {
            continue;
        }
        let pitch = Config::spacing(w.solid, h) / density.max(0.1);
        fill(
            area,
            role,
            w.solid,
            Source::Sets(&[(angle, pitch, 0.0)]),
            pitch * 1.9,
        );
    }
    let st = Config::spacing(w.top, h);
    // A narrow top (the edge of a plate) gets its lines along it: across,
    // they are too short for the flow to settle and show gaps between them.
    let mut wide: Shapes = Vec::new();
    for shape in &island.top {
        match (cfg.top_pattern, strip_angle(shape)) {
            (Pattern::Monotonic | Pattern::MonotonicLine, Some(angle)) => fill(
                &vec![shape.clone()],
                Role::TopSurface,
                w.top,
                Source::Sweep(angle, st, true),
                st * 1.9,
            ),
            _ => wide.push(shape.clone()),
        }
    }
    let (loops, sets) = skin_fill(&wide, cfg.top_pattern, w.top);
    fill(
        &wide,
        Role::TopSurface,
        w.top,
        loops.unwrap_or(Source::Sets(&sets)),
        st * 1.9,
    );

    // Ironing goes last, over the finished surface.
    if let Some(iron) = &cfg.ironing {
        let area: Shapes = match iron.surfaces {
            IronWhere::Top => island.top.clone(),
            IronWhere::Topmost if topmost => island.top.clone(),
            IronWhere::Topmost => Vec::new(),
            IronWhere::Solid => geom::union(&island.top, &island.solid),
        };
        let inset = if iron.inset > 0.0 {
            iron.inset
        } else {
            w.top / 2.0
        };
        // The narrow steps of a slope stay as they are: they cannot come out
        // flat, and the nozzle would only rub their edges.
        let area = geom::open(&area, to_units(IRON_WIDTH / 2.0));
        let area = geom::offset(&area, -to_units(inset));
        let angle = iron.angle.unwrap_or(solid_angle + 90.0);
        let src = if iron.concentric {
            Source::Loops(curves::concentric(
                &area,
                to_units(iron.spacing),
                to_units(cfg.resolution).max(1),
            ))
        } else {
            Source::Sweep(angle, iron.spacing, true)
        };
        fill(&area, Role::Ironing, iron.spacing, src, iron.spacing * 1.9);
    }
    if cfg.supportless && !island.overhang_fill.is_empty() {
        supportless_waves(cfg, island, out, island_start);
    }
}

/// Travels up to this long (mm) lead to the next line of a top.
const NEXT_LINE: f64 = 2.0;

/// Tops narrower than this (mm) are not ironed.
const IRON_WIDTH: f64 = 5.0;

/// A top up to this wide (mm), and at least this many times as long, is a strip.
const STRIP_WIDTH: f64 = 5.0;
const STRIP_RATIO: f64 = 2.5;

/// Which way a narrow, straight strip runs, in degrees; `None` for any other
/// shape.
fn strip_angle(shape: &Shape) -> Option<f64> {
    let outline = shape.first()?;
    // The smallest box around it lies along one of its edges.
    let (wide, long, angle) = outline
        .iter()
        .zip(outline.iter().cycle().skip(1))
        .filter(|(a, b)| geom::dist2(**a, **b) >= MIN_STEP * MIN_STEP)
        .map(|(a, b)| {
            let angle = f64::from(b.y - a.y).atan2(f64::from(b.x - a.x));
            let (sin, cos) = angle.sin_cos();
            let side = |f: &dyn Fn(f64, f64) -> f64| {
                let (lo, hi) = outline
                    .iter()
                    .map(|p| f(f64::from(p.x), f64::from(p.y)))
                    .fold((f64::MAX, f64::MIN), |(lo, hi), v| (lo.min(v), hi.max(v)));
                (hi - lo) / geom::SCALE
            };
            let along = side(&|x, y| x * cos + y * sin);
            let across = side(&|x, y| y * cos - x * sin);
            if along >= across {
                (across, along, angle)
            } else {
                (along, across, angle + std::f64::consts::FRAC_PI_2)
            }
        })
        .min_by(|a, b| (a.0 * a.1).total_cmp(&(b.0 * b.1)))?;
    (wide <= STRIP_WIDTH && long >= wide * STRIP_RATIO).then(|| angle.to_degrees())
}

/// Without supports: waves grown from the hold, line by line, printed before
/// everything else on the island so the walls lean on them.
fn supportless_waves(cfg: &Config, island: &Island, out: &mut Vec<Path>, start: usize) {
    use crate::supportless;
    let step = to_units(supportless::pitch(cfg.nozzle));
    let waves = supportless::waves(&island.overhang_anchor, &island.overhang_room, step);
    let from = out
        .get(start.wrapping_sub(1))
        .and_then(|p| p.points.last().copied())
        .or_else(|| waves.first().map(|r| r.1[0]))
        .unwrap_or_else(|| Point::new(0, 0));
    let lines = supportless::in_order(&waves, &island.overhang_fill, f64::from(step), from);
    let end = out.len();
    out.extend(lines.into_iter().map(|points| Path {
        role: Role::OverhangWall,
        width: supportless::strand(cfg.nozzle),
        points,
        overhang: crate::overhang::WAVE,
        widths: Vec::new(),
        travel_inside: false,
        tool: None,
        object: 0,
        region: Default::default(),
        scarf_z: Vec::new(),
        scarf_flow: Vec::new(),
    }));
    let added = out.len() - end;
    out[start..].rotate_right(added);
}

/// One wall loop: how many walls lie outside it, whether it goes round a
/// hole, and its line.
type Loop<'a> = (usize, bool, &'a Contour);

/// The island's loops in printing order: the outline and every hole finish
/// their own walls, from the inside out (or `outer_first`), before the head
/// goes on to the next. `seams` are the starts of the outer loops.
fn wall_rounds<'a>(
    walls: &'a [Shapes],
    seams: &[Point],
    from: Option<Point>,
    outer_first: bool,
) -> Vec<Vec<Loop<'a>>> {
    let loops = |k: usize| {
        walls[k].iter().flat_map(move |shape| {
            let holes = shape.iter().enumerate().map(|(i, c)| (i > 0, c));
            holes
                .filter(|(_, c)| c.len() >= 3)
                .map(move |(hole, c)| (k, hole, c))
        })
    };
    let mut rounds: Vec<Vec<Loop>> = Vec::new();
    if walls.is_empty() {
        return rounds;
    }
    rounds.extend(loops(0).map(|l| vec![l]));
    if rounds.is_empty() {
        return rounds;
    }
    for k in 1..walls.len() {
        for l in loops(k) {
            // Its own outer loop is the one it runs along.
            let near = |c: &Contour| {
                let n = l.2.len();
                (0..4)
                    .map(|s| distance2(c, l.2[s * n / 4]))
                    .fold(f64::MAX, f64::min)
            };
            let own = if rounds.len() == 1 {
                0
            } else {
                (0..rounds.len())
                    .map(|r| (r, near(rounds[r][0].2)))
                    .min_by(|a, b| a.1.total_cmp(&b.1))
                    .map_or(0, |(r, _)| r)
            };
            rounds[own].push(l);
        }
    }
    let stops: Vec<tour::Ends> = seams.iter().map(|&p| (p, p)).collect();
    let mut order: Vec<usize> = if stops.len() == rounds.len() {
        let order = tour::shorten(&stops, from, None);
        order.into_iter().map(|(i, _)| i).collect()
    } else {
        (0..rounds.len()).collect()
    };
    // Where two walls share the inner one, the outer loop without it waits:
    // it needs something to lean on.
    order.sort_by_key(|&r| rounds[r].len() == 1);
    order
        .into_iter()
        .map(|r| {
            let mut round = std::mem::take(&mut rounds[r]);
            if !outer_first {
                round.reverse();
            }
            round
        })
        .collect()
}

/// Squared distance (µm²) from `p` to the closed line `c`.
fn distance2(c: &Contour, p: Point) -> f64 {
    let (px, py) = (f64::from(p.x), f64::from(p.y));
    let mut best = f64::MAX;
    let mut a = c[c.len() - 1];
    for &b in c {
        let (ax, ay) = (f64::from(a.x), f64::from(a.y));
        let (dx, dy) = (f64::from(b.x) - ax, f64::from(b.y) - ay);
        let len2 = dx * dx + dy * dy;
        let t = if len2 > 0.0 {
            (((px - ax) * dx + (py - ay) * dy) / len2).clamp(0.0, 1.0)
        } else {
            0.0
        };
        best = best.min((ax + dx * t - px).powi(2) + (ay + dy * t - py).powi(2));
        a = b;
    }
    best
}

/// Prints what fills the island in an order that saves travel. Skins that
/// show, bridges and patterns with an order of their own stay as they are.
fn shorten_fill(cfg: &Config, island: &Island, paths: &mut [Path], home: Option<Point>) {
    let ordered = matches!(
        cfg.solid_pattern,
        Pattern::Monotonic | Pattern::MonotonicLine
    );
    let free = |p: &Path| match p.role {
        Role::GapFill | Role::SparseInfill => true,
        Role::SolidInfill => !ordered,
        _ => false,
    };
    let mut at = 0;
    while at < paths.len() {
        let end = at + paths[at..].iter().take_while(|p| free(p)).count();
        if end < at + 2 {
            at = end.max(at + 1);
            continue;
        }
        let from = at.checked_sub(1).and_then(|k| paths[k].points.last());
        let to = paths.get(end).map_or(home, |p| p.points.first().copied());
        let lines: Vec<tour::Ends> = paths[at..end]
            .iter()
            .map(|p| (p.points[0], p.points[p.points.len() - 1]))
            .collect();
        let order = tour::shorten(&lines, from.copied(), to);
        let mut old: Vec<Option<Path>> = paths[at..end]
            .iter_mut()
            .map(|p| Some(std::mem::replace(p, Path::empty())))
            .collect();
        for (slot, (i, turned)) in paths[at..end].iter_mut().zip(order) {
            let mut path = old[i].take().expect("each line prints once");
            if turned {
                path.turn();
            }
            *slot = path;
        }
        for i in at.max(1)..=end.min(paths.len() - 1) {
            let (a, b) = (
                *paths[i - 1].points.last().expect("paths have points"),
                paths[i].points[0],
            );
            match paths[i].role {
                Role::GapFill => {}
                r if i < end || matches!(r, Role::Bridge | Role::InternalBridge) => {
                    paths[i].travel_inside = point_inside_travel(&island.fill_area, a, b);
                }
                // Tops look after their own surface.
                _ => paths[i].travel_inside = false,
            }
        }
        at = end;
    }
}

/// Moves that stay inside the part's outer wall need no retraction: any
/// string ends up inside the print. Not on layers with a top surface, where
/// it would show, and not towards the outer wall, whose seam must start clean.
fn keep_travel_inside(island: &Island, paths: &mut [Path]) {
    let Some(outline) = island.walls.first() else {
        return;
    };
    if !island.top.is_empty() {
        return;
    }
    for i in 1..paths.len() {
        let (before, rest) = paths.split_at_mut(i);
        let p = &mut rest[0];
        if p.travel_inside || matches!(p.role, Role::OuterWall | Role::OverhangWall) {
            continue;
        }
        let (Some(&a), Some(&b)) = (before[i - 1].points.last(), p.points.first()) else {
            continue;
        };
        p.travel_inside = point_inside_travel(outline, a, b);
    }
}

/// The vertex `back` mm before vertex `i`, going backwards round `c`.
fn step_back(c: &Contour, i: usize, back: f64) -> usize {
    let n = c.len();
    let mut left = back * geom::SCALE;
    let mut j = i;
    for _ in 0..n {
        let prev = (j + n - 1) % n;
        left -= (geom::dist2(c[j], c[prev]) as f64).sqrt();
        j = prev;
        if left <= 0.0 {
            break;
        }
    }
    j
}

fn polyline_mm(points: &[Point]) -> f64 {
    points
        .windows(2)
        .map(|w| (geom::dist2(w[0], w[1]) as f64).sqrt() / geom::SCALE)
        .sum()
}

/// Steps shorter than this are merged into the next one: the printer
/// gains nothing from them and some firmware stutters on them.
const MIN_STEP: i64 = 50;

/// Removes points closer than [`MIN_STEP`] to the previous one, keeping
/// both ends where they are.
fn drop_tiny_steps(points: Vec<Point>) -> Vec<Point> {
    if points.len() < 3 {
        return points;
    }
    let last = points[points.len() - 1];
    let mut out: Vec<Point> = Vec::with_capacity(points.len());
    for &p in &points[..points.len() - 1] {
        match out.last() {
            Some(&q) if geom::dist2(p, q) < MIN_STEP * MIN_STEP => {}
            _ => out.push(p),
        }
    }
    if out.len() > 1 && geom::dist2(*out.last().expect("not empty"), last) < MIN_STEP * MIN_STEP {
        out.pop();
    }
    out.push(last);
    out
}

/// A point behind the island: seams gather at the back, lined up layer to layer.
fn seam_target(island: &Island) -> Point {
    let outline: &[Shape] = island.walls.first().map_or(&[], Vec::as_slice);
    match geom::bounds(outline) {
        Some((lo, hi)) => Point::new(lo.x / 2 + hi.x / 2, hi.y),
        None => Point::new(0, 0),
    }
}

/// Paint farther than this from a loop does not move its seam.
const SEAM_PAINT_REACH: i64 = 3000;

/// The seam with the painted hints: next to painted-on spots when there are
/// some, else the usual spot moved off painted-off ones.
fn pick_seam(cfg: &Config, c: &Contour, target: Point, layer: usize, island: &Island) -> usize {
    let reach = SEAM_PAINT_REACH * SEAM_PAINT_REACH;
    if let Some((i, d)) = island
        .seam_enforce
        .iter()
        .map(|&p| nearest_vertex(c, p))
        .min_by_key(|&(_, d)| d)
        && d <= reach
    {
        return i;
    }
    let i = seam_vertex(cfg, c, target, layer);
    if island.seam_block.is_empty() {
        return i;
    }
    let blocked = |v: Point| {
        island
            .seam_block
            .iter()
            .any(|&b| geom::dist2(v, b) <= reach)
    };
    let n = c.len();
    if !blocked(c[i]) {
        return i;
    }
    (1..n)
        .flat_map(|k| [(i + k) % n, (i + n - k) % n])
        .find(|&j| !blocked(c[j]))
        .unwrap_or(i)
}

/// Copies of the wall loops with a vertex added on each loop at the spot
/// nearest every painted seam point within reach.
fn with_seam_points(walls: &[Shapes], hints: &[Point]) -> Vec<Shapes> {
    let reach = (SEAM_PAINT_REACH * SEAM_PAINT_REACH) as f64;
    walls
        .iter()
        .map(|shapes| {
            shapes
                .iter()
                .map(|shape| {
                    shape
                        .iter()
                        .map(|c| {
                            let mut c = c.clone();
                            for &h in hints {
                                let n = c.len();
                                let mut best: Option<(usize, Point, f64)> = None;
                                for i in 0..n {
                                    let (a, b) = (c[i], c[(i + 1) % n]);
                                    let (dx, dy) = (f64::from(b.x - a.x), f64::from(b.y - a.y));
                                    let len2 = dx * dx + dy * dy;
                                    if len2 <= 0.0 {
                                        continue;
                                    }
                                    let t = ((f64::from(h.x - a.x) * dx
                                        + f64::from(h.y - a.y) * dy)
                                        / len2)
                                        .clamp(0.0, 1.0);
                                    let p = Point::new(
                                        (f64::from(a.x) + dx * t).round() as i32,
                                        (f64::from(a.y) + dy * t).round() as i32,
                                    );
                                    let d = geom::dist2(p, h) as f64;
                                    if best.is_none_or(|bst| d < bst.2) {
                                        best = Some((i, p, d));
                                    }
                                }
                                if let Some((i, p, d)) = best
                                    && d <= reach
                                    && !c.contains(&p)
                                {
                                    c.insert(i + 1, p);
                                }
                            }
                            c
                        })
                        .collect()
                })
                .collect()
        })
        .collect()
}

/// Where a wall loop starts. Aligned seams take the vertex closest to the
/// island's back, pulled toward corners, concave ones most: a seam there
/// hides in the corner, and the same rule picks the same spot each layer.
fn seam_vertex(cfg: &Config, c: &Contour, target: Point, layer: usize) -> usize {
    let n = c.len();
    match cfg.seam {
        Seam::Back => nearest_vertex(c, Point::new(target.x, target.y.saturating_add(1_000_000))).0,
        Seam::Random => {
            // A fixed hash of the layer, so the output is reproducible.
            let h = (layer as u64 ^ n as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 32;
            (h as usize) % n.max(1)
        }
        Seam::Aligned => {
            // Bounded target: the top edge of the island, not far away, so
            // a corner a little lower can still win.
            let ccw = geom::signed_area2(c) > 0;
            let mut best = (0, f64::MAX);
            for i in 0..n {
                let (a, b, d) = (c[(i + n - 1) % n], c[i], c[(i + 1) % n]);
                let (ux, uy) = (f64::from(b.x - a.x), f64::from(b.y - a.y));
                let (vx, vy) = (f64::from(d.x - b.x), f64::from(d.y - b.y));
                let turn = (ux * vy - uy * vx).atan2(ux * vx + uy * vy);
                // Material is on the left of a CCW loop: a right turn is a
                // concave corner.
                let concave = if ccw { turn < 0.0 } else { turn > 0.0 };
                let sharp = turn.abs() / std::f64::consts::PI;
                let bonus = if sharp < 0.17 {
                    0.0
                } else if concave {
                    SEAM_CONCAVE_PULL * sharp
                } else {
                    SEAM_CONVEX_PULL * sharp
                };
                let score = (geom::dist2(b, target) as f64).sqrt() / geom::SCALE - bonus;
                if score < best.1 {
                    best = (i, score);
                }
            }
            best.0
        }
    }
}

/// A wall loop with its seam ramp: points, height offsets and flow shares.
type Scarf = (Vec<Point>, Vec<f64>, Vec<f64>);

/// Splits a ramped loop by how much it hangs over the layer below, as
/// [`overhang::split`] does for plain walls. `None` when a ramp itself hangs.
fn split_scarf(scarf: Scarf, below: Option<&Below<'_>>) -> Option<Vec<(u8, Scarf)>> {
    let Some(below) = below else {
        return Some(vec![(0, scarf)]);
    };
    let (points, z, flow) = &scarf;
    // The ramps are the stretches printed with less than the full flow.
    let ramp_up = flow.iter().skip(1).take_while(|&&f| f < 1.0).count();
    let ramp_down = flow.iter().rev().take_while(|&&f| f < 1.0).count();
    let end = points.len() - 1;
    let runs_of = |a: usize, b: usize| {
        overhang::split(&points[a..=b], &below.support, to_units(1.0))
            .into_iter()
            .map(|(hang, points)| {
                let n = points.len();
                (hang, (points, vec![0.0; n], vec![1.0; n]))
            })
    };
    let part = |a: usize, b: usize| {
        (
            points[a..=b].to_vec(),
            z[a..=b].to_vec(),
            flow[a..=b].to_vec(),
        )
    };
    let whole_loop = ramp_up >= end;
    let ramps = if whole_loop {
        vec![(0, end)]
    } else {
        vec![(0, ramp_up), (end - ramp_down, end)]
    };
    if ramps
        .iter()
        .any(|&(a, b)| runs_of(a, b).any(|(hang, _)| hang > 50))
    {
        return None;
    }
    if whole_loop {
        return Some(vec![(0, scarf)]);
    }
    let mut out = vec![(0, part(0, ramp_up))];
    out.extend(runs_of(ramp_up, end - ramp_down));
    out.push((0, part(end - ramp_down, end)));
    Some(out)
}

/// Takes `gap` (µm) off the end of a line. Loops too small for it stay whole.
fn clip_end(points: &mut Vec<Point>, gap: f64) {
    let length: f64 = points
        .windows(2)
        .map(|w| (geom::dist2(w[0], w[1]) as f64).sqrt())
        .sum();
    if gap <= 0.0 || length < gap * 10.0 {
        return;
    }
    let mut left = gap;
    while let [.., a, b] = points[..] {
        let len = (geom::dist2(a, b) as f64).sqrt();
        points.pop();
        if len > left {
            let t = left / len;
            let to = |a: i32, b: i32| (f64::from(b) + f64::from(a - b) * t).round() as i32;
            points.push(Point::new(to(a.x, b.x), to(a.y, b.y)));
            return;
        }
        left -= len;
    }
}

/// Builds a progressive scarf seam ramp with complementary start/overlap wedges
/// so total extruded volume over the seam matches a standard closed loop.
fn apply_scarf(points: &[Point], h: f64, scarf: &ScarfSeam) -> Option<Scarf> {
    if points.len() < 4 || points.first() != points.last() {
        return None;
    }
    let n = points.len();
    let mut cum = Vec::with_capacity(n);
    cum.push(0.0f64);
    for w in points.windows(2) {
        let len = (geom::dist2(w[0], w[1]) as f64).sqrt() / geom::SCALE;
        cum.push(cum.last().copied().unwrap_or(0.0) + len);
    }
    let perimeter = *cum.last()?;
    if perimeter < 2.0 {
        return None;
    }
    if scarf.conditional {
        let prev = points[..n - 1]
            .iter()
            .rev()
            .copied()
            .find(|&p| p != points[0])?;
        let next = points[1..].iter().copied().find(|&p| p != points[0])?;
        let (ax, ay) = (
            f64::from(points[0].x - prev.x),
            f64::from(points[0].y - prev.y),
        );
        let (bx, by) = (
            f64::from(next.x - points[0].x),
            f64::from(next.y - points[0].y),
        );
        let denom = ax.hypot(ay) * bx.hypot(by);
        if denom > 1e-6 {
            let cos = ((ax * bx + ay * by) / denom).clamp(-1.0, 1.0);
            // A corner sharper than the threshold already hides the seam.
            let turn = (180.0 - scarf.angle_threshold).max(0.0).to_radians();
            if cos < turn.cos() {
                return None;
            }
        }
    }

    let ramp_len = if scarf.entire_loop {
        perimeter
    } else {
        scarf.length.min(perimeter * 0.5)
    };
    let steps = scarf.steps.max(2);
    let step = ramp_len / steps as f64;
    let s = scarf.start_height.clamp(0.0, 0.5);

    let at_dist = |d: f64| -> Point {
        let d = d.clamp(0.0, perimeter);
        let idx = cum.partition_point(|&c| c < d).clamp(1, n - 1);
        let c0 = cum[idx - 1];
        let c1 = cum[idx];
        let span = c1 - c0;
        let t = if span > 1e-9 { (d - c0) / span } else { 0.0 };
        let (a, b) = (points[idx - 1], points[idx]);
        Point::new(
            (f64::from(a.x) + f64::from(b.x - a.x) * t).round() as i32,
            (f64::from(a.y) + f64::from(b.y - a.y) * t).round() as i32,
        )
    };

    let cap = steps * 2 + n + 2;
    let mut out_pts = Vec::with_capacity(cap);
    let mut out_z = Vec::with_capacity(cap);
    let mut out_flow = Vec::with_capacity(cap);

    // Part 1: Ramp Z up from -h*(1 - s) to 0.0 and flow up from s to 1.0.
    out_pts.push(points[0]);
    out_z.push(-h * (1.0 - s));
    out_flow.push(0.0);
    for i in 1..=steps {
        let t = i as f64 / steps as f64;
        let tm = (i as f64 - 0.5) / steps as f64;
        out_pts.push(at_dist(i as f64 * step));
        out_z.push(-h * (1.0 - s) * (1.0 - t));
        out_flow.push((s + (1.0 - s) * tm) * scarf.flow_ratio);
    }

    // Part 2: Full-height, full-flow middle of the loop.
    if !scarf.entire_loop {
        for (idx, &p) in points.iter().enumerate().take(n - 1).skip(1) {
            if cum[idx] > ramp_len + 1e-4 {
                out_pts.push(p);
                out_z.push(0.0);
                out_flow.push(1.0);
            }
        }
        out_pts.push(points[0]);
        out_z.push(0.0);
        out_flow.push(1.0);
    }

    // Part 3: Complementary closing overlap tail at full Z (ramps flow down to 0.0).
    for i in 1..=steps {
        let tm = (i as f64 - 0.5) / steps as f64;
        out_pts.push(at_dist(i as f64 * step));
        out_z.push(0.0);
        out_flow.push((1.0 - s) * (1.0 - tm) * scarf.flow_ratio);
    }

    Some((out_pts, out_z, out_flow))
}

/// How many mm closer a fully folded corner counts for the aligned seam.
const SEAM_CONCAVE_PULL: f64 = 12.0;
const SEAM_CONVEX_PULL: f64 = 5.0;

fn nearest_vertex(c: &Contour, p: Point) -> (usize, i64) {
    c.iter()
        .enumerate()
        .map(|(i, &v)| (i, geom::dist2(v, p)))
        .min_by_key(|&(_, d)| d)
        .unwrap_or((0, i64::MAX))
}

/// True when the straight move from `a` to `b` stays inside `area`: it
/// crosses no border and its middle is inside.
fn point_inside_travel(area: &[Shape], a: Point, b: Point) -> bool {
    if area.is_empty() {
        return false;
    }
    let mid = Point::new(a.x / 2 + b.x / 2, a.y / 2 + b.y / 2);
    if !contains(area, mid) {
        return false;
    }
    for c in area.iter().flatten() {
        let n = c.len();
        for i in 0..n {
            if crosses(a, b, c[i], c[(i + 1) % n]) {
                return false;
            }
        }
    }
    true
}

fn orient(a: Point, b: Point, c: Point) -> i64 {
    let v =
        i64::from(b.x - a.x) * i64::from(c.y - a.y) - i64::from(b.y - a.y) * i64::from(c.x - a.x);
    v.signum()
}

/// The segments cross properly (touching does not count).
fn crosses(a: Point, b: Point, c: Point, d: Point) -> bool {
    let (o1, o2) = (orient(a, b, c), orient(a, b, d));
    let (o3, o4) = (orient(c, d, a), orient(c, d, b));
    o1 * o2 < 0 && o3 * o4 < 0
}

/// Even-odd point in shapes.
fn contains(area: &[Shape], p: Point) -> bool {
    let mut inside = false;
    for c in area.iter().flatten() {
        let n = c.len();
        for i in 0..n {
            let (a, b) = (c[i], c[(i + 1) % n]);
            if (a.y > p.y) != (b.y > p.y) {
                let t = f64::from(p.y - a.y) / f64::from(b.y - a.y);
                let x = f64::from(a.x) + t * f64::from(b.x - a.x);
                if f64::from(p.x) < x {
                    inside = !inside;
                }
            }
        }
    }
    inside
}

/// Smooth vase spiral (`spiral_mode_smooth`): along each loop the nozzle
/// slides from the loop below to the loop's own outline, so the spiral has
/// no step where the layers meet. Points never move more than the setting.
pub fn smooth_spiral(cfg: &Config, layers: &mut [LayerPaths]) {
    let Some(max) = cfg.spiral_smooth.filter(|_| cfg.spiral) else {
        return;
    };
    let max2 = (max * geom::SCALE).powi(2);
    let climbs = |p: &Path| matches!(p.role, Role::OuterWall | Role::OverhangWall);
    let mut below: Vec<Point> = Vec::new();
    for lp in layers.iter_mut() {
        let own: Vec<Point> = lp
            .paths
            .iter()
            .filter(|p| climbs(p))
            .flat_map(|p| p.points.iter().copied())
            .collect();
        if crate::gcode::spirals(cfg, lp.index) && below.len() > 1 {
            for path in lp.paths.iter_mut().filter(|p| climbs(p)) {
                let total: f64 = path
                    .points
                    .windows(2)
                    .map(|w| (geom::dist2(w[0], w[1]) as f64).sqrt())
                    .sum();
                if total <= 0.0 {
                    continue;
                }
                let mut walked = 0.0;
                let mut prev = path.points[0];
                for p in &mut path.points {
                    walked += (geom::dist2(prev, *p) as f64).sqrt();
                    prev = *p;
                    let q = nearest_on(&below, *p);
                    if geom::dist2(q, *p) as f64 > max2 {
                        continue;
                    }
                    let t = walked / total;
                    *p = Point::new(
                        q.x + ((f64::from(p.x - q.x)) * t).round() as i32,
                        q.y + ((f64::from(p.y - q.y)) * t).round() as i32,
                    );
                }
            }
        }
        below = own;
    }
}

/// The point of the polyline `line` nearest to `p`.
fn nearest_on(line: &[Point], p: Point) -> Point {
    let mut best = (i64::MAX, line[0]);
    for w in line.windows(2) {
        let (a, b) = (w[0], w[1]);
        let (dx, dy) = (f64::from(b.x - a.x), f64::from(b.y - a.y));
        let len2 = dx * dx + dy * dy;
        let t = if len2 > 0.0 {
            ((f64::from(p.x - a.x) * dx + f64::from(p.y - a.y) * dy) / len2).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let q = Point::new(a.x + (dx * t).round() as i32, a.y + (dy * t).round() as i32);
        let d = geom::dist2(p, q);
        if d < best.0 {
            best = (d, q);
        }
    }
    best.1
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::rect;
    use crate::regions;
    use crate::slicer::{plan_layers, slice_mesh};
    use crate::testing::{config, cube};

    #[test]
    fn orders_walls_then_infill() {
        let cfg = config();
        let mesh = cube(50.0, 50.0, 20.0, 5.0);
        let layers = plan_layers(&cfg, 5.0);
        let slices = slice_mesh(&mesh, &layers, 12);
        let reg = regions::build(&cfg, &layers, &slices);
        let paths = plan(&cfg, &layers, &reg, &slices, &[]);
        let mid = &paths[12].paths;
        assert_eq!(mid[0].role, Role::InnerWall);
        assert_eq!(mid[1].role, Role::OuterWall);
        assert!(mid[2..].iter().all(|p| p.role == Role::SparseInfill));
        // Walls are closed loops starting at the back of the part.
        // They stop a tenth of the nozzle short of closing (the profile's seam gap).
        let (first, last) = (mid[1].points[0], *mid[1].points.last().unwrap());
        assert!(((geom::dist2(first, last) as f64).sqrt() - 40.0).abs() <= 1.0);
        assert!(geom::to_mm(mid[1].points[0].y) > 69.0);
        // The first layer is all bottom skin inside its walls.
        assert!(
            paths[0].paths[2..]
                .iter()
                .all(|p| p.role == Role::BottomSurface)
        );
    }

    #[test]
    fn travel_inside_check() {
        let area = vec![rect(0.0, 0.0, 10.0, 10.0)];
        let p = geom::point_mm;
        assert!(point_inside_travel(&area, p(1.0, 1.0), p(9.0, 9.0)));
        assert!(!point_inside_travel(&area, p(1.0, 1.0), p(12.0, 1.0)));
        // A U shape: going across the gap leaves the part.
        let u = vec![vec![vec![
            p(0.0, 0.0),
            p(10.0, 0.0),
            p(10.0, 10.0),
            p(7.0, 10.0),
            p(7.0, 3.0),
            p(3.0, 3.0),
            p(3.0, 10.0),
            p(0.0, 10.0),
        ]]];
        assert!(!point_inside_travel(&u, p(1.0, 9.0), p(9.0, 9.0)));
    }

    #[test]
    fn a_narrow_top_is_printed_along_its_length() {
        let turned = |w: f64, l: f64, deg: f64| -> Shape {
            let (sin, cos) = deg.to_radians().sin_cos();
            let p = |x: f64, y: f64| geom::point_mm(x * cos - y * sin, x * sin + y * cos);
            vec![vec![p(0.0, 0.0), p(l, 0.0), p(l, w), p(0.0, w)]]
        };
        for deg in [0.0, 30.0, 90.0] {
            let angle = strip_angle(&turned(2.0, 24.0, deg)).expect("a strip");
            assert!(
                (angle - deg)
                    .rem_euclid(180.0)
                    .min((deg - angle).rem_euclid(180.0))
                    < 0.1
            );
        }
        // Wide, or about square: the lines stay as they are.
        assert!(strip_angle(&turned(8.0, 60.0, 0.0)).is_none());
        assert!(strip_angle(&turned(2.0, 4.0, 0.0)).is_none());

        // The edge of a plate 4 mm thick: a few long lines, not many short ones.
        let mut cfg = config();
        cfg.wall_loops = 2;
        let layers = plan_layers(&cfg, 5.0);
        let mut thin = brixell_mesh::Transform::IDENTITY;
        thin.m[1][1] = 0.1;
        let slices = slice_mesh(&cube(50.0, 50.0, 40.0, 5.0).transformed(&thin), &layers, 12);
        let reg = regions::build(&cfg, &layers, &slices);
        let paths = plan(&cfg, &layers, &reg, &slices, &[]);
        let top: Vec<&Path> = (paths.last().unwrap().paths.iter())
            .filter(|p| p.role == Role::TopSurface)
            .collect();
        assert!(!top.is_empty() && top.len() <= 2, "{}", top.len());
    }

    #[test]
    fn staggered_seams_leave_the_visible_wall_right_after_its_neighbour() {
        let mut cfg = config();
        cfg.wall_loops = 4;
        cfg.staggered_seams = true;
        let layers = plan_layers(&cfg, 5.0);
        let slices = slice_mesh(&cube(50.0, 50.0, 20.0, 5.0), &layers, 12);
        let reg = regions::build(&cfg, &layers, &slices);
        let paths = plan(&cfg, &layers, &reg, &slices, &[]);
        let mid = &paths[12].paths;
        let k = (mid.iter().position(|p| p.role == Role::OuterWall)).unwrap();
        let gap = |a: &Path, b: &Path| {
            (geom::dist2(*a.points.last().unwrap(), b.points[0]) as f64).sqrt() / geom::SCALE
        };
        assert!(gap(&mid[k - 1], &mid[k]) < cfg.retract_min_travel);
        // The ones further in still start elsewhere.
        assert!(gap(&mid[k - 2], &mid[k - 1]) > 1.0);
    }

    #[test]
    fn a_ramped_seam_keeps_overhangs_slow() {
        let mut cfg = config();
        let ball = brixell_mesh::Primitive::Sphere.mesh(20.0);
        let mut t = brixell_mesh::Transform::IDENTITY;
        (t.m[0][3], t.m[1][3]) = (130.0, 130.0);
        t.m[2][3] = -ball.bounds().unwrap().min.z;
        let layers = plan_layers(&cfg, 20.0);
        let slices = slice_mesh(&ball.transformed(&t), &layers, 12);
        let reg = regions::build(&cfg, &layers, &slices);
        let mut hanging = |scarf| {
            cfg.scarf = scarf;
            let paths = plan(&cfg, &layers, &reg, &slices, &[]);
            let mm: f64 = paths
                .iter()
                .flat_map(|l| &l.paths)
                .filter(|p| p.role == Role::OverhangWall)
                .flat_map(|p| p.points.windows(2))
                .map(|w| (geom::dist2(w[0], w[1]) as f64).sqrt() / geom::SCALE)
                .sum();
            let ramped = paths.iter().flat_map(|l| &l.paths);
            let ramps = ramped.filter(|p| p.scarf_z.iter().any(|&z| z < 0.0));
            (mm, ramps.count())
        };
        let (plain, none) = hanging(None);
        let (ramped, some) = hanging(Some(ScarfSeam {
            kind: ScarfType::ContourAndHole,
            conditional: false,
            entire_loop: false,
            inner_walls: true,
            length: 10.0,
            start_height: 0.1,
            steps: 10,
            speed: 0.0,
            angle_threshold: 155.0,
            overhang_threshold: 0.4,
            flow_ratio: 1.0,
        }));
        assert!(none == 0 && some > 50, "{some} ramps");
        assert!(plain > 100.0, "the ball hangs: {plain} mm");
        assert!((ramped - plain).abs() < plain * 0.05, "{ramped} vs {plain}");
    }

    #[test]
    fn scarf_seam_ramps_smooth_cylinder_and_skips_sharp_corners() {
        use crate::BrixellEngine;
        use brixell_core::engine::{CancelToken, PlacedObject, SliceJob};
        use brixell_mesh::{Primitive, Transform};
        use serde_json::{Map, Value};
        use std::path::Path;

        let profile = |kind: &str, name: &str| -> Map<String, Value> {
            let path = Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../resources/profiles/anycubic-kobra-4")
                .join(kind)
                .join(format!("{name}.json"));
            serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
        };

        let dir = tempfile::tempdir().unwrap();
        let make_job = |mesh: brixell_mesh::Mesh, scarf: &str, conditional: &str| {
            let mut process = profile("process", "0.20mm Standard @Anycubic Kobra 4 0.4 nozzle");
            process.insert("seam_slope_type".into(), Value::String(scarf.into()));
            process.insert(
                "seam_slope_conditional".into(),
                Value::String(conditional.into()),
            );
            SliceJob {
                objects: vec![PlacedObject {
                    name: "part".into(),
                    mesh,
                    filament: 1,
                    extras: Default::default(),
                }],
                machine: profile("machine", "Anycubic Kobra 4 0.4 nozzle"),
                process,
                filaments: vec![profile(
                    "filament",
                    "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle",
                )],
                work_dir: dir.path().to_owned(),
                plate: Default::default(),
            }
        };

        // Centered cylinder (smooth perimeter): scarf applies and conserves volume within ±2%.
        let mut t = Transform::IDENTITY;
        t.m[0][3] = 130.0;
        t.m[1][3] = 130.0;
        let cyl = Primitive::Cylinder.mesh(20.0).transformed(&t);
        let b = cyl.bounds().unwrap();
        let mut lift = Transform::IDENTITY;
        lift.m[2][3] = -b.min.z;
        let cyl = cyl.transformed(&lift);

        let engine = BrixellEngine::new();
        let (plain_g, plain_s) = engine
            .slice_to_string(&make_job(cyl.clone(), "none", "1"), &CancelToken::default())
            .unwrap();
        let (scarf_g, scarf_s) = engine
            .slice_to_string(&make_job(cyl, "contour", "1"), &CancelToken::default())
            .unwrap();
        let diff_pct = ((scarf_s.grams - plain_s.grams) / plain_s.grams).abs() * 100.0;
        assert!(
            diff_pct < 2.0,
            "scarf volume diverged by {diff_pct:.2}% ({} vs {})",
            scarf_s.grams,
            plain_s.grams
        );
        // Verify progressive Z ramp moves exist inside upper layers' outer wall.
        let mid_plain = plain_g.split(";LAYER_CHANGE").nth(15).unwrap();
        let mid_scarf = scarf_g.split(";LAYER_CHANGE").nth(15).unwrap();
        let count_z_extrude = |s: &str| {
            s.lines()
                .filter(|l| l.starts_with("G1 X") && l.contains(" Z") && l.contains(" E"))
                .count()
        };
        assert_eq!(count_z_extrude(mid_plain), 0);
        assert!(
            count_z_extrude(mid_scarf) >= 5,
            "expected scarf Z ramp moves"
        );

        // Sharp cube: conditional skips 90° corners; unconditional applies scarf.
        let cube = crate::testing::cube(120.0, 120.0, 20.0, 10.0);
        let (cube_cond, _) = engine
            .slice_to_string(
                &make_job(cube.clone(), "contour", "1"),
                &CancelToken::default(),
            )
            .unwrap();
        let (cube_uncond, _) = engine
            .slice_to_string(&make_job(cube, "contour", "0"), &CancelToken::default())
            .unwrap();
        assert_eq!(
            count_z_extrude(cube_cond.split(";LAYER_CHANGE").nth(15).unwrap()),
            0
        );
        assert!(count_z_extrude(cube_uncond.split(";LAYER_CHANGE").nth(15).unwrap()) >= 5);
    }
}
