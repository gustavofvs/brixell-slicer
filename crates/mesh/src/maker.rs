//! Personalized pieces made from a name: key ring, signs, cake topper, medal
//! and trophy. Every piece is a stack of flat shapes: a base and, on top of
//! it, the letters and rims. So nothing needs supports and the color changes
//! only once; the secret key ring even turns in your hand straight off the plate.
//! Letters whose strokes would be too thin to print are thickened,
//! and what still doesn't fit is reported instead of printed badly.

use std::collections::HashMap;
use std::f64::consts::{FRAC_PI_2, PI, TAU};

use i_overlay::core::fill_rule::FillRule;
use i_overlay::core::overlay::Overlay;
use i_overlay::core::overlay_rule::OverlayRule;
use i_overlay::i_float::int::angle::Angle;
use i_overlay::i_float::int::point::IntPoint;
use i_overlay::mesh::int::arc::ArcOptions;
use i_overlay::mesh::int::outline::offset::IntOutlineOffset;
use i_overlay::mesh::int::style::{IntLineJoin, IntOutlineStyle};
use serde::{Deserialize, Serialize};

use crate::LoadError;
use crate::boolean::{BoolOp, boolean};
use crate::extrude::extrude;
use crate::geometry::Transform;
use crate::mesh::Mesh;
use crate::primitives::{lathe, lathe_closed};
use crate::svg::{Shape, outlines, text_shapes};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MakerKind {
    /// A disc cut into rings that turn: the name only reads when they line up.
    Secret,
    Keychain,
    DeskSign,
    DoorSign,
    CakeTopper,
    Medal,
    Trophy,
}

impl MakerKind {
    pub const ALL: [Self; 7] = [
        Self::Secret,
        Self::Keychain,
        Self::DeskSign,
        Self::DoorSign,
        Self::CakeTopper,
        Self::Medal,
        Self::Trophy,
    ];

