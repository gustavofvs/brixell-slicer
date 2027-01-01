//! What the user painted on a part's triangles: support to add or keep
//! out, where seams should or should not go, rough walls, and colours.
//!
//! Painted faces are found on every layer they cross. Support paint becomes
//! the same masks as blocker and enforcer volumes. Seam paint becomes points
//! the seam is drawn to or kept from. Colour paint splits each layer of the
//! part: every spot takes the colour of the nearest painted (or unpainted)
//! surface, inward from the outline, as Orca's
//! multi-material segmentation does.

use crate::geom::{self, Point, Shape, Shapes, to_units};
use crate::slicer::Layer;
use brixell_core::engine::Paint;
use brixell_mesh::{Mesh, Vec3};
use rayon::prelude::*;
use std::borrow::Cow;
use std::collections::HashMap;

/// A part split by painted colour: per layer, (slot from 1, area) pairs.
pub type ColorLayers = Vec<Vec<(u8, Shapes)>>;

/// Wall paint on one layer: points the seam goes to and points it avoids, and
/// where the plane cuts the faces painted to print rough.
#[derive(Debug, Clone, Default)]
pub struct SeamHints {
    pub enforce: Vec<Point>,
    pub block: Vec<Point>,
    pub fuzzy: Vec<(Point, Point)>,
}

/// The mesh and paint with every painted piece as a triangle of its own,
/// added after the part's: the paint only reads painted faces, so a piece
/// lying inside its parent face changes nothing but where the paint is.
pub fn with_pieces<'a>(mesh: &'a Mesh, paint: &'a Paint) -> (Cow<'a, Mesh>, Cow<'a, Paint>) {
    if paint.pieces.is_empty() {
        return (Cow::Borrowed(mesh), Cow::Borrowed(paint));
    }
    let mut m = mesh.clone();
    let mut p = paint.clone();
    for piece in &paint.pieces {
        let Some([a, b, c]) = corners(mesh, piece.tri) else {
            continue;
        };
        let base = m.vertices.len() as u32;
        for [u, v] in piece.corners {
            let (u, v) = (f32::from(u) / 65535.0, f32::from(v) / 65535.0);
            let w = 1.0 - u - v;
            m.vertices.push(Vec3::new(
                a.x * w + b.x * u + c.x * v,
                a.y * w + b.y * u + c.y * v,
                a.z * w + b.z * u + c.z * v,
            ));
        }
        let t = m.triangles.len() as u32;
        m.triangles.push([base, base + 1, base + 2]);
        match piece.kind {
            1 => p.support_enforce.push(t),
            2 => p.support_block.push(t),
            3 => p.seam_enforce.push(t),
            4 => p.seam_block.push(t),
            5 => p.fuzzy.push(t),
            k if k > 10 => p.colors.push((t, k - 10)),
            _ => {}
        }
    }
    (Cow::Owned(m), Cow::Owned(p))
}

/// Where the plane `z` cuts a triangle, if it does.
fn cut(a: Vec3, b: Vec3, c: Vec3, z: f32) -> Option<(Point, Point)> {
    let mut pts = Vec::with_capacity(2);
    for (p, q) in [(a, b), (b, c), (c, a)] {
        if (p.z <= z) != (q.z <= z) {
            let t = (z - p.z) / (q.z - p.z);
            let x = p.x + (q.x - p.x) * t;
            let y = p.y + (q.y - p.y) * t;
            pts.push(geom::point_mm(f64::from(x), f64::from(y)));
        }
    }
    (pts.len() == 2).then(|| (pts[0], pts[1]))
}

fn corners(mesh: &Mesh, t: u32) -> Option<[Vec3; 3]> {
    let tri = mesh.triangles.get(t as usize)?;
    Some(tri.map(|i| mesh.vertices[i as usize]))
}

