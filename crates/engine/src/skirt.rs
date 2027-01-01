//! Skirt and brim: loops around the first layer that prime the nozzle
//! (skirt) or hold the part down (brim).

use crate::config::{Brim, Config};
use crate::curves;
use crate::geom::{self, Contour, Point, Shape, Shapes, to_units};
use crate::regions::{LayerRegions, Widths};
use crate::toolpath::{Path, Role};
use brixell_core::engine::BrimEar;

/// Object number for lines that belong to no object (the skirt).
pub const NO_OBJECT: usize = usize::MAX;

/// Outline of each first-layer island, with its object.
fn outlines(cfg: &Config, first: &LayerRegions) -> Vec<(Shapes, usize)> {
    let w = Widths::for_layer(cfg, 0);
    first
        .islands
        .iter()
        .filter_map(|isl| {
            let outer = isl.walls.first()?;
            Some((geom::offset(outer, to_units(w.outer / 2.0)), isl.object))
        })
        .collect()
}

/// How tall a part is for its footprint decides the automatic brim: over
/// three times the side of a square of the same area. A Benchy (2.5) gets
/// none, as in Orca; a 10 × 10 × 40 mm pillar (4) gets one.
fn wants_auto_brim(height: f64, area: f64) -> bool {
    area > 0.0 && height / area.sqrt() > 3.0
}

/// Brim loops for the first layer, innermost first, so each loop presses
/// against the one before.
pub fn brim(cfg: &Config, first: &LayerRegions, object_heights: &[f64]) -> Vec<Path> {
    let by_hand =
        |object: usize| -> &[BrimEar] { cfg.brim_ears.get(object).map_or(&[], Vec::as_slice) };
    if (cfg.brim == Brim::None || cfg.brim_width <= 0.0) && cfg.brim_ears.iter().all(Vec::is_empty)
    {
        return Vec::new();
    }
    let w = Widths::for_layer(cfg, 0).outer;
    let spacing = Config::spacing(w, cfg.first_layer_height);
    let loops_in = |width: f64| (width / spacing).floor().max(1.0) as usize;
    let mut out = Vec::new();
    let all = outlines(cfg, first);
    // The automatic brim looks at each object's whole footprint: a small
    // island inside a big part is held by the rest.
    let mut footprint: Vec<f64> = Vec::new();
    for (outline, object) in &all {
        if footprint.len() <= *object {
            footprint.resize(object + 1, 0.0);
        }
        footprint[*object] += geom::area_mm2(outline);
    }
    // Room the lines of one object can use: the bed, less the other objects
    // and the brims already laid around them.
    let bed = geom::rect(
        cfg.bed_min.0 + w / 2.0,
        cfg.bed_min.1 + w / 2.0,
        cfg.bed_max.0 - w / 2.0,
        cfg.bed_max.1 - w / 2.0,
    );
    let mut laid: Shapes = Vec::new();
    for (object, &area) in footprint.iter().enumerate() {
        let of = |mine: bool| -> Shapes {
            all.iter()
                .filter(|(_, o)| (*o == object) == mine)
                .flat_map(|(s, _)| s.iter().cloned())
                .collect()
        };
        let mut outline = of(true);
        if outline.is_empty() {
            continue;
        }
        let height = object_heights.get(object).copied().unwrap_or(0.0);
        let (outer, inner) = match cfg.brim {
            Brim::Outer => (true, false),
            Brim::Inner => (false, true),
            Brim::Both => (true, true),
            Brim::Auto => (wants_auto_brim(height, area), false),
            Brim::None | Brim::Ears => (false, false),
        };
        // Islands closer than the brim is wide share its loops.
        outline = geom::union_all(&outline);
        let placed = by_hand(object);
        let ears: Vec<BrimEar> = if !placed.is_empty() {
            placed.to_vec()
        } else if cfg.brim == Brim::Ears && cfg.brim_width > 0.0 {
            sharp_corners(&outline, cfg.brim_ears_angle, cfg.brim_ears_detection)
                .into_iter()
                .map(|p| BrimEar {
                    x: f64::from(p.x) / geom::SCALE,
                    y: f64::from(p.y) / geom::SCALE,
                    radius: cfg.brim_width,
                })
                .collect()
        } else if outer || inner {
            Vec::new()
        } else {
            continue;
        };
        let eared = !ears.is_empty();
        if !eared && !outer && !inner {
            continue;
        }
        let holes: Shapes = outline
            .iter()
            .flat_map(|s| &s[1..])
            .map(|h| vec![h.iter().rev().copied().collect::<Contour>()])
            .collect();
        let others = geom::offset_round(&of(false), to_units(cfg.brim_gap + w / 2.0) - 1);
        let taken = geom::union(&laid, &others);
        let room = geom::difference(std::slice::from_ref(&bed), &taken);
        // The loop `k` lines away from the outline.
        let around = |k: usize| {
            let d = cfg.brim_gap + w / 2.0 + spacing * k as f64;
            // Two loops that would run into each other become one.
            let half = to_units(spacing / 2.0);
            geom::offset(&geom::offset_round(&outline, to_units(d) + half), -half)
        };
        if eared {
            let discs: Shapes = ears.iter().map(|e| disc(e, w / 2.0)).collect();
            let widest = ears.iter().map(|e| e.radius).fold(0.0, f64::max);
            let rings: Vec<Shapes> = (0..loops_in(widest)).map(around).collect();
            // One ear after the other, back and forth, so the nozzle only
            // travels from ear to ear.
            for ear in geom::union_all(&discs) {
                let inside = geom::intersect(std::slice::from_ref(&ear), &room);
                let from = out.len();
                for ring in &rings {
                    for contour in ring.iter().flatten() {
                        lay(contour, &inside, w, object, &mut out);
                    }
                }
                let mut ear_lines = out.split_off(from);
                ear_lines.retain(|p| path_length(&p.points) > w);
                let mut at: Option<Point> = None;
                for mut line in ear_lines {
                    if let (Some(at), Some(&a), Some(&b)) =
                        (at, line.points.first(), line.points.last())
                        && geom::dist2(at, b) < geom::dist2(at, a)
                    {
                        line.points.reverse();
                    }
                    at = line.points.last().copied();
                    out.push(line);
                }
            }
            laid = geom::union(&laid, &geom::offset_round(&discs, to_units(spacing)));
            continue;
        }
        let mut last = Vec::new();
        for k in 0..loops_in(cfg.brim_width) {
            let grown = around(k);
            for shape in &grown {
                if outer {
                    lay(&shape[0], &room, w, object, &mut out);
                }
                if inner {
                    // Inside the holes, moving away from their edge.
                    for hole in &shape[1..] {
                        let turned = vec![hole.iter().rev().copied().collect::<Contour>()];
                        if !geom::intersect(&[turned], &holes).is_empty() {
                            lay(hole, &room, w, object, &mut out);
                        }
                    }
                }
            }
            last = grown;
        }
        if outer {
            laid = geom::union(&laid, &geom::offset_round(&last, to_units(spacing)));
        }
    }
    out
}

