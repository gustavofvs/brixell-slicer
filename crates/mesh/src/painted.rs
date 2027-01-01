//! Triangles painted in Bambu Studio, OrcaSlicer or PrusaSlicer. Each comes
//! with a string of hex digits that tells how the brush split it and what each
//! piece has. They split a triangle along one, two or three sides; Brixell
//! always along the three, so their pieces are laid over ours.

use crate::geometry::Vec3;
use crate::mesh::Mesh;
use rayon::prelude::*;
use serde::Serialize;
use std::collections::HashMap;

/// Splits inside splits a file may ask for.
const MAX_DEPTH: usize = 24;
/// The deepest Brixell splits: as the brush of the app does.
const OUR_DEPTH: u32 = 7;
/// Pieces with sides this short are not split further, mm.
const FINEST: f32 = 0.35;

/// What a triangle has: one value all over, or a tree for each of its four
/// halves-of-sides pieces (corner, corner, corner, middle). Support and seam:
/// 1 on, 2 off. Colour: the filament slot, from 1. 0 is nothing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum PaintTree {
    Whole(u8),
    Split(Box<[PaintTree; 4]>),
}

/// Paint of a mesh, by triangle.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PaintTrees {
    pub support: Vec<(u32, PaintTree)>,
    pub seam: Vec<(u32, PaintTree)>,
    pub color: Vec<(u32, PaintTree)>,
    /// Fuzzy skin: 1 where the wall prints rough.
    pub fuzzy: Vec<(u32, PaintTree)>,
}

impl PaintTrees {
    pub fn is_empty(&self) -> bool {
        self.support.is_empty()
            && self.seam.is_empty()
            && self.color.is_empty()
            && self.fuzzy.is_empty()
    }
}

/// The kinds of paint read from a file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Channel {
    Support,
    Seam,
    Color,
    Fuzzy,
}

/// The codes of one triangle, by [`Channel`].
pub(crate) type Codes = [Option<Box<str>>; 4];

/// The paint of one triangle, as the file has it.
#[derive(Debug, Clone, PartialEq)]
pub struct Painted {
    pub(crate) corners: [Vec3; 3],
    pub(crate) codes: Codes,
    /// Slot of what is not painted, when it isn't the object's.
    pub(crate) under: u8,
}

type Flat = [f64; 2];
type Piece = ([Flat; 3], u8);

/// The paint of a file on a mesh made from it. Triangles are told by where
/// they are, so the mesh may have been repaired or turned inside out.
pub fn paint_on(mesh: &Mesh, painted: &[Painted]) -> PaintTrees {
    if painted.is_empty() {
        return PaintTrees::default();
    }
    let key = |p: Vec3| [p.x, p.y, p.z].map(|c| (f64::from(c) * 1000.0).round() as i64);
    let sorted = |c: [Vec3; 3]| {
        let mut k = c.map(key);
        k.sort_unstable();
        k
    };
    let by_place: HashMap<_, &Painted> = painted.iter().map(|p| (sorted(p.corners), p)).collect();
    let found: Vec<(u32, [Option<PaintTree>; 4])> = mesh
        .triangles
        .par_iter()
        .enumerate()
        .filter_map(|(t, tri)| {
            let at = tri.map(|i| mesh.vertices[i as usize]);
            let p = by_place.get(&sorted(at))?;
            // Where each corner of the mesh's triangle is on the painted one.
            let same = |c: Vec3| p.corners.iter().position(|&q| key(q) == key(c));
            let [a, b, c] = [same(at[0])?, same(at[1])?, same(at[2])?];
            if a == b || b == c || a == c {
                return None;
            }
            let side = |i: usize, j: usize| {
                let d = Vec3::new(at[i].x - at[j].x, at[i].y - at[j].y, at[i].z - at[j].z);
                (d.x * d.x + d.y * d.y + d.z * d.z).sqrt()
            };
            let longest = side(0, 1).max(side(1, 2)).max(side(2, 0));
            let deep = (longest / FINEST)
                .log2()
                .ceil()
                .clamp(0.0, OUR_DEPTH as f32) as u32;
            let trees = [
                Channel::Support,
                Channel::Seam,
                Channel::Color,
                Channel::Fuzzy,
            ]
            .map(|channel| {
                let under = if channel == Channel::Color {
                    p.under
                } else {
                    0
                };
                let code = p.codes[channel as usize].as_deref();
                let mut pieces = code.and_then(pieces_of).unwrap_or_default();
                if pieces.is_empty() {
                    return (under > 0).then_some(PaintTree::Whole(under));
                }
                let corners = [[0.0, 0.0], [1.0, 0.0], [0.0, 1.0]];
                for (shape, value) in &mut pieces {
                    for q in shape.iter_mut() {
                        // Weights on the painted corners, then on the mesh's.
                        let w = [1.0 - q[0] - q[1], q[0], q[1]];
                        *q = [w[b], w[c]];
                    }
                    if *value == 0 {
                        *value = under;
                    }
                }
                let all: Vec<&Piece> = pieces.iter().collect();
                let tree = laid(&all, corners, deep);
                (tree != PaintTree::Whole(0)).then_some(tree)
            });
            Some((t as u32, trees))
        })
        .collect();
    let mut out = PaintTrees::default();
    for (t, [support, seam, color, fuzzy]) in found {
        out.support.extend(support.map(|v| (t, v)));
        out.seam.extend(seam.map(|v| (t, v)));
        out.color.extend(color.map(|v| (t, v)));
        out.fuzzy.extend(fuzzy.map(|v| (t, v)));
    }
    out
}