/// Joins cuts that go on straight from one another. The brush splits a
/// triangle in thousands of pieces, and a band around each of their cuts
/// takes minutes to unite.
fn joined(cuts: &[(Point, Point)]) -> Vec<(Point, Point)> {
    // Ends closer than this are one point, µm.
    const SAME: i32 = 8;
    let key = |p: Point| (p.x.div_euclid(SAME), p.y.div_euclid(SAME));
    let mut at: HashMap<(i32, i32), Vec<usize>> = HashMap::new();
    for (i, &(p, q)) in cuts.iter().enumerate() {
        at.entry(key(p)).or_default().push(i);
        at.entry(key(q)).or_default().push(i);
    }
    let mut used = vec![false; cuts.len()];
    let mut out = Vec::new();
    for i in 0..cuts.len() {
        if std::mem::replace(&mut used[i], true) {
            continue;
        }
        let (mut p, mut q) = cuts[i];
        for _ in 0..2 {
            while let Some((next, end)) = at[&key(q)].iter().find_map(|&k| {
                let (a, b) = cuts[k];
                let end = if key(a) == key(q) { b } else { a };
                (!used[k] && goes_on(p, q, end)).then_some((k, end))
            }) {
                used[next] = true;
                q = end;
            }
            // The other way.
            (p, q) = (q, p);
        }
        out.push((p, q));
    }
    out
}

/// Unites thousands of bands lying over one another a few at a time: all at
/// once, every crossing between them counts and it takes seconds.
fn union_bands(mut bands: Shapes) -> Shapes {
    const FEW: usize = 32;
    // Neighbours first, so that each bunch melts into few points.
    bands.sort_unstable_by_key(|s| {
        let p = s[0][0];
        (p.x.div_euclid(to_units(4.0)), p.y)
    });
    let mut bunches: Vec<Shapes> = bands.chunks(FEW).map(geom::union_all).collect();
    while bunches.len() > 1 {
        bunches = bunches
            .chunks(4)
            .map(|c| geom::union_all(&c.concat()))
            .collect();
    }
    bunches.pop().unwrap_or_default()
}

/// Whether `end` lies ahead on the line from `p` to `q`, give or take the
/// rounding of a few µm.
fn goes_on(p: Point, q: Point, end: Point) -> bool {
    let (dx, dy) = (f64::from(end.x - p.x), f64::from(end.y - p.y));
    let (ex, ey) = (f64::from(q.x - p.x), f64::from(q.y - p.y));
    let len = dx.hypot(dy);
    let along = (ex * dx + ey * dy) / len.max(1.0);
    len > 0.0 && along >= 0.0 && along <= len && (ex * dy - ey * dx).abs() <= 6.0 * len
}

/// Thin band around a segment, `half` µm each side, as a shape.
fn band(p: Point, q: Point, half: i32) -> Option<Shape> {
    let (dx, dy) = (f64::from(q.x - p.x), f64::from(q.y - p.y));
    let len = dx.hypot(dy);
    if len < 1.0 {
        return None;
    }
    let (nx, ny) = (
        (-dy / len * f64::from(half)) as i32,
        (dx / len * f64::from(half)) as i32,
    );
    let (ex, ey) = (
        (dx / len * f64::from(half)) as i32,
        (dy / len * f64::from(half)) as i32,
    );
    let pt = |x: i32, y: i32| Point::new(x, y);
    Some(vec![vec![
        pt(p.x - ex - nx, p.y - ey - ny),
        pt(q.x + ex - nx, q.y + ey - ny),
        pt(q.x + ex + nx, q.y + ey + ny),
        pt(p.x - ex + nx, p.y - ey + ny),
    ]])
}

/// The area painted faces cover on each layer, seen from above, grown by
/// `grow` mm: faces within a layer height of the cut count, so a nearly
/// flat painted underside still shows.
pub fn support_mask(mesh: &Mesh, tris: &[u32], layers: &[Layer], grow: f64) -> Vec<Shapes> {
    if tris.is_empty() {
        return vec![Vec::new(); layers.len()];
    }
    let faces: Vec<([Vec3; 3], f32, f32)> = tris
        .iter()
        .filter_map(|&t| corners(mesh, t))
        .map(|c| {
            let lo = c[0].z.min(c[1].z).min(c[2].z);
            let hi = c[0].z.max(c[1].z).max(c[2].z);
            (c, lo, hi)
        })
        .collect();
    layers
        .par_iter()
        .map(|l| {
            let (z0, z1) = ((l.slice_z - l.height) as f32, (l.slice_z + l.height) as f32);
            let mut shapes: Shapes = Vec::new();
            for (c, lo, hi) in &faces {
                if *hi < z0 || *lo > z1 {
                    continue;
                }
                let mut ring: Vec<Point> = c
                    .iter()
                    .map(|v| geom::point_mm(f64::from(v.x), f64::from(v.y)))
                    .collect();
                if geom::signed_area2(&ring) < 0 {
                    ring.reverse();
                }
                if geom::signed_area2(&ring) != 0 {
                    shapes.push(vec![ring]);
                }
            }
            if shapes.is_empty() {
                return shapes;
            }
            geom::offset(&geom::union_all(&shapes), to_units(grow))
        })
        .collect()
}