    /// Smallest and largest size, mm.
    pub fn sizes(self) -> (f64, f64) {
        match self {
            Self::Secret => (48.0, 90.0),
            Self::Keychain => (40.0, 120.0),
            Self::DeskSign | Self::DoorSign => (80.0, 210.0),
            Self::CakeTopper => (80.0, 200.0),
            Self::Medal => (40.0, 100.0),
            Self::Trophy => (100.0, 210.0),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MakerOptions {
    pub kind: MakerKind,
    /// The name. Line breaks are kept; without any, long names break by themselves.
    pub text: String,
    /// A smaller line under the name: a date, a role, a phone number.
    #[serde(default)]
    pub second: String,
    /// Font family name.
    pub font: String,
    /// Longest side in mm: the width, or the height of a trophy.
    pub size: f64,
    /// Screw holes in a door sign; without them it goes up with tape.
    #[serde(default)]
    pub holes: bool,
}

/// One color of an item.
#[derive(Debug, Clone)]
pub struct MadePart {
    /// Letters and rims, as opposed to the base under them.
    pub letters: bool,
    /// Which ring of a secret key ring it is on, from the middle out;
    /// 0 is what doesn't turn. Every ring prints together, as one object.
    pub ring: usize,
    pub mesh: Mesh,
}

/// Something to print, lying flat on Z = 0.
#[derive(Debug, Clone)]
pub struct MadeItem {
    /// A foot the piece stands in, as opposed to the piece itself.
    pub foot: bool,
    /// The base first.
    pub parts: Vec<MadePart>,
    /// Where it goes once put together, one per copy to print.
    pub poses: Vec<Transform>,
}

impl MadeItem {
    /// One solid per color, as it goes on the plate: rings that turn stay together.
    pub fn colors(&self) -> Vec<(bool, Mesh)> {
        let mut all: Vec<(bool, Mesh)> = Vec::new();
        for part in &self.parts {
            match all.iter_mut().find(|(letters, _)| *letters == part.letters) {
                Some((_, mesh)) => mesh.append(&part.mesh),
                None => all.push((part.letters, part.mesh.clone())),
            }
        }
        all
    }
}

#[derive(Debug, Clone)]
pub struct MadePiece {
    pub items: Vec<MadeItem>,
    /// Some stroke is still too thin to print well at this size.
    pub thin: bool,
    /// Characters no font here can draw; they were left out.
    pub missing: Vec<String>,
}

/// Micrometres in a millimetre: shapes are worked on in whole micrometres.
const UM: f64 = 1000.0;
/// Every height is a multiple of this layer, so no step is rounded away.
const LETTER_HEIGHT: f64 = 1.2;
/// A stroke thinner than this breaks or comes out stringy (measured on real prints), mm.
const MIN_STROKE: f64 = 1.3;
/// Letters are thickened by this much on each side at most, mm.
const MAX_GROW: f64 = 0.35;
/// The gap inside an "e" or an "a" closes below this, mm.
const MIN_GAP: f64 = 0.4;
/// Base left around letters it follows, mm.
const CONTOUR: f64 = 2.4;
/// Capitals smaller than this can't be read once printed, mm.
const MIN_CAPITAL: f64 = 2.8;
/// A capital is about this much of the font size.
const CAPITAL: f64 = 0.7;
const KEY_RING: f64 = 2.2;
/// How deep a standing piece goes into its feet, mm.
const SLOT: f64 = 7.0;
/// The slot is wider than the piece by this much, mm.
const SLOT_PLAY: f64 = 0.3;
/// Plastic under the slot, mm.
const SLOT_FLOOR: f64 = 2.4;
const FOOT_WIDTH: f64 = 14.0;
const MAX_TEXT: usize = 80;

type Shapes = Vec<Shape>;
type Points = Vec<[f64; 2]>;

fn um(v: f64) -> i32 {
    (v * UM).round() as i32
}

fn shape(points: &[[f64; 2]]) -> Shape {
    let point = |p: &[f64; 2]| IntPoint::new(um(p[0]), um(p[1]));
    vec![points.iter().map(point).collect()]
}

/// Adds up outer borders and holes; each shape is cleaned on its own first,
/// so it may be drawn either way round.
fn combine(a: &[Shape], b: &[Shape], rule: OverlayRule) -> Shapes {
    let flat = |s: &[Shape]| -> Vec<Vec<IntPoint>> { s.iter().flatten().cloned().collect() };
    Overlay::from_subj_and_clip(&flat(a), &flat(b)).overlay(rule, FillRule::NonZero)
}

/// A hand-drawn outline as clean shapes.
fn clean(points: &[[f64; 2]]) -> Shapes {
    Overlay::from_subj(&shape(points)).overlay(OverlayRule::Subject, FillRule::NonZero)
}

fn union(a: &[Shape], b: &[Shape]) -> Shapes {
    combine(a, b, OverlayRule::Union)
}

fn minus(a: &[Shape], b: &[Shape]) -> Shapes {
    combine(a, b, OverlayRule::Difference)
}

/// Grows (or shrinks) shapes by `mm`, with round corners.
fn offset(shapes: &[Shape], mm: f64) -> Shapes {
    if um(mm) == 0 {
        return shapes.to_vec();
    }
    let arc = ArcOptions {
        max_step: Angle::from_radians(0.16f64).unwrap_or(ArcOptions::MIN_STEP),
        ..ArcOptions::default()
    };
    let style = IntOutlineStyle::new(um(mm)).line_join(IntLineJoin::Round(arc));
    let mut grown = shapes.to_vec().outline(&style).unwrap_or_default();
    // Rounding leaves crumbs a few micrometres wide where borders meet.
    for shape in &mut grown {
        let mut i = 0;
        shape.retain(|ring| {
            i += 1;
            i == 1 || ring_area(ring).abs() > CRUMB
        });
    }
    grown.retain(|s| s.first().is_some_and(|r| ring_area(r).abs() > CRUMB));
    grown
}

/// Smaller than this, a shape is a rounding crumb, mm².
const CRUMB: f64 = 0.005;

fn ring_area(c: &[IntPoint]) -> f64 {
    let twice: f64 = (0..c.len())
        .map(|i| {
            let (p, q) = (c[i], c[(i + 1) % c.len()]);
            f64::from(p.x) * f64::from(q.y) - f64::from(q.x) * f64::from(p.y)
        })
        .sum();
    twice / 2.0 / (UM * UM)
}

fn area(shapes: &[Shape]) -> f64 {
    shapes
        .iter()
        .flatten()
        .map(|c| ring_area(c))
        .sum::<f64>()
        .abs()
}

#[derive(Debug, Clone, Copy)]
struct Rect {
    min: [f64; 2],
    max: [f64; 2],
}

impl Rect {
    fn around(shapes: &[Shape]) -> Option<Self> {
        let mut points = shapes.iter().flatten().flatten();
        let first = points.next()?;
        let (mut min, mut max) = ([first.x, first.y], [first.x, first.y]);
        for p in points {
            min = [min[0].min(p.x), min[1].min(p.y)];
            max = [max[0].max(p.x), max[1].max(p.y)];
        }
        let mm = |v: [i32; 2]| v.map(|v| f64::from(v) / UM);
        Some(Self {
            min: mm(min),
            max: mm(max),
        })
    }

    fn width(&self) -> f64 {
        self.max[0] - self.min[0]
    }

    fn height(&self) -> f64 {
        self.max[1] - self.min[1]
    }
}

/// Scales about the origin, then moves.
fn place(shapes: &[Shape], scale: f64, by: [f64; 2]) -> Shapes {
    let point = |p: &IntPoint| {
        IntPoint::new(
            (f64::from(p.x) * scale + by[0] * UM).round() as i32,
            (f64::from(p.y) * scale + by[1] * UM).round() as i32,
        )
    };
    shapes
        .iter()
        .map(|s| s.iter().map(|c| c.iter().map(point).collect()).collect())
        .collect()
}

fn arc(center: [f64; 2], r: [f64; 2], from: f64, to: f64, steps: usize) -> Points {
    (0..=steps)
        .map(|i| {
            let a = from + (to - from) * i as f64 / steps as f64;
            [center[0] + r[0] * a.cos(), center[1] + r[1] * a.sin()]
        })
        .collect()
}

fn circle(center: [f64; 2], r: f64) -> Shapes {
    clean(&arc(center, [r, r], 0.0, TAU, 96))
}

fn rounded(x: [f64; 2], y: [f64; 2], r: f64) -> Shapes {
    let r = r.min((x[1] - x[0]) / 2.0).min((y[1] - y[0]) / 2.0);
    let corner = |cx, cy, from| arc([cx, cy], [r, r], from, from + FRAC_PI_2, 14);
    let mut p = corner(x[1] - r, y[1] - r, 0.0);
    p.extend(corner(x[0] + r, y[1] - r, FRAC_PI_2));
    p.extend(corner(x[0] + r, y[0] + r, PI));
    p.extend(corner(x[1] - r, y[0] + r, PI + FRAC_PI_2));
    clean(&p)
}

fn star(center: [f64; 2], r: f64) -> Shapes {
    let points: Points = (0..10)
        .map(|i| {
            let a = FRAC_PI_2 + f64::from(i) * PI / 5.0;
            let r = if i % 2 == 0 { r } else { r * 0.47 };
            [center[0] + r * a.cos(), center[1] + r * a.sin()]
        })
        .collect();
    // Tips a nozzle can draw.
    offset(&offset(&clean(&points), -0.3), 0.5)
}

/// A frame of `width` drawn `inset` inside the border.
fn rim(base: &[Shape], inset: f64, width: f64) -> Shapes {
    minus(&offset(base, -inset), &offset(base, -inset - width))
}

/// Base around letters, one solid piece whatever the gaps between them.
fn contour(letters: &[Shape], margin: f64) -> Shapes {
    let filled = |s: Shapes| -> Shapes {
        let outer: Vec<Vec<IntPoint>> =
            s.into_iter().filter_map(|s| s.into_iter().next()).collect();
        Overlay::from_subj(&outer).overlay(OverlayRule::Subject, FillRule::NonZero)
    };
    let mut last = Shapes::new();
    for close in [1.5, 3.0, 5.0, 8.0, 12.0] {
        last = filled(offset(&offset(letters, margin + close), -close));
        // One piece, and not held by a neck that would snap.
        if last.len() == 1 && offset(&last, -2.0).len() == 1 {
            return last;
        }
    }
    // Words very far apart: a bar through the middle ties them.
    if let Some(r) = Rect::around(&last) {
        let (x, y) = ((r.min[0] + r.max[0]) / 2.0, (r.min[1] + r.max[1]) / 2.0);
        let half = [
            r.width() / 2.0 - margin,
            (r.height() / 2.0 - margin).max(2.0),
        ];
        let bar = rounded([x - half[0], x + half[0]], [y - half[1], y + half[1]], 3.0);
        last = filled(union(&last, &bar));
    }
    last
}

/// Where the lowest (or leftmost) border is along a line: x at height `y`, or
/// y at `x` when `upright`.
fn first_edge(shapes: &[Shape], at: f64, upright: bool) -> Option<f64> {
    let split = |p: &IntPoint| {
        let (x, y) = (f64::from(p.x) / UM, f64::from(p.y) / UM);
        if upright { (x, y) } else { (y, x) }
    };
    let mut best: Option<f64> = None;
    for ring in shapes.iter().flatten() {
        for i in 0..ring.len() {
            let (a, b) = (split(&ring[i]), split(&ring[(i + 1) % ring.len()]));
            if (a.0 <= at) != (b.0 <= at) {
                let v = a.1 + (b.1 - a.1) * (at - a.0) / (b.0 - a.0);
                best = Some(best.map_or(v, |b| b.min(v)));
            }
        }
    }
    best
}

// --- Text ---------------------------------------------------------------

/// Font size the letters are laid out at, before they are scaled, mm.
const DRAWN_AT: f64 = 40.0;

#[derive(Clone)]
struct Line {
    shapes: Shapes,
    rect: Rect,
}

/// Lines of text put together.
struct Stack {
    shapes: Shapes,
    /// How much the name was scaled to fit.
    scale: f64,
    /// Height of a capital in the smallest line, about, mm.
    capital: f64,
}

struct Writer<'a> {
    font: &'a str,
    /// Lines already laid out: the same one is tried at several sizes.
    drawn: HashMap<String, Option<Line>>,
    missing: Vec<String>,
}

impl Writer<'_> {
    fn line(&mut self, text: &str) -> Result<Option<Line>, LoadError> {
        if let Some(line) = self.drawn.get(text) {
            return Ok(line.clone());
        }
        let line = self.draw(text)?;
        self.drawn.insert(text.to_owned(), line.clone());
        Ok(line)
    }

    fn draw(&mut self, text: &str) -> Result<Option<Line>, LoadError> {
        let px = DRAWN_AT * 96.0 / 25.4;
        let text = text
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");
        let font = self
            .font
            .replace('&', "")
            .replace(['<', '>', '"', '\''], "");
        let svg = format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" width="10000" height="10000"><text x="0" y="{px}" font-family="'{font}'" font-size="{px}" text-anchor="middle">{text}</text></svg>"#
        );
        let (shapes, missing) = text_shapes(&svg)?;
        for m in missing {
            if !self.missing.contains(&m) {
                self.missing.push(m);
            }
        }
        Ok(Rect::around(&shapes).map(|rect| Line { shapes, rect }))
    }