/// The round area of an ear the middle of its lines can use.
fn disc(e: &BrimEar, inset: f64) -> Shape {
    const SIDES: usize = 48;
    let r = (e.radius - inset).max(inset);
    let ring = (0..SIDES).map(|i| {
        let a = std::f64::consts::TAU * i as f64 / SIDES as f64;
        geom::point_mm(e.x + r * a.cos(), e.y + r * a.sin())
    });
    vec![ring.collect()]
}

/// Corners pointing outwards that are sharper than `most` degrees. Each is
/// judged by where the outline is `reach` mm before and after it, so a small
/// rounding is still one corner.
fn sharp_corners(outline: &Shapes, most: f64, reach: f64) -> Vec<Point> {
    let reach = reach.max(0.05) * geom::SCALE;
    let mut out = Vec::new();
    // Holes have no outside to stick to.
    for c in outline.iter().filter_map(|s| s.first()) {
        let n = c.len();
        let walk = |from: usize, step: usize| -> (f64, f64) {
            let (mut left, mut i) = (reach, from);
            for _ in 0..n {
                let next = (i + step) % n;
                let (a, b) = (c[i], c[next]);
                let (dx, dy) = (f64::from(b.x - a.x), f64::from(b.y - a.y));
                let len = dx.hypot(dy);
                if len >= left && len > 0.0 {
                    let t = left / len;
                    return (f64::from(a.x) + dx * t, f64::from(a.y) + dy * t);
                }
                left -= len;
                i = next;
            }
            (f64::from(c[from].x), f64::from(c[from].y))
        };
        let mut found: Vec<(f64, Point)> = (0..n)
            .filter_map(|i| {
                let (x, y) = (f64::from(c[i].x), f64::from(c[i].y));
                let (a, b) = (walk(i, n - 1), walk(i, 1));
                let (ux, uy, vx, vy) = (a.0 - x, a.1 - y, b.0 - x, b.1 - y);
                // Outlines go round counter-clockwise: a left turn sticks out.
                let out = ux * vy - uy * vx < 0.0;
                let angle =
                    (ux * vx + uy * vy) / (ux.hypot(uy) * vx.hypot(vy)).max(f64::MIN_POSITIVE);
                let angle = angle.clamp(-1.0, 1.0).acos().to_degrees();
                (out && angle < most).then_some((angle, c[i]))
            })
            .collect();
        // Of the points of one rounding, the sharpest.
        found.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut kept: Vec<Point> = Vec::new();
        for (_, p) in found {
            if kept
                .iter()
                .all(|&q| geom::dist2(p, q) as f64 > 4.0 * reach * reach)
            {
                kept.push(p);
            }
        }
        out.extend(kept);
    }
    out
}