/// Seam and fuzzy skin paint of one mesh on every layer.
pub fn seam_hints(mesh: &Mesh, paint: &Paint, layers: &[Layer]) -> Vec<SeamHints> {
    let cuts = |tris: &[u32], z: f32| -> Vec<(Point, Point)> {
        tris.iter()
            .filter_map(|&t| corners(mesh, t))
            .filter_map(|[a, b, c]| cut(a, b, c, z))
            .collect()
    };
    let points = |tris: &[u32], z: f32| -> Vec<Point> {
        cuts(tris, z)
            .into_iter()
            .map(|(p, q)| Point::new(p.x / 2 + q.x / 2, p.y / 2 + q.y / 2))
            .collect()
    };
    layers
        .par_iter()
        .map(|l| {
            let z = l.slice_z as f32;
            SeamHints {
                enforce: points(&paint.seam_enforce, z),
                block: points(&paint.seam_block, z),
                fuzzy: joined(&cuts(&paint.fuzzy, z)),
            }
        })
        .collect()
}

/// Finds quickly whether a point is next to one of many segments.
pub struct Near<'a> {
    segments: &'a [(Point, Point)],
    reach: i32,
    cells: HashMap<(i32, i32), Vec<u32>>,
}

impl<'a> Near<'a> {
    /// `reach` µm is how far counts as next to.
    pub fn new(segments: &'a [(Point, Point)], reach: i32) -> Self {
        let reach = reach.max(1);
        let mut cells: HashMap<(i32, i32), Vec<u32>> = HashMap::new();
        for (i, &(p, q)) in segments.iter().enumerate() {
            let steps = (f64::from(q.x - p.x).hypot(f64::from(q.y - p.y)) / f64::from(reach))
                .ceil()
                .max(1.0);
            // A cell is as wide as the reach, and steps are no longer than
            // one: looking at the cells around a point finds every segment.
            for k in 0..=steps as i32 {
                let t = f64::from(k) / steps;
                let x = f64::from(p.x) + f64::from(q.x - p.x) * t;
                let y = f64::from(p.y) + f64::from(q.y - p.y) * t;
                let cell = cells
                    .entry(((x as i32).div_euclid(reach), (y as i32).div_euclid(reach)))
                    .or_default();
                if cell.last() != Some(&(i as u32)) {
                    cell.push(i as u32);
                }
            }
        }
        Self {
            segments,
            reach,
            cells,
        }
    }

    pub fn has(&self, p: Point) -> bool {
        let (cx, cy) = (p.x.div_euclid(self.reach), p.y.div_euclid(self.reach));
        let limit = f64::from(self.reach).powi(2);
        (-2..=2)
            .flat_map(|dx| (-2..=2).map(move |dy| (cx + dx, cy + dy)))
            .filter_map(|c| self.cells.get(&c))
            .flatten()
            .any(|&i| {
                let (a, b) = self.segments[i as usize];
                let (dx, dy) = (f64::from(b.x - a.x), f64::from(b.y - a.y));
                let (ex, ey) = (f64::from(p.x - a.x), f64::from(p.y - a.y));
                let len2 = dx * dx + dy * dy;
                let t = if len2 > 0.0 {
                    ((ex * dx + ey * dy) / len2).clamp(0.0, 1.0)
                } else {
                    0.0
                };
                (ex - dx * t).powi(2) + (ey - dy * t).powi(2) <= limit
            })
    }
}