    /// Lines one under the other, centered, as large as they go in `room`.
    fn stack(
        &mut self,
        lines: &[String],
        second: (&str, f64),
        room: [f64; 2],
    ) -> Result<Option<Stack>, LoadError> {
        let mut all = Shapes::new();
        let mut smallest = 1.0f64;
        let mut bottom: Option<f64> = None;
        let rows = lines
            .iter()
            .map(|l| (l.as_str(), 1.0))
            .chain((!second.0.is_empty()).then_some(second));
        for (text, mut scale) in rows {
            let Some(line) = self.line(text)? else {
                continue;
            };
            // The small line never ends up wider than the name.
            if scale < 1.0
                && let Some(name) = Rect::around(&all)
            {
                scale = (name.width().max(DRAWN_AT * 2.0) / line.rect.width()).min(scale);
            }
            smallest = smallest.min(scale);
            let center = (line.rect.min[0] + line.rect.max[0]) / 2.0;
            let gap = DRAWN_AT * if scale < 1.0 { 0.2 } else { 0.16 };
            let y = bottom.map_or(0.0, |b| b - gap - line.rect.max[1] * scale);
            bottom = Some(line.rect.min[1] * scale + y);
            all.extend(place(&line.shapes, scale, [-center * scale, y]));
        }
        let Some(r) = Rect::around(&all) else {
            return Ok(None);
        };
        let scale = (room[0] / r.width()).min(room[1] / r.height());
        let center = [
            -(r.min[0] + r.max[0]) / 2.0 * scale,
            -(r.min[1] + r.max[1]) / 2.0 * scale,
        ];
        Ok(Some(Stack {
            shapes: place(&all, scale, center),
            scale,
            capital: DRAWN_AT * CAPITAL * scale * smallest,
        }))
    }