/// Our pieces of a triangle with what theirs have there.
fn laid(pieces: &[&Piece], [p, q, r]: [Flat; 3], depth: u32) -> PaintTree {
    let first = pieces.first().map_or(0, |x| x.1);
    if pieces.iter().all(|x| x.1 == first) {
        return PaintTree::Whole(first);
    }
    if depth == 0 {
        let mid = [(p[0] + q[0] + r[0]) / 3.0, (p[1] + q[1] + r[1]) / 3.0];
        let on = pieces.iter().find(|(s, _)| holds(s, mid));
        return PaintTree::Whole(on.map_or(first, |x| x.1));
    }
    let [pq, qr, rp] = [half(p, q), half(q, r), half(r, p)];
    let kids = [[p, pq, rp], [pq, q, qr], [rp, qr, r], [pq, qr, rp]].map(|kid| {
        let near: Vec<&Piece> = pieces
            .iter()
            .copied()
            .filter(|(s, _)| overlap(s, &kid))
            .collect();
        laid(&near, kid, depth - 1)
    });
    if let PaintTree::Whole(v) = kids[0]
        && kids.iter().all(|k| *k == PaintTree::Whole(v))
    {
        return PaintTree::Whole(v);
    }
    PaintTree::Split(Box::new(kids))
}

fn half(a: Flat, b: Flat) -> Flat {
    [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0]
}

fn cross(o: Flat, a: Flat, b: Flat) -> f64 {
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
}

fn holds(s: &[Flat; 3], p: Flat) -> bool {
    let d = [0, 1, 2].map(|i| cross(s[i], s[(i + 1) % 3], p));
    d.iter().all(|v| *v >= -1e-12) || d.iter().all(|v| *v <= 1e-12)
}

/// Whether two triangles share some area, not only a side or a corner.
fn overlap(a: &[Flat; 3], b: &[Flat; 3]) -> bool {
    let apart = |s: &[Flat; 3], o: &[Flat; 3]| {
        let turn = cross(s[0], s[1], s[2]).signum();
        (0..3).any(|i| {
            o.iter()
                .all(|p| cross(s[i], s[(i + 1) % 3], *p) * turn <= 1e-9)
        })
    };
    !apart(a, b) && !apart(b, a)
}

/// The pieces a code splits a triangle into, in weights of its second and
/// third corners. `None` when it makes no sense.
fn pieces_of(code: &str) -> Option<Vec<Piece>> {
    // The last digit is the first one written.
    let mut digits = code.bytes().rev().map(|b| (b as char).to_digit(16));
    let mut out = Vec::new();
    let whole = [[0.0, 0.0], [1.0, 0.0], [0.0, 1.0]];
    read(&mut digits, whole, 0, &mut out)?;
    Some(out)
}