/// Splits each layer of a part by painted colour. `shape[l]` is the part on
/// layer `l` and `default` its own filament (slot from 1). Returns, per
/// layer, (slot from 1, area) pairs; an unpainted layer stays whole.
pub fn split_colors(
    mesh: &Mesh,
    colors: &[(u32, u8)],
    default: u8,
    layers: &[Layer],
    shape: &[Shapes],
) -> ColorLayers {
    let seed = to_units(0.6);
    let mut out: ColorLayers = layers
        .par_iter()
        .zip(shape.par_iter())
        .map(|(l, area)| {
            if area.is_empty() {
                return Vec::new();
            }
            let z = l.slice_z as f32;
            // Painted cuts on this layer, by colour.
            let mut cuts: Vec<(u8, Vec<(Point, Point)>)> = Vec::new();
            for &(t, slot) in colors {
                let Some([a, b, c]) = corners(mesh, t) else {
                    continue;
                };
                let Some(seg) = cut(a, b, c, z) else { continue };
                match cuts.iter_mut().find(|(s, _)| *s == slot) {
                    Some((_, v)) => v.push(seg),
                    None => cuts.push((slot, vec![seg])),
                }
            }
            if cuts.iter().all(|(s, _)| *s == default) {
                return vec![(default, area.clone())];
            }
            // Seeds: a thin band along each painted cut, inside the part.
            let mut grown: Vec<(u8, Shapes)> = cuts
                .iter()
                .map(|(slot, segs)| {
                    let bands: Shapes = joined(segs)
                        .iter()
                        .filter_map(|&(p, q)| band(p, q, seed))
                        .collect();
                    (*slot, geom::intersect(&union_bands(bands), area))
                })
                .collect();
            let painted: Shapes = grown.iter().flat_map(|(_, s)| s.clone()).collect();
            let painted = geom::union_all(&painted);
            // The rest of the outline seeds the part's own colour.
            let rim = geom::difference(area, &geom::offset(area, -seed));
            // Hairlines between two painted cuts are no surface: they would
            // grow into stripes of a colour nobody asked for.
            let own = geom::open(&geom::difference(&rim, &painted), to_units(0.1));
            // Neither is what the bands miss behind a sharp corner: only a
            // piece that reaches the outline is unpainted surface.
            let skin = geom::difference(area, &geom::offset(area, -to_units(0.05)));
            let bare = geom::difference(&skin, &painted);
            let own: Shapes = own
                .into_iter()
                .filter(|s| {
                    let shown = geom::intersect(std::slice::from_ref(s), &bare);
                    geom::area_mm2(&shown) > 0.005
                })
                .collect();
            match grown.iter_mut().find(|(s, _)| *s == default) {
                Some((_, s)) => *s = geom::union(s, &own),
                None => grown.push((default, own)),
            }
            // One colour all around: nothing to share out.
            grown.retain(|(_, s)| !s.is_empty());
            if let [(slot, _)] = grown[..] {
                return vec![(slot, area.clone())];
            }
            // The rest goes to the colour of the closest surface. Slivers
            // thinner than a line are not worth a colour of their own.
            crate::share::nearest(area, &grown)
                .into_iter()
                .map(|(slot, s)| (slot, geom::open(&s, to_units(0.15))))
                .filter(|(_, s)| !s.is_empty())
                .collect()
        })
        .collect();
    color_flats(mesh, colors, default, layers, shape, &mut out);
    out
}

/// How deep the colour of a flat face goes, mm: enough to hide another below.
const FLAT_DEPTH: f64 = 0.6;