    /// The name and its second line inside `room` (mm), centered on the
    /// origin, with strokes a nozzle can print. Says too if some are still thin.
    fn block(&mut self, o: &MakerOptions, room: [f64; 2]) -> Result<(Shapes, bool), LoadError> {
        let room = [room[0] - 2.0 * MAX_GROW, room[1] - 2.0 * MAX_GROW];
        let text = printable(&o.text, &mut self.missing);
        let second = printable(&o.second, &mut self.missing);
        let second = second.split_whitespace().collect::<Vec<_>>().join(" ");
        let typed: Vec<String> = text
            .lines()
            .map(|l| l.split_whitespace().collect::<Vec<_>>().join(" "))
            .filter(|l| !l.is_empty())
            .collect();
        let ways = if typed.len() == 1 {
            breaks(&typed[0])
        } else {
            vec![typed]
        };
        let mut best: Option<(f64, Stack)> = None;
        for lines in ways {
            // The small line grows when it would be too small to read.
            let mut stack = None;
            for small in [0.55, 0.7, 0.85] {
                stack = self.stack(&lines, (&second, small), room)?;
                if second.is_empty() || stack.as_ref().is_some_and(|s| s.capital > 3.2) {
                    break;
                }
            }
            let Some(stack) = stack else {
                continue;
            };
            // Breaking a name has to be worth it.
            let score = stack.scale * 0.8f64.powi(lines.len() as i32 - 1);
            if best.as_ref().is_none_or(|b| score > b.0) {
                best = Some((score, stack));
            }
        }
        let Some((_, stack)) = best else {
            return Err(LoadError::Svg("no letters to print".into()));
        };
        let (letters, thin) = thicken(&stack.shapes);
        Ok((letters, thin || stack.capital < MIN_CAPITAL))
    }
}

/// Leaves out what can't be a solid letter: emoji are color pictures.
fn printable(text: &str, missing: &mut Vec<String>) -> String {
    text.chars()
        .take(MAX_TEXT)
        .filter(|&c| {
            let joiner = matches!(c, '\u{fe00}'..='\u{fe0f}' | '\u{200d}');
            let emoji = matches!(c, '\u{1f000}'..='\u{1ffff}');
            if emoji && !missing.contains(&c.to_string()) {
                missing.push(c.to_string());
            }
            !joiner && !emoji && (!c.is_control() || c == '\n')
        })
        .collect()
}

/// The name on one line and every way of breaking it into two or three.
fn breaks(line: &str) -> Vec<Vec<String>> {
    let words: Vec<&str> = line.split(' ').collect();
    let n = words.len();
    let mut ways = vec![vec![line.to_owned()]];
    for a in 1..n.min(9) {
        ways.push(vec![words[..a].join(" "), words[a..].join(" ")]);
        for b in a + 1..n.min(9) {
            ways.push(vec![
                words[..a].join(" "),
                words[a..b].join(" "),
                words[b..].join(" "),
            ]);
        }
    }
    ways
}

/// Area, mm², of the strokes thinner than `MIN_STROKE`.
fn thin_area(letters: &[Shape]) -> f64 {
    let r = MIN_STROKE / 2.0;
    // Grown back further than it was shrunk, so sharp corners don't count.
    let sturdy = offset(&offset(letters, -r), r * 2.0);
    area(&minus(letters, &sturdy))
}

/// Gaps inside letters that the plastic would close.
fn closing_gaps(letters: &[Shape]) -> usize {
    letters
        .iter()
        .flat_map(|s| s.iter().skip(1))
        .filter(|hole| {
            let hole = Overlay::from_subj(&vec![(*hole).clone()])
                .overlay(OverlayRule::Subject, FillRule::NonZero);
            offset(&hole, -MIN_GAP / 2.0).is_empty()
        })
        .count()
}

/// Thickens letters just enough to print. The second value says if some
/// stroke is still too thin, or some gap too tight, at this size.
fn thicken(letters: &[Shape]) -> (Shapes, bool) {
    let limit = 0.3 + 0.004 * area(letters);
    let steps = (MAX_GROW / 0.05).round() as i32;
    let mut grown = letters.to_vec();
    for i in 0..=steps {
        grown = offset(letters, f64::from(i) * 0.05);
        if thin_area(&grown) <= limit {
            let closed = closing_gaps(&grown) > 0;
            return (grown, closed);
        }
    }
    (grown, true)
}

// --- Pieces ---------------------------------------------------------------

fn solid(shapes: &[Shape], from: f64, height: f64) -> Mesh {
    let mut lift = Transform::IDENTITY;
    lift.m[2][3] = from as f32;
    extrude(&outlines(shapes), height).transformed(&lift)
}

fn item(base: &[Shape], letters: &[Shape], thick: f64, poses: Vec<Transform>) -> MadeItem {
    let mut parts = vec![MadePart {
        letters: false,
        ring: 0,
        mesh: solid(base, 0.0, thick),
    }];
    if !letters.is_empty() {
        parts.push(MadePart {
            letters: true,
            ring: 0,
            mesh: solid(letters, thick, LETTER_HEIGHT),
        });
    }
    MadeItem {
        foot: false,
        parts,
        poses,
    }
}

/// A plate drawn upright (Y up from 0) standing in its feet, leaning back `lean` degrees.
fn standing(lean: f64) -> Transform {
    let (s, c) = (90.0 - lean).to_radians().sin_cos();
    let (s, c) = (s as f32, c as f32);
    Transform {
        m: [
            [1.0, 0.0, 0.0, 0.0],
            [0.0, c, -s, 0.0],
            [0.0, s, c, SLOT_FLOOR as f32],
        ],
    }
}