fn read(
    digits: &mut impl Iterator<Item = Option<u32>>,
    shape: [Flat; 3],
    depth: usize,
    out: &mut Vec<Piece>,
) -> Option<()> {
    if depth > MAX_DEPTH {
        return None;
    }
    let digit = digits.next()??;
    // Low bits: how many sides are split. High bits: which one is the odd one
    // out, or what an unsplit piece has (3: the next digits go on from there).
    let (sides, high) = (digit & 3, digit >> 2);
    if sides == 0 {
        let mut value = high;
        if high == 3 {
            loop {
                let more = digits.next()??;
                value += more;
                if more < 15 {
                    break;
                }
            }
        }
        out.push((shape, u8::try_from(value).ok()?));
        return Some(());
    }
    if high > 2 {
        return None;
    }
    let s = high as usize;
    let [a, b, c] = [shape[s], shape[(s + 1) % 3], shape[(s + 2) % 3]];
    let kids: Vec<[Flat; 3]> = match sides {
        1 => {
            let m = half(b, c);
            vec![[a, b, m], [m, c, a]]
        }
        2 => {
            let (m, n) = (half(a, b), half(c, a));
            vec![[a, m, n], [m, b, n], [b, c, n]]
        }
        _ => {
            let (m, n, o) = (half(a, b), half(b, c), half(c, a));
            vec![[a, m, o], [m, b, n], [n, c, o], [m, n, o]]
        }
    };
    // The last piece is written first.
    for kid in kids.into_iter().rev() {
        read(digits, kid, depth + 1, out)?;
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tri() -> Mesh {
        Mesh {
            vertices: vec![
                Vec3::new(0.0, 0.0, 0.0),
                Vec3::new(40.0, 0.0, 0.0),
                Vec3::new(0.0, 40.0, 0.0),
            ],
            triangles: vec![[0, 1, 2]],
        }
    }

    fn with(channel: Channel, code: &str, under: u8) -> Painted {
        let mut codes = Codes::default();
        codes[channel as usize] = Some(code.into());
        let v = tri().vertices;
        Painted {
            corners: [v[0], v[1], v[2]],
            codes,
            under,
        }
    }

    /// Share of the triangle with each value.
    fn share(tree: &PaintTree, value: u8) -> f64 {
        match tree {
            PaintTree::Whole(v) => f64::from(u8::from(*v == value)),
            PaintTree::Split(k) => k.iter().map(|k| share(k, value)).sum::<f64>() / 4.0,
        }
    }

    #[test]
    fn whole_triangles_take_any_slot() {
        for (code, slot) in [("4", 1), ("8", 2), ("0C", 3), ("1C", 4), ("DC", 16)] {
            let on = paint_on(&tri(), &[with(Channel::Color, code, 0)]);
            assert_eq!(on.color, vec![(0, PaintTree::Whole(slot))], "{code}");
        }
        let on = paint_on(&tri(), &[with(Channel::Support, "8", 0)]);
        assert_eq!(on.support, vec![(0, PaintTree::Whole(2))]);
        assert!(on.color.is_empty());
    }

    #[test]
    fn pieces_land_where_they_were_painted() {
        // Three sides split, only the first corner in slot 1: written last.
        let on = paint_on(&tri(), &[with(Channel::Color, "40003", 0)]);
        let w = PaintTree::Whole;
        let corner = PaintTree::Split(Box::new([w(1), w(0), w(0), w(0)]));
        assert_eq!(on.color, vec![(0, corner.clone())]);
        // Turned inside out, the paint stays at the same corner.
        let mut back = tri();
        back.triangles = vec![[0, 2, 1]];
        let turned = paint_on(&back, &[with(Channel::Color, "40003", 0)]);
        assert_eq!(turned.color, vec![(0, corner)]);
        // Starting from another corner, the paint is at the last one.
        back.triangles = vec![[1, 2, 0]];
        let moved = paint_on(&back, &[with(Channel::Color, "40003", 0)]);
        let last = PaintTree::Split(Box::new([w(0), w(0), w(1), w(0)]));
        assert_eq!(moved.color, vec![(0, last)]);
    }

    #[test]
    fn halves_follow_a_slanted_border() {
        let on = paint_on(&tri(), &[with(Channel::Color, "481", 0)]);
        let (_, tree) = &on.color[0];
        assert!((share(tree, 1) - 0.5).abs() < 0.01, "{}", share(tree, 1));
        assert!((share(tree, 2) - 0.5).abs() < 0.01);
    }

    #[test]
    fn what_is_not_painted_has_the_part_s_slot_and_nonsense_is_left_out() {
        let on = paint_on(&tri(), &[with(Channel::Color, "40003", 3)]);
        assert!((share(&on.color[0].1, 3) - 0.75).abs() < 1e-9);
        for bad in ["", "3", "zz", "F", &"3".repeat(200)] {
            assert!(paint_on(&tri(), &[with(Channel::Color, bad, 0)]).is_empty());
        }
        let far = Mesh {
            vertices: tri().vertices.iter().map(|v| *v * 2.0).collect(),
            triangles: vec![[0, 1, 2]],
        };
        assert!(paint_on(&far, &[with(Channel::Color, "4", 0)]).is_empty());
    }
}