/// Flat tops and undersides are never cut by a layer, so the colours that grow
/// in from the sides run over them. Here every flat face that shows gets its
/// own colour, painted or not, for a few layers. Below the first of them the
/// rim is left to the sides.
fn color_flats(
    mesh: &Mesh,
    colors: &[(u32, u8)],
    default: u8,
    layers: &[Layer],
    shape: &[Shapes],
    out: &mut ColorLayers,
) {
    if colors.is_empty() {
        return;
    }
    let n = layers.len();
    let mut painted: Vec<Option<u8>> = vec![None; mesh.triangles.len()];
    for &(t, slot) in colors {
        if let Some(p) = painted.get_mut(t as usize) {
            *p = Some(slot);
        }
    }
    // Flat faces by the layer they close: tops first, undersides second.
    let mut faces = vec![[Vec::<(Option<u8>, Shape)>::new(), Vec::new()]; n];
    for (t, slot) in painted.iter().enumerate() {
        let Some([a, b, c]) = corners(mesh, t as u32) else {
            continue;
        };
        let (ux, uy, uz) = (b.x - a.x, b.y - a.y, b.z - a.z);
        let (vx, vy, vz) = (c.x - a.x, c.y - a.y, c.z - a.z);
        let (nx, ny, nz) = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
        // About 14 degrees: flatter than that, a step shows wider than a line.
        if nz.abs() <= 0.97 * (nx * nx + ny * ny + nz * nz).sqrt() {
            continue;
        }
        // A gentle slope closes one layer after another, each with its own strip of the face.
        let next = |z: f32| layers.partition_point(|l| l.slice_z < f64::from(z));
        let from = next(a.z.min(b.z).min(c.z));
        let to = next(a.z.max(b.z).max(c.z));
        let (closed, side) = if nz > 0.0 {
            (from.saturating_sub(1)..to, 0)
        } else {
            (from..(to + 1).min(n), 1)
        };
        if closed.is_empty() {
            continue;
        }
        let mut ring: Vec<Point> = [a, b, c]
            .iter()
            .map(|v| geom::point_mm(f64::from(v.x), f64::from(v.y)))
            .collect();
        if side == 1 {
            ring.reverse();
        }
        for l in closed {
            faces[l][side].push((*slot, vec![ring.clone()]));
        }
    }
    let nothing: Shapes = Vec::new();
    // What shows on each layer, by colour.
    let shown: Vec<[Vec<(u8, Shapes)>; 2]> = faces
        .into_par_iter()
        .enumerate()
        .map(|(l, sides)| {
            let mut side = 0;
            sides.map(|faces| {
                let over = if side == 0 {
                    l.checked_add(1)
                } else {
                    l.checked_sub(1)
                };
                side += 1;
                if faces.is_empty() {
                    return Vec::new();
                }
                let over = over.and_then(|o| shape.get(o)).unwrap_or(&nothing);
                let bare = geom::open(&geom::difference(&shape[l], over), to_units(0.4));
                if bare.is_empty() {
                    return Vec::new();
                }
                let mut by_slot: Vec<(Option<u8>, Shapes)> = Vec::new();
                for (slot, face) in faces {
                    match by_slot.iter_mut().find(|(s, _)| *s == slot) {
                        Some((_, v)) => v.push(face),
                        None => by_slot.push((slot, vec![face])),
                    }
                }
                // Painted pieces lie on their unpainted face and win over it.
                by_slot.sort_by_key(|(s, _)| std::cmp::Reverse(*s));
                let mut taken: Shapes = Vec::new();
                let mut found = Vec::new();
                for (slot, faces) in by_slot {
                    let area = geom::intersect(&union_bands(faces), &bare);
                    let area = geom::open(&geom::difference(&area, &taken), to_units(0.2));
                    if !area.is_empty() {
                        taken = geom::union(&taken, &area);
                        found.push((slot.unwrap_or(default), area));
                    }
                }
                found
            })
        })
        .collect();
    out.par_iter_mut().enumerate().for_each(|(l, parts)| {
        if parts.is_empty() {
            return;
        }
        let deep = |from: usize| {
            let (a, b) = (&layers[l.min(from)], &layers[l.max(from)]);
            b.print_z - a.print_z < FLAT_DEPTH - 1e-6
        };
        let near = |up: bool| {
            (0..n)
                .map(move |k| {
                    if up {
                        l.checked_add(k)
                    } else {
                        l.checked_sub(k)
                    }
                })
                .map_while(move |i| i.filter(|&i| i < n && deep(i)))
        };
        // The nearest face wins, so it goes last.
        let mut marks: Vec<(usize, bool, u8, &Shapes)> = Vec::new();
        for side in [0, 1] {
            for i in near(side == 0) {
                let plate = side == 1 && i == 0;
                marks.extend(
                    shown[i][side]
                        .iter()
                        .map(|(s, a)| (i.abs_diff(l), plate, *s, a)),
                );
            }
        }
        marks.sort_by_key(|m| std::cmp::Reverse(m.0));
        let inner = if marks.iter().any(|m| m.0 > 0) {
            geom::offset(&shape[l], -to_units(0.8))
        } else {
            Vec::new()
        };
        for (away, plate, slot, area) in marks {
            // The side on the plate is hardly seen: when it is not painted, it
            // is not worth a filament change that the layer does without.
            if plate && slot == default && parts.iter().all(|(s, _)| *s != default) {
                continue;
            }
            if let [(only, _)] = parts[..]
                && only == slot
            {
                continue;
            }
            let area = geom::intersect(area, if away == 0 { &shape[l] } else { &inner });
            if area.is_empty() {
                continue;
            }
            for (s, own) in parts.iter_mut() {
                if *s != slot {
                    // What is left thinner than a line goes to the face.
                    *own = geom::open(&geom::difference(own, &area), to_units(0.15));
                }
            }
            match parts.iter_mut().find(|(s, _)| *s == slot) {
                Some((_, own)) => *own = geom::union(own, &area),
                None => parts.push((slot, area)),
            }
            parts.retain(|(_, a)| !a.is_empty());
        }
    });
}