/// The two feet of a standing plate `thick` and `tall`, at `x` either side of the middle.
/// Drawn from the side, so the slot prints upright, without supports.
fn feet(thick: f64, tall: f64, lean: f64, x: f64) -> MadeItem {
    let (s, c) = (90.0 - lean).to_radians().sin_cos();
    let side = |along: f64, out: f64| [along * c - out * s, along * s + out * c + SLOT_FLOOR];
    let (front, back) = (thick + 10.0, (tall * 0.42).clamp(16.0, 70.0));
    let top = SLOT_FLOOR + SLOT;
    let body = [
        [-front, 0.0],
        [back, 0.0],
        [back, 3.0],
        [5.0 + SLOT * c, top],
        [-thick - 5.0, top],
        [-front, 4.0],
    ];
    let (near, far) = (-SLOT_PLAY / 2.0, thick + SLOT_PLAY / 2.0);
    let slot = [
        side(0.0, near),
        side(SLOT * 3.0, near),
        side(SLOT * 3.0, far),
        side(0.0, far),
    ];
    let profile = minus(&clean(&body), &clean(&slot));
    let pose = |x: f64| Transform {
        m: [
            [0.0, 0.0, 1.0, (x - FOOT_WIDTH / 2.0) as f32],
            [1.0, 0.0, 0.0, 0.0],
            [0.0, 1.0, 0.0, 0.0],
        ],
    };
    MadeItem {
        foot: true,
        parts: vec![MadePart {
            letters: false,
            ring: 0,
            mesh: solid(&profile, 0.0, FOOT_WIDTH),
        }],
        poses: vec![pose(-x), pose(x)],
    }
}

/// The piece a person asked for, as solids ready to slice.
pub fn make(o: &MakerOptions) -> Result<MadePiece, LoadError> {
    let (min, max) = o.kind.sizes();
    if !(min..=max).contains(&o.size) {
        return Err(LoadError::Svg(format!("size {} out of range", o.size)));
    }
    let mut writer = Writer {
        font: &o.font,
        drawn: HashMap::new(),
        missing: Vec::new(),
    };
    let (items, thin) = match o.kind {
        MakerKind::Secret => secret(o, &mut writer)?,
        MakerKind::Keychain => keychain(o, &mut writer)?,
        MakerKind::DeskSign => desk_sign(o, &mut writer)?,
        MakerKind::DoorSign => door_sign(o, &mut writer)?,
        MakerKind::CakeTopper => cake_topper(o, &mut writer)?,
        MakerKind::Medal => medal(o, &mut writer)?,
        MakerKind::Trophy => trophy(o, &mut writer)?,
    };
    Ok(MadePiece {
        items,
        thin,
        missing: writer.missing,
    })
}

type Made = Result<(Vec<MadeItem>, bool), LoadError>;
const FLAT: [Transform; 1] = [Transform::IDENTITY];

/// Gap between two rings that turn, mm.
const RING_PLAY: f64 = 0.35;
/// How far the ridge of a ring goes into the groove of the next: it can't fall out.
const RIDGE: f64 = 1.1;

/// One ring of a secret key ring, from `near` to `far`. Each border is a shallow V,
/// so it holds its neighbours and prints without supports. The edge on the plate is
/// cut back, because the first layer spreads and would glue the rings together.
fn turning(near: Option<f64>, far: Option<f64>, edge: f64, thick: f64) -> Mesh {
    let heights = [0.0, 0.4, thick / 2.0, thick];
    let ridge = |z: f64| RIDGE * (1.0 - (z - thick / 2.0).abs() / (thick / 2.0));
    let back = |z: f64| if z == 0.0 { 0.25 } else { 0.0 };
    let point = |r: f64, z: f64| (r as f32, z as f32);
    let outside: Vec<_> = heights
        .iter()
        .map(|&z| match far {
            Some(r) => point(r - RING_PLAY / 2.0 + ridge(z) - back(z), z),
            None => point(edge, z),
        })
        .collect();
    let Some(near) = near else {
        let mut profile = vec![(0.0, 0.0)];
        profile.extend(outside);
        profile.push((0.0, thick as f32));
        return lathe(&profile, 144);
    };
    let mut profile = outside;
    profile.extend(
        heights
            .iter()
            .rev()
            .map(|&z| point(near + RING_PLAY / 2.0 + ridge(z) + back(z), z)),
    );
    lathe_closed(&profile, 144)
}

fn secret(o: &MakerOptions, w: &mut Writer) -> Made {
    const THICK: f64 = 4.4;
    const LOOP: f64 = 7.8;
    const BAR: f64 = 1.5;
    let r = (o.size - LOOP) / 2.0;
    let inside = r - 1.2;
    let disc = circle([0.0, 0.0], inside);
    let (mut letters, mut thin) = (Shapes::new(), false);
    for wide in [1.9, 1.78, 1.64, 1.5, 1.36] {
        (letters, thin) = w.block(o, [inside * wide, inside * 0.95])?;
        if minus(&letters, &disc).is_empty() {
            break;
        }
    }
    let name = Rect::around(&letters).ok_or_else(|| LoadError::Svg("empty piece".into()))?;
    // Bars fill the rest: turned, they look like a maze and hide where the name was.
    let mut front = letters;
    for side in [-1.0, 1.0] {
        let mut y = if side > 0.0 {
            name.max[1]
        } else {
            -name.min[1]
        } + 1.4;
        while y + BAR < inside {
            let (a, b) = (side * y, side * (y + BAR));
            let bar = [[-r, a], [r, a], [r, b], [-r, b]];
            front = union(&front, &clean(&bar));
            y += 2.0 * BAR;
        }
    }
    front = combine(&front, &disc, OverlayRule::Intersect);

    let count = (((r - 12.8) / 6.0).round() as usize).max(1) + 1;
    let (first, last) = (7.0, r - 5.8);
    let cuts: Vec<f64> = (0..count)
        .map(|i| first + (last - first) * i as f64 / (count - 1) as f64)
        .collect();
    let mut parts = Vec::new();
    for i in 0..=count {
        let near = i.checked_sub(1).map(|i| cuts[i]);
        let far = cuts.get(i).copied();
        let ring = if far.is_some() { i + 1 } else { 0 };
        let mut mesh = turning(near, far, r, THICK);
        if far.is_none() {
            let eye = [0.0, r + LOOP - 4.8];
            let tab = [
                [-4.8, r - 2.5],
                [4.8, r - 2.5],
                [4.8, eye[1]],
                [-4.8, eye[1]],
            ];
            let tab = minus(
                &union(&clean(&tab), &circle(eye, 4.8)),
                &circle(eye, KEY_RING),
            );
            mesh = boolean(&mesh, &solid(&tab, 0.0, THICK), BoolOp::Union)
                .map_err(|e| LoadError::Svg(e.to_string()))?;
        }
        parts.push(MadePart {
            letters: false,
            ring,
            mesh,
        });
        let mut room = circle([0.0, 0.0], far.map_or(inside, |f| f - 0.4));
        if let Some(near) = near {
            room = minus(&room, &circle([0.0, 0.0], near + 0.4));
        }
        let cut = combine(&front, &room, OverlayRule::Intersect);
        // Slivers left by a cut would break off in a pocket.
        let cut = offset(&offset(&cut, -0.3), 0.3);
        if !cut.is_empty() {
            parts.push(MadePart {
                letters: true,
                ring,
                mesh: solid(&cut, THICK, LETTER_HEIGHT),
            });
        }
    }
    parts.sort_by_key(|p| p.letters);
    let item = MadeItem {
        foot: false,
        parts,
        poses: FLAT.to_vec(),
    };
    Ok((vec![item], thin))
}