/// The plate the brim covers. Supports stand on it instead of going through.
pub fn covered(brim: &[Path]) -> Shapes {
    let mut out: Shapes = Vec::new();
    for p in brim {
        let half = p.width * geom::SCALE / 2.0;
        for s in p.points.windows(2) {
            let (dx, dy) = (f64::from(s[1].x - s[0].x), f64::from(s[1].y - s[0].y));
            let len = dx.hypot(dy);
            if len <= 0.0 {
                continue;
            }
            let (ux, uy) = (dx / len * half, dy / len * half);
            let at = |q: Point, along: f64, side: f64| {
                Point::new(
                    (f64::from(q.x) + ux * along - uy * side).round() as i32,
                    (f64::from(q.y) + uy * along + ux * side).round() as i32,
                )
            };
            out.push(vec![vec![
                at(s[0], -1.0, -1.0),
                at(s[1], 1.0, -1.0),
                at(s[1], 1.0, 1.0),
                at(s[0], -1.0, 1.0),
            ]]);
        }
    }
    geom::union_all(&out)
}

/// Adds a brim loop, or what is left of it inside `room`.
fn lay(contour: &Contour, room: &Shapes, w: f64, object: usize, out: &mut Vec<Path>) {
    let closed = loop_path(contour.clone(), Role::Brim, w, object);
    let cut = curves::clip(
        std::slice::from_ref(&closed.points),
        room,
        geom::SCALE,
        0,
        true,
    );
    let mut pieces: Vec<Vec<Point>> = cut
        .lines
        .iter()
        .zip(cut.inner)
        .map(|(l, mid)| [vec![l.a], mid, vec![l.b]].concat())
        .collect();
    // The loop's own start is no reason to stop there.
    if pieces.len() > 1 && pieces[0].first() == pieces[pieces.len() - 1].last() {
        let mut tail = pieces.pop().unwrap_or_default();
        tail.extend(pieces[0].drain(1..));
        pieces[0] = tail;
    }
    out.extend(pieces.into_iter().map(|points| Path {
        points,
        ..closed.clone()
    }));
}

/// Skirt loops around everything on the first layer (and the brim), or
/// around each object, outermost first, at `skirt_distance`.
pub fn skirt(cfg: &Config, first: &LayerRegions, brim: &[Path]) -> Vec<Path> {
    if cfg.skirt_loops == 0 && cfg.min_skirt_length <= 0.0 {
        return Vec::new();
    }
    let w = Widths::for_layer(cfg, 0).outer;
    let all = outlines(cfg, first);
    let groups: Vec<Option<usize>> = if cfg.skirt_per_object {
        let mut objects: Vec<usize> = all.iter().map(|(_, o)| *o).collect();
        objects.sort_unstable();
        objects.dedup();
        objects.into_iter().map(Some).collect()
    } else {
        vec![None]
    };
    let mut out = Vec::new();
    for group in groups {
        let mine = |o: usize| group.is_none_or(|g| g == o);
        let points = all
            .iter()
            .filter(|(_, o)| mine(*o))
            .flat_map(|(s, _)| s.iter().flat_map(|shape| shape.iter().next()))
            .flatten()
            .copied()
            .chain(
                brim.iter()
                    .filter(|p| mine(p.object))
                    .flat_map(|p| p.points.iter().copied()),
            );
        let hull = geom::convex_hull(points);
        if hull.len() < 3 {
            continue;
        }
        let has_brim = brim.iter().any(|p| mine(p.object));
        out.extend(loops_around(cfg, &hull, w, has_brim));
    }
    out
}