/// Keeps painted colours within `width` mm of the outline (going `depth`
/// mm deeper every other layer, so the colours lock together); the core is
/// the part's own filament. A zero width keeps the paint as it is.
pub fn limit_depth(colors: &ColorLayers, default: u8, width: f64, depth: f64) -> ColorLayers {
    if width <= 0.0 {
        return colors.clone();
    }
    colors
        .par_iter()
        .enumerate()
        .map(|(l, layer)| {
            if layer.iter().all(|(s, _)| *s == default) {
                return layer.clone();
            }
            let reach = if l % 2 == 1 && depth > 0.0 && depth < width {
                width + depth
            } else {
                width
            };
            let all: Shapes = geom::union_all(
                &layer
                    .iter()
                    .flat_map(|(_, a)| a.iter().cloned())
                    .collect::<Vec<_>>(),
            );
            let core = geom::offset(&all, -to_units(reach));
            if core.is_empty() {
                return layer.clone();
            }
            let mut out: Vec<(u8, Shapes)> = Vec::with_capacity(layer.len() + 1);
            let mut taken: Shapes = Vec::new();
            for (slot, area) in layer {
                if *slot == default {
                    continue;
                }
                let kept = geom::difference(area, &core);
                let cut = geom::intersect(area, &core);
                taken.extend(cut);
                if !kept.is_empty() {
                    out.push((*slot, kept));
                }
            }
            let own: Shapes = layer
                .iter()
                .filter(|(s, _)| *s == default)
                .flat_map(|(_, a)| a.iter().cloned())
                .chain(taken)
                .collect();
            if !own.is_empty() {
                out.push((default, geom::union_all(&own)));
            }
            out
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{config, cube};

    #[test]
    fn a_painted_piece_colours_only_its_spot_of_the_face() {
        let mesh = cube(100.0, 100.0, 20.0, 10.0);
        let cfg = config();
        let layers = crate::slicer::plan_layers(&cfg, 10.0);
        let shape = crate::slicer::slice_mesh(&mesh, &layers, 10);
        let q = |w: f32| (w * 65535.0).round() as u16;
        // On triangle 4 of the front: x 112–118 mm, z 4–6 mm.
        let paint = Paint {
            pieces: vec![brixell_core::engine::PaintPiece {
                tri: 4,
                kind: 12,
                corners: [[q(0.2), q(0.4)], [q(0.5), q(0.4)], [q(0.3), q(0.6)]],
            }],
            ..Default::default()
        };
        let (m, p) = with_pieces(&mesh, &paint);
        assert_eq!(m.triangles.len(), 13);
        assert_eq!(p.colors, vec![(12, 2)]);
        let parts = split_colors(&m, &p.colors, 1, &layers, &shape);
        let at = |z: f64, slot: u8| {
            let i = layers.iter().position(|l| l.slice_z >= z).unwrap();
            parts[i]
                .iter()
                .find(|(s, _)| *s == slot)
                .map_or(0.0, |(_, a)| geom::area_mm2(a))
        };
        let whole = split_colors(&mesh, &[(4, 2), (5, 2)], 1, &layers, &shape);
        let whole_mid = whole[layers.len() / 2]
            .iter()
            .find(|(s, _)| *s == 2)
            .map_or(0.0, |(_, a)| geom::area_mm2(a));
        assert!(at(5.0, 2) > 2.0, "the spot is painted: {}", at(5.0, 2));
        assert!(
            at(5.0, 2) < whole_mid * 0.6,
            "{} vs {whole_mid}",
            at(5.0, 2)
        );
        // Below and above the spot the face keeps the part's colour.
        assert_eq!(at(2.0, 2), 0.0);
        assert_eq!(at(8.0, 2), 0.0);
    }

    #[test]
    fn flat_faces_keep_their_own_colour() {
        let mesh = cube(0.0, 0.0, 20.0, 10.0);
        let layers = crate::slicer::plan_layers(&config(), 10.0);
        let shape = crate::slicer::slice_mesh(&mesh, &layers, 10);
        let area = |parts: &ColorLayers, l: usize, slot: u8| {
            let found = parts[l].iter().find(|(s, _)| *s == slot);
            found.map_or(0.0, |(_, a)| geom::area_mm2(a))
        };
        let up = |t: &u32| {
            let c = corners(&mesh, *t).unwrap();
            c.iter().all(|v| v.z > 9.9)
        };
        let top: Vec<u32> = (0..12).filter(up).collect();
        let last = layers.len() - 1;
        // A painted side stays off the bare top, but keeps its rim below it.
        let side = split_colors(&mesh, &[(4, 2), (5, 2)], 1, &layers, &shape);
        assert_eq!(area(&side, last, 2), 0.0);
        assert!((area(&side, last, 1) - 400.0).abs() < 1.0);
        assert!((5.0..40.0).contains(&area(&side, last - 1, 2)));
        assert!(area(&side, last - 5, 2) > 50.0);
        assert_eq!(area(&side, 0, 2), 0.0);
        // Painted all around: the plate side is not worth a filament change.
        let walls: Vec<(u32, u8)> = (0..12)
            .filter(|&t| {
                let c = corners(&mesh, t).unwrap();
                c.iter().any(|v| v.z > 9.9) && c.iter().any(|v| v.z < 0.1)
            })
            .map(|t| (t, 2))
            .collect();
        assert_eq!(walls.len(), 8);
        let around = split_colors(&mesh, &walls, 1, &layers, &shape);
        assert_eq!(around[0].len(), 1);
        assert_eq!(area(&around, last, 2), 0.0);
        // A painted top is its colour, and only there.
        let paint: Vec<(u32, u8)> = top.iter().map(|&t| (t, 2)).collect();
        let lid = split_colors(&mesh, &paint, 1, &layers, &shape);
        assert!((area(&lid, last, 2) - 400.0).abs() < 1.0);
        assert!(area(&lid, last - 1, 2) > 300.0);
        assert_eq!(area(&lid, last - 5, 2), 0.0);
        assert_eq!(area(&lid, 0, 2), 0.0);
    }

    #[test]
    fn a_gentle_slope_keeps_its_own_colour_on_every_step() {
        // A block whose top climbs from 8 to 10 mm: ten layers close under one face.
        let mut mesh = cube(0.0, 0.0, 20.0, 10.0);
        for v in &mut mesh.vertices {
            if v.z > 9.9 && v.x < 0.1 {
                v.z = 8.0;
            }
        }
        let layers = crate::slicer::plan_layers(&config(), 10.0);
        let shape = crate::slicer::slice_mesh(&mesh, &layers, 10);
        let walls: Vec<(u32, u8)> = (0..mesh.triangles.len() as u32)
            .filter(|&t| {
                let c = corners(&mesh, t).unwrap();
                c.iter().any(|v| v.z > 7.9) && c.iter().any(|v| v.z < 0.1)
            })
            .map(|t| (t, 2))
            .collect();
        let parts = split_colors(&mesh, &walls, 1, &layers, &shape);
        for l in 0..layers.len() - 1 {
            let bare = geom::difference(&shape[l], &shape[l + 1]);
            let stray: f64 = parts[l]
                .iter()
                .filter(|(s, _)| *s == 2)
                .map(|(_, a)| geom::area_mm2(&geom::intersect(a, &bare)))
                .sum();
            assert!(stray < 0.5, "layer {l}: {stray} mm² of the side's colour");
        }
    }

    #[test]
    fn cuts_that_go_on_become_one() {
        let at = |x: i32, y: i32| Point::new(x, y);
        // A straight cut in three pieces, one of them backwards, and a corner.
        let cuts = [
            (at(0, 0), at(1000, 0)),
            (at(2000, 1), at(1000, 0)),
            (at(2000, 1), at(3000, 0)),
            (at(3000, 0), at(3000, 1000)),
        ];
        let mut out = joined(&cuts);
        out.sort_by_key(|&(p, q)| (p.y + q.y).abs());
        assert_eq!(out.len(), 2, "{out:?}");
        assert_eq!((out[0].0.x - out[0].1.x).abs(), 3000);
    }

    #[test]
    fn bands_united_in_bunches_cover_the_same() {
        let bands: Shapes = (0..500)
            .filter_map(|i| {
                let a = f64::from(i) / 500.0 * std::f64::consts::TAU;
                let at = |a: f64| Point::new(to_units(9.0 * a.cos()), to_units(9.0 * a.sin()));
                band(at(a), at(a + 0.02), to_units(0.6))
            })
            .collect();
        let all = geom::area_mm2(&geom::union_all(&bands));
        assert!((geom::area_mm2(&union_bands(bands)) - all).abs() < 0.01);
    }

    #[test]
    fn a_part_painted_all_over_keeps_none_of_its_own_colour() {
        let mesh = brixell_mesh::Primitive::Brix.mesh(62.8);
        let cfg = config();
        let layers = crate::slicer::plan_layers(&cfg, 50.0);
        let shape = crate::slicer::slice_mesh(&mesh, &layers, 10);
        let all: Vec<(u32, u8)> = (0..mesh.triangles.len() as u32).map(|t| (t, 2)).collect();
        let parts = split_colors(&mesh, &all, 1, &layers, &shape);
        let left: Vec<String> = parts
            .iter()
            .zip(&layers)
            .flat_map(|(p, l)| p.iter().map(move |p| (p, l)))
            .filter(|((s, _), _)| *s == 1)
            .map(|((_, a), l)| format!("{:.1}:{:.3}/{}", l.slice_z, geom::area_mm2(a), a.len()))
            .collect();
        assert!(left.is_empty(), "{} layers: {left:?}", left.len());
    }

    #[test]
    fn a_painted_side_takes_its_colour_inward() {
        let mesh = cube(100.0, 100.0, 20.0, 10.0);
        let cfg = config();
        let layers = crate::slicer::plan_layers(&cfg, 10.0);
        let shape = crate::slicer::slice_mesh(&mesh, &layers, 10);
        // Triangles 4 and 5 are the side at y = 100 (front).
        let parts = split_colors(&mesh, &[(4, 2), (5, 2)], 1, &layers, &shape);
        let mid = &parts[layers.len() / 2];
        let area = |slot: u8| {
            mid.iter()
                .find(|(s, _)| *s == slot)
                .map_or(0.0, |(_, a)| geom::area_mm2(a))
        };
        assert!(area(2) > 40.0, "a band of the front: {}", area(2));
        assert!(area(1) > area(2), "the rest stays the part's own colour");
        assert!((area(1) + area(2) - 400.0).abs() < 8.0);
    }

    #[test]
    fn painted_seams_and_supports_land_on_their_layers() {
        let mesh = cube(100.0, 100.0, 20.0, 10.0);
        let layers = crate::slicer::plan_layers(&config(), 10.0);
        let paint = Paint {
            seam_enforce: vec![4, 5],
            ..Default::default()
        };
        let hints = seam_hints(&mesh, &paint, &layers);
        assert!(hints[10].enforce.iter().all(|p| p.y == 100_000));
        let mask = support_mask(&mesh, &[0, 1], &layers, 0.5);
        assert!(!mask[0].is_empty(), "the bottom face is on the first layer");
        assert!(mask[20].is_empty());
    }
}