fn keychain(o: &MakerOptions, w: &mut Writer) -> Made {
    let ring = KEY_RING + CONTOUR;
    let lines = if o.second.trim().is_empty() { 0.4 } else { 0.5 };
    let (letters, thin) = w.block(
        o,
        [
            o.size - 2.0 * CONTOUR - 2.0 * KEY_RING - 2.5,
            o.size * lines,
        ],
    )?;
    let base = contour(&letters, CONTOUR);
    let r = Rect::around(&base).ok_or_else(|| LoadError::Svg("empty piece".into()))?;
    let middle = (r.min[1] + r.max[1]) / 2.0;
    // The ring goes where the base sticks out the most, near the middle.
    let (mut at, mut cost) = ([r.min[0], middle], f64::MAX);
    for i in 0..=20 {
        let y = r.min[1] + r.height() * (0.2 + 0.6 * f64::from(i) / 20.0);
        if let Some(x) = first_edge(&base, y, false) {
            let c = x - r.min[0] + 0.6 * (y - middle).abs();
            if c < cost {
                (at, cost) = ([x - KEY_RING, y], c);
            }
        }
    }
    // Shrunk back after growing, so the ring runs into the base in a curve.
    let joined = union(&base, &circle(at, ring));
    let joined = offset(&offset(&joined, 2.0), -2.0);
    let base = minus(&joined, &circle(at, KEY_RING));
    Ok((vec![item(&base, &letters, 2.4, FLAT.to_vec())], thin))
}

fn desk_sign(o: &MakerOptions, w: &mut Writer) -> Made {
    const THICK: f64 = 3.0;
    const LEAN: f64 = 15.0;
    let edge = 6.0;
    let tall = if o.second.trim().is_empty() {
        0.3
    } else {
        0.38
    };
    let (letters, thin) = w.block(o, [o.size - 2.0 * edge - 3.0, o.size * tall])?;
    let r = Rect::around(&letters).ok_or_else(|| LoadError::Svg("empty piece".into()))?;
    let high = (r.height() + 2.0 * edge).max(24.0);
    let x = [-o.size / 2.0, o.size / 2.0];
    let foot = SLOT + 1.0;
    let base = rounded(x, [0.0, foot + high], 5.0);
    // The frame stays above the feet, which hold the bare strip under it.
    let panel = rounded(x, [foot, foot + high], 5.0);
    let front = union(
        &rim(&panel, 1.2, 1.6),
        &place(&letters, 1.0, [0.0, foot + high / 2.0]),
    );
    Ok((
        vec![
            item(&base, &front, THICK, vec![standing(LEAN)]),
            feet(THICK, foot + high, LEAN, o.size * 0.32),
        ],
        thin,
    ))
}

fn door_sign(o: &MakerOptions, w: &mut Writer) -> Made {
    let screw = if o.holes { 9.0 } else { 0.0 };
    let edge = 7.0;
    let tall = if o.second.trim().is_empty() {
        0.3
    } else {
        0.38
    };
    let (letters, thin) = w.block(o, [o.size - 2.0 * (edge + screw) - 2.0, o.size * tall])?;
    let r = Rect::around(&letters).ok_or_else(|| LoadError::Svg("empty piece".into()))?;
    let high = (r.height() + 2.0 * edge).max(30.0) / 2.0;
    let x = o.size / 2.0;
    let mut base = rounded([-x, x], [-high, high], 6.0);
    let front = union(&rim(&base, 1.2, 1.8), &letters);
    if o.holes {
        for x in [-x + 9.0, x - 9.0] {
            base = minus(&base, &circle([x, 0.0], 2.2));
        }
    }
    Ok((vec![item(&base, &front, 3.0, FLAT.to_vec())], thin))
}

fn cake_topper(o: &MakerOptions, w: &mut Writer) -> Made {
    let (letters, thin) = w.block(o, [o.size - 2.0 * CONTOUR, o.size * 0.55])?;
    let mut base = contour(&letters, CONTOUR);
    let r = Rect::around(&base).ok_or_else(|| LoadError::Svg("empty piece".into()))?;
    let long = (o.size * 0.45).clamp(50.0, 75.0);
    let middle = (r.min[0] + r.max[0]) / 2.0;
    let spread = r.width() * 0.24;
    let spikes = if r.width() < 40.0 {
        vec![middle]
    } else {
        vec![middle - spread, middle + spread]
    };
    for x in spikes {
        let half = 2.2;
        let edge = |x| first_edge(&base, x, true).unwrap_or(r.min[1]);
        let top = edge(x - half).max(edge(x)).max(edge(x + half)) + 2.0;
        let tip = r.min[1] - long;
        let spike = [
            [x - half, top],
            [x - half, tip + 8.0],
            [x - 0.6, tip],
            [x + 0.6, tip],
            [x + half, tip + 8.0],
            [x + half, top],
        ];
        base = union(&base, &clean(&spike));
    }
    Ok((vec![item(&base, &letters, 2.4, FLAT.to_vec())], thin))
}