/// Skirt loops around one hull, outermost first, each starting at the
/// skirt start angle.
fn loops_around(cfg: &Config, hull: &Contour, w: f64, has_brim: bool) -> Vec<Path> {
    let spacing = Config::spacing(w, cfg.first_layer_height);
    let base = cfg.skirt_distance + w / 2.0 - if has_brim { w / 2.0 } else { 0.0 };
    let mut out = Vec::new();
    let mut length = 0.0;
    let mut k = 0;
    while k < cfg.skirt_loops.max(1) || (length < cfg.min_skirt_length && k < 50) {
        let d = base + spacing * k as f64;
        for shape in geom::offset_round(&[vec![hull.clone()]], to_units(d)) {
            let contour = start_at_angle(shape[0].clone(), cfg.skirt_start_angle);
            let p = loop_path(contour, Role::Skirt, w, NO_OBJECT);
            length += path_length(&p.points);
            out.push(p);
        }
        k += 1;
    }
    out.reverse();
    out
}

/// `c` turned so it starts at the point closest to `angle` degrees around
/// its middle.
fn start_at_angle(mut c: Contour, angle: f64) -> Contour {
    if c.is_empty() {
        return c;
    }
    let k = c.len() as f64;
    let (sx, sy) = c.iter().fold((0.0, 0.0), |(x, y), p| {
        (x + f64::from(p.x), y + f64::from(p.y))
    });
    let (cx, cy) = (sx / k, sy / k);
    let want = angle.to_radians();
    let off = |p: &Point| {
        let a = (f64::from(p.y) - cy).atan2(f64::from(p.x) - cx);
        let d = (a - want).rem_euclid(std::f64::consts::TAU);
        d.min(std::f64::consts::TAU - d)
    };
    if let Some(i) = (0..c.len()).min_by(|&a, &b| off(&c[a]).total_cmp(&off(&c[b]))) {
        c.rotate_left(i);
    }
    c
}

fn loop_path(mut contour: Contour, role: Role, width: f64, object: usize) -> Path {
    if let Some(&first) = contour.first() {
        contour.push(first);
    }
    Path {
        role,
        width,
        points: contour,
        overhang: 0,
        widths: Vec::new(),
        object,
        travel_inside: false,
        tool: None,
        region: Default::default(),
        scarf_z: Vec::new(),
        scarf_flow: Vec::new(),
    }
}