fn medal(o: &MakerOptions, w: &mut Writer) -> Made {
    let r = o.size / 2.0;
    let inside = r - 1.0 - 2.0;
    // The text sits under the star, in the widest part of the disc.
    let under = [0.0, -inside * 0.13];
    let field = circle([0.0, 0.0], inside - 1.0);
    let (mut letters, mut thin) = (Shapes::new(), false);
    for wide in [1.72, 1.56, 1.4, 1.24] {
        (letters, thin) = w.block(o, [inside * wide, inside * 0.9])?;
        letters = place(&letters, 1.0, under);
        if minus(&letters, &field).is_empty() {
            break;
        }
    }
    let (half, slot) = ((r * 0.5).clamp(11.0, 17.0), 4.0);
    let top = r + slot + 2.4;
    let loop_ = rounded([-half, half], [r * 0.6, top], 3.0);
    let ribbon = rounded(
        [-half + 2.8, half - 2.8],
        [top - 2.4 - slot, top - 2.4],
        1.2,
    );
    let disc = circle([0.0, 0.0], r);
    let front = union(
        &union(
            &rim(&disc, 1.0, 2.0),
            &star([0.0, inside * 0.64], inside * 0.22),
        ),
        &letters,
    );
    let base = minus(&union(&disc, &loop_), &ribbon);
    Ok((vec![item(&base, &front, 2.8, FLAT.to_vec())], thin))
}