fn path_length(points: &[Point]) -> f64 {
    points
        .windows(2)
        .map(|w| (geom::dist2(w[0], w[1]) as f64).sqrt() / geom::SCALE)
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::regions::build;
    use crate::slicer::{plan_layers, slice_mesh};
    use crate::testing::{config, cube};

    fn first_layer(cfg: &Config) -> LayerRegions {
        let mesh = cube(20.0, 20.0, 20.0, 5.0);
        let layers = plan_layers(cfg, 5.0);
        let slices = slice_mesh(&mesh, &layers, 12);
        build(cfg, &layers, &slices).remove(0)
    }

    #[test]
    fn brim_loops_fill_the_brim_width() {
        let mut cfg = config();
        cfg.brim = Brim::Outer;
        cfg.brim_width = 3.0;
        let first = first_layer(&cfg);
        let b = brim(&cfg, &first, &[5.0]);
        let w = Widths::for_layer(&cfg, 0).outer;
        let expected = (3.0 / Config::spacing(w, cfg.first_layer_height)).floor() as usize;
        assert_eq!(b.len(), expected);
        // What it covers is the ring around the cube, corners included.
        let ring = geom::area_mm2(&covered(&b));
        let wide = 20.0 + 2.0 * expected as f64 * Config::spacing(w, cfg.first_layer_height);
        assert!((ring - (wide * wide - 400.0)).abs() < 15.0, "{ring} {wide}");
        // Innermost first, each one longer.
        assert!(path_length(&b[0].points) < path_length(&b[1].points));
        assert!(path_length(&b[0].points) > 80.0);
    }

    #[test]
    fn ears_hold_the_sharp_corners_only() {
        let mut cfg = config();
        cfg.brim = Brim::Ears;
        cfg.brim_width = 4.0;
        let first = first_layer(&cfg);
        let b = brim(&cfg, &first, &[5.0]);
        let area = covered(&b);
        assert_eq!(area.len(), 4, "one on each corner of the cube");
        // Three quarters of a disc each.
        let each = geom::area_mm2(&area) / 4.0;
        assert!((28.0..40.0).contains(&each), "{each}");
        // Nothing along the sides.
        assert!(!crosses(&b, (28.0, 32.0), (0.0, 60.0)));
        // A round part has no corners.
        let ring: Vec<Point> = (0..120)
            .map(|i| {
                let a = f64::from(i).to_radians() * 3.0;
                geom::point_mm(50.0 + 10.0 * a.cos(), 50.0 + 10.0 * a.sin())
            })
            .collect();
        assert!(sharp_corners(&vec![vec![ring]], 125.0, 1.0).is_empty());
    }

    #[test]
    fn ears_put_by_hand_replace_the_brim_of_their_object() {
        let mut cfg = config();
        cfg.brim = Brim::Outer;
        cfg.brim_width = 3.0;
        cfg.brim_ears = vec![
            vec![BrimEar {
                x: 20.0,
                y: 10.0,
                radius: 6.0,
            }],
            Vec::new(),
        ];
        let first = first_of(
            &cfg,
            &[(0.0, 0.0, 20.0, 20.0, 0), (60.0, 0.0, 80.0, 20.0, 1)],
        );
        let b = brim(&cfg, &first, &[5.0, 5.0]);
        let (ear, full): (Vec<Path>, Vec<Path>) = b.into_iter().partition(|p| p.object == 0);
        assert!(crosses(&ear, (21.0, 25.0), (9.0, 11.0)));
        assert!(!crosses(&ear, (-9.0, 30.0), (20.5, 30.0)));
        assert!(crosses(&full, (60.0, 80.0), (20.5, 23.0)));
        // Without any brim of its own, an object keeps the ears.
        cfg.brim = Brim::None;
        let b = brim(&cfg, &first, &[5.0, 5.0]);
        assert!(!b.is_empty() && b.iter().all(|p| p.object == 0));
    }

    /// First layer of what `meshes` make, each its own object.
    fn first_of(cfg: &Config, islands: &[(f64, f64, f64, f64, usize)]) -> LayerRegions {
        let mut first = first_layer(cfg);
        let one = first.islands.remove(0);
        first.islands = islands
            .iter()
            .map(|&(x0, y0, x1, y1, object)| {
                let mut isl = one.clone();
                isl.walls = vec![vec![geom::rect(x0, y0, x1, y1)]];
                isl.object = object;
                isl
            })
            .collect();
        first
    }

    fn crosses(paths: &[Path], x: (f64, f64), y: (f64, f64)) -> bool {
        let shape = [geom::rect(x.0, y.0, x.1, y.1)];
        let lines: Vec<_> = paths.iter().map(|p| p.points.clone()).collect();
        !curves::clip(&lines, &shape, 1.0, 0, true).lines.is_empty()
    }

    #[test]
    fn brims_stay_off_other_feet_and_parts() {
        let mut cfg = config();
        cfg.brim = Brim::Outer;
        cfg.brim_width = 8.0;
        for other in [0, 1] {
            let first = first_of(
                &cfg,
                &[(50.0, 50.0, 60.0, 60.0, 0), (64.0, 50.0, 74.0, 60.0, other)],
            );
            let b = brim(&cfg, &first, &[70.0, 70.0]);
            assert!(!crosses(&b, (50.0, 60.0), (50.0, 60.0)), "{other}");
            assert!(!crosses(&b, (64.0, 74.0), (50.0, 60.0)), "{other}");
            // And no line of one lies on a line of the other.
            for (i, a) in b.iter().enumerate() {
                for c in &b[i + 1..] {
                    for p in &a.points {
                        assert!(
                            c.points.iter().all(|q| geom::dist2(*p, *q) > 200 * 200),
                            "{other}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn a_brim_stops_at_the_edge_of_the_bed() {
        let mut cfg = config();
        cfg.brim = Brim::Outer;
        cfg.brim_width = 8.0;
        let first = first_of(&cfg, &[(2.0, 50.0, 12.0, 60.0, 0)]);
        let b = brim(&cfg, &first, &[70.0]);
        assert!(b.iter().flat_map(|p| &p.points).all(|p| p.x >= 0));
        // The other sides keep the whole width.
        assert!(
            b.iter()
                .flat_map(|p| &p.points)
                .any(|p| p.x > to_units(19.0))
        );
    }

    #[test]
    fn auto_brim_skips_squat_parts() {
        let cfg = config();
        let first = first_layer(&cfg);
        assert!(brim(&cfg, &first, &[5.0]).is_empty());
        assert!(!brim(&cfg, &first, &[70.0]).is_empty());
    }

    #[test]
    fn skirt_goes_around_at_its_distance() {
        let mut cfg = config();
        cfg.skirt_loops = 2;
        cfg.skirt_distance = 3.0;
        let first = first_layer(&cfg);
        let s = skirt(&cfg, &first, &[]);
        assert_eq!(s.len(), 2);
        // Outermost first; the inner one is about 2 × (10 + 3) mm across.
        let inner = &s[1];
        let xs: Vec<f64> = inner.points.iter().map(|p| geom::to_mm(p.x)).collect();
        let span = xs.iter().copied().fold(f64::MIN, f64::max)
            - xs.iter().copied().fold(f64::MAX, f64::min);
        assert!((span - 26.0).abs() < 1.0, "{span}");
    }
}