fn trophy(o: &MakerOptions, w: &mut Writer) -> Made {
    const THICK: f64 = 4.0;
    let h = o.size - SLOT;
    let at = |y: f64| SLOT + y * h;
    let (wide, sign) = (0.3 * h, 0.25 * h);
    let (letters, thin) = w.block(o, [2.0 * wide - 7.0, sign - 7.0])?;
    // Right side of the cup from the plinth up; the left one mirrors it.
    let mut side: Points = vec![
        [0.17 * h, at(0.25)],
        [0.17 * h, at(0.29)],
        [0.12 * h, at(0.31)],
    ];
    side.extend((0..=12).map(|i| {
        let t = f64::from(i) / 12.0;
        let y = 0.31 + 0.17 * t;
        [h * (0.035 + 0.06 * (1.0 - t).powi(3)), at(y)]
    }));
    side.extend((0..=24).map(|i| {
        let a = -FRAC_PI_2 + FRAC_PI_2 * f64::from(i) / 24.0;
        [h * (0.035 + 0.205 * a.cos()), at(0.78 + 0.3 * a.sin())]
    }));
    side.extend([
        [0.255 * h, at(0.94)],
        [0.285 * h, at(0.95)],
        [0.285 * h, at(1.0)],
    ]);
    let mut cup = side.clone();
    cup.extend(side.iter().rev().map(|p| [-p[0], p[1]]));
    let cup = clean(&cup);
    let mut handles = Shapes::new();
    for s in [-1.0, 1.0] {
        let c = [s * 0.25 * h, at(0.765)];
        let ring = |k: f64| clean(&arc(c, [0.14 * h - k, 0.125 * h - k], 0.0, TAU, 72));
        handles = union(&handles, &minus(&ring(0.0), &ring(0.036 * h)));
    }
    let plinth = rounded([-wide, wide], [0.0, at(0.25)], 3.0);
    let base = offset(&offset(&union(&union(&cup, &handles), &plinth), 0.8), -0.8);
    let panel = rounded([-wide, wide], [SLOT + 0.5, at(0.25)], 3.0);
    let band = rounded([-0.255 * h, 0.255 * h], [at(0.963), at(0.987)], 1.0);
    let front = union(
        &union(&rim(&panel, 1.0, 1.4), &band),
        &union(
            &star([0.0, at(0.74)], 0.13 * h),
            &place(&letters, 1.0, [0.0, SLOT + 0.25 + sign / 2.0]),
        ),
    );
    Ok((
        vec![
            item(&base, &front, THICK, vec![standing(0.0)]),
            feet(THICK, o.size * 0.7, 0.0, wide * 0.66),
        ],
        thin,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fonts::FAMILIES;

    fn options(kind: MakerKind, text: &str, font: &str) -> MakerOptions {
        let (min, max) = kind.sizes();
        MakerOptions {
            kind,
            text: text.into(),
            second: String::new(),
            font: font.into(),
            size: (min + (max - min) * 0.4).round(),
            holes: true,
        }
    }

    #[test]
    fn every_piece_is_closed_flat_and_within_its_size() {
        use rayon::prelude::*;
        let names = ["Jó", "Conceição", "Maria Fernanda", "Zoë & Łukasz", "i"];
        let all: Vec<_> = MakerKind::ALL
            .into_iter()
            .flat_map(|k| names.into_iter().map(move |n| (k, n)))
            .flat_map(|(k, n)| FAMILIES.into_iter().map(move |f| (k, n, f)))
            .collect();
        all.into_par_iter().for_each(|(kind, text, font)| {
            let what = format!("{kind:?} {text} {font}");
            let mut o = options(kind, text, font);
            if matches!(kind, MakerKind::Medal | MakerKind::Trophy) {
                o.second = "12/03/2027".into();
            }
            let made = make(&o).unwrap();
            assert!(made.missing.is_empty(), "{what}: {:?}", made.missing);
            for item in &made.items {
                for part in &item.parts {
                    let r = part.mesh.report();
                    assert!(r.is_watertight && !r.is_inverted, "{what}: {r:?}");
                    let start = if part.letters { 2.3 } else { -0.01 };
                    assert!(r.bounds.min.z >= start, "{what}: {:?}", r.bounds);
                }
                for base in item.parts.iter().filter(|p| !p.letters) {
                    assert_eq!(crate::split_parts(&base.mesh).len(), 1, "{what}");
                }
            }
            let b = made.items[0].colors()[0].1.bounds().unwrap().size();
            let upright = matches!(kind, MakerKind::Trophy | MakerKind::Secret);
            let side = if upright { b.y } else { b.x };
            assert!(f64::from(side) <= o.size + 1.0, "{what}: {b:?}");
        });
    }

    #[test]
    fn the_fonts_offered_are_the_ones_in_the_app() {
        let known = crate::font_families();
        for font in FAMILIES {
            assert!(known.iter().any(|f| f == font), "{font}");
        }
    }

    #[test]
    fn letters_stay_on_their_base() {
        for kind in MakerKind::ALL {
            for font in FAMILIES {
                let made = make(&options(kind, "Guilherme", font)).unwrap();
                let colors = made.items[0].colors();
                let [(false, base), (true, letters)] = colors.as_slice() else {
                    panic!("a base and its letters")
                };
                let (b, l) = (base.bounds().unwrap(), letters.bounds().unwrap());
                assert!(b.min.x < l.min.x && l.max.x < b.max.x, "{kind:?} {font}");
                assert!(b.min.y < l.min.y && l.max.y < b.max.y, "{kind:?} {font}");
                assert!((l.min.z - b.max.z).abs() < 1e-4);
            }
        }
    }

    #[test]
    fn strokes_of_a_common_name_are_thick_enough_in_every_font() {
        for kind in MakerKind::ALL {
            for font in FAMILIES {
                for text in ["Ana", "João", "Beatriz"] {
                    let (min, max) = kind.sizes();
                    let mut o = options(kind, text, font);
                    o.size = (min + max) / 2.0;
                    assert!(!make(&o).unwrap().thin, "{kind:?} {font} {text}");
                }
            }
        }
    }

    #[test]
    fn the_rings_turn_and_never_come_apart() {
        for size in [48.0, 58.0, 90.0] {
            let mut o = options(MakerKind::Secret, "Gustavo", "Lilita One");
            o.size = size;
            let made = make(&o).unwrap();
            let bases: Vec<_> = made.items[0].parts.iter().filter(|p| !p.letters).collect();
            assert!(bases.len() >= 3, "{size}");
            let shared = |a: &Mesh, b: &Mesh| {
                crate::boolean(a, b, BoolOp::Intersect).map_or(0.0, |m| m.report().volume_mm3)
            };
            for pair in bases.windows(2) {
                let (inner, outer) = (&pair[0].mesh, &pair[1].mesh);
                let (s, c) = 1.1f32.sin_cos();
                let mut turned = Transform::IDENTITY;
                (turned.m[0][0], turned.m[0][1]) = (c, -s);
                (turned.m[1][0], turned.m[1][1]) = (s, c);
                assert!(shared(&inner.transformed(&turned), outer) < 0.01, "{size}");
                // Pushed out of the plate either way, the ridge stops it.
                for z in [1.2, -1.2] {
                    let mut pushed = Transform::IDENTITY;
                    pushed.m[2][3] = z;
                    assert!(shared(&inner.transformed(&pushed), outer) > 1.0, "{size}");
                }
            }
        }
    }

    #[test]
    fn a_name_too_long_for_the_size_is_reported() {
        let mut o = options(
            MakerKind::Keychain,
            "Wolfeschlegelsteinhausenbergerdorff",
            "Fredoka",
        );
        o.size = 40.0;
        assert!(make(&o).unwrap().thin);
    }

    #[test]
    fn a_long_name_breaks_into_lines_and_a_short_one_does_not() {
        let high = |text: &str| {
            let made = make(&options(MakerKind::DoorSign, text, "Fredoka")).unwrap();
            made.items[0].parts[0].mesh.bounds().unwrap().size().y
        };
        assert!(high("Ana Clara de Albuquerque") > high("Ana Clara de Albuquerque\n") - 1e-3);
        let mut w = Writer {
            font: "Fredoka",
            drawn: HashMap::new(),
            missing: Vec::new(),
        };
        let o = options(MakerKind::DoorSign, "Ana Clara de Albuquerque", "Fredoka");
        let (broken, _) = w.block(&o, [130.0, 40.0]).unwrap();
        let single = w
            .stack(
                &["Ana Clara de Albuquerque".into()],
                ("", 0.55),
                [130.0, 40.0],
            )
            .unwrap()
            .unwrap();
        let tall = |s: &[Shape]| Rect::around(s).unwrap().height();
        assert!(tall(&broken) > 1.8 * tall(&single.shapes));
    }

    #[test]
    fn the_piece_fits_its_feet() {
        let made = make(&options(MakerKind::DeskSign, "Ana", "Fredoka")).unwrap();
        let [plate, foot] = made.items.as_slice() else {
            panic!("a plate and its feet")
        };
        assert_eq!(foot.poses.len(), 2);
        let plate_up = plate.parts[0].mesh.transformed(&plate.poses[0]);
        for pose in &foot.poses {
            let foot_up = foot.parts[0].mesh.transformed(pose);
            assert!(foot_up.bounds().unwrap().min.z.abs() < 1e-3);
            // Nothing of the plate inside the foot.
            let both = crate::boolean(&plate_up, &foot_up, crate::BoolOp::Intersect);
            let shared = both.map_or(0.0, |m| m.report().volume_mm3);
            assert!(shared < 0.5, "{shared}");
        }
    }

    #[test]
    fn emoji_and_empty_names_are_handled() {
        let made = make(&options(MakerKind::Keychain, "Ana 🎉", "Fredoka")).unwrap();
        assert_eq!(made.missing, ["🎉"]);
        assert!(make(&options(MakerKind::Keychain, " \n ", "Fredoka")).is_err());
        assert!(make(&options(MakerKind::Keychain, "🎉", "Fredoka")).is_err());
        let mut o = options(MakerKind::Medal, "Ana", "Fredoka");
        o.size = 500.0;
        assert!(make(&o).is_err());
    }
}
