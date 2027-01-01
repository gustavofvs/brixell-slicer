//! SVG drawings made solid (Orca's "import SVG"): every filled shape and
//! stroke is flattened into outlines, holes and overlaps resolved with the
//! shape's fill rule, then pushed up into a part. One SVG pixel is 1/96 inch,
//! as in browsers; the drawing's Y axis points down, so it is flipped to read
//! the right way on the bed.

use std::sync::{Arc, LazyLock};

use crate::extrude::{Outline, extrude};
use crate::{LoadError, LoadedObject};
use i_overlay::core::fill_rule::FillRule;
use i_overlay::core::overlay::Overlay;
use i_overlay::core::overlay_rule::OverlayRule;
use i_overlay::i_float::int::point::IntPoint;
use usvg::FontdbResolver;
use usvg::fontdb::Database;
use usvg::tiny_skia_path::{self, PathSegment, Point};

/// Thickness of an imported drawing, mm. Scale Z on the plate to change it.
pub const DEFAULT_DEPTH: f64 = 3.0;
const MM_PER_PX: f64 = 25.4 / 96.0;
/// Curves become straight pieces no farther than this from the curve, mm.
const TOLERANCE: f64 = 0.02;
/// Outlines go through the overlay in integer micrometres.
const SCALE: f64 = 1000.0;

fn bad(what: impl std::fmt::Display) -> LoadError {
    LoadError::Svg(what.to_string())
}

/// The app's fonts and the computer's, read once on first use (text in drawings and 3D text).
pub(crate) static SYSTEM_FONTS: LazyLock<Arc<Database>> = LazyLock::new(|| {
    let mut db = Database::new();
    // The app's own fonts first, so a name looks the same on every computer.
    for font in crate::fonts::DATA {
        db.load_font_data(font.to_vec());
    }
    db.load_system_fonts();
    Arc::new(db)
});
static FONTS: LazyLock<FontdbResolver> =
    LazyLock::new(|| FontdbResolver::new(|| SYSTEM_FONTS.clone()));

pub fn parse(bytes: &[u8], name: &str) -> Result<Vec<LoadedObject>, LoadError> {
    parse_with_depth(bytes, name, DEFAULT_DEPTH)
}

pub(crate) fn parse_with_depth(
    bytes: &[u8],
    name: &str,
    depth: f64,
) -> Result<Vec<LoadedObject>, LoadError> {
    let tree = read(bytes)?;
    let mut shapes: Vec<Vec<Vec<IntPoint>>> = Vec::new();
    collect(tree.root(), &mut shapes);
    let mesh = extrude(&outlines(&shapes), depth);
    if mesh.triangles.is_empty() {
        return Err(bad("the drawing has no filled shapes or lines"));
    }
    Ok(vec![LoadedObject {
        name: name.to_owned(),
        mesh,
        extras: Default::default(),
    }])
}

fn read(bytes: &[u8]) -> Result<usvg::Tree, LoadError> {
    // Pictures inside the drawing are never fetched (no file or web reads).
    let resolvers = usvg::Resolvers {
        image_href: usvg::ImageHrefResolver {
            resolve_data: Box::new(|_, _, _, _| None),
            resolve_string: Box::new(|_, _, _| None),
        },
        font: &*FONTS,
    };
    usvg::Tree::from_data(bytes, &usvg::Options::default(), &resolvers).map_err(bad)
}

/// Flat shapes in mm, out of µm.
pub(crate) fn outlines(shapes: &[Shape]) -> Vec<Outline> {
    let mm = |p: &IntPoint| [f64::from(p.x) / SCALE, f64::from(p.y) / SCALE];
    shapes
        .iter()
        .map(|shape| shape.iter().map(|c| c.iter().map(mm).collect()).collect())
        .collect()
}

/// One flat shape in µm with Y up: the outer border, then its holes.
pub(crate) type Shape = Vec<Vec<IntPoint>>;

/// The area of a drawing that holds only text, as one set of shapes, and the
/// characters no font here can draw.
pub(crate) fn text_shapes(svg: &str) -> Result<(Vec<Shape>, Vec<String>), LoadError> {
    fn missing(group: &usvg::Group, out: &mut Vec<String>) {
        for node in group.children() {
            match node {
                usvg::Node::Group(g) => missing(g, out),
                usvg::Node::Text(t) => out.extend(
                    t.layouted()
                        .iter()
                        .flat_map(|s| &s.positioned_glyphs)
                        .filter(|g| g.id.0 == 0 && !g.text.trim().is_empty())
                        .map(|g| g.text.clone()),
                ),
                _ => {}
            }
        }
    }
    let tree = read(svg.as_bytes())?;
    let (mut shapes, mut unknown) = (Vec::new(), Vec::new());
    collect(tree.root(), &mut shapes);
    missing(tree.root(), &mut unknown);
    let borders: Vec<Vec<IntPoint>> = shapes.into_iter().flatten().collect();
    let whole = Overlay::from_subj(&borders).overlay(OverlayRule::Subject, FillRule::NonZero);
    Ok((whole, unknown))
}

/// Walks the drawing, adding each path's filled area (and its stroke, as an area).
fn collect(group: &usvg::Group, out: &mut Vec<Vec<Vec<IntPoint>>>) {
    for node in group.children() {
        match node {
            usvg::Node::Group(g) => collect(g, out),
            usvg::Node::Text(t) => collect(t.flattened(), out),
            usvg::Node::Path(p) if p.is_visible() => {
                let ts = p.abs_transform();
                if let Some(fill) = p.fill() {
                    let rule = match fill.rule() {
                        usvg::FillRule::NonZero => FillRule::NonZero,
                        usvg::FillRule::EvenOdd => FillRule::EvenOdd,
                    };
                    if let Some(data) = p.data().clone().transform(ts) {
                        out.extend(area(&data, rule));
                    }
                }
                if let Some(stroke) = p.stroke() {
                    let scale = ts.get_scale();
                    let res = (scale.0.max(scale.1)).max(1.0);
                    if let Some(data) = p
                        .data()
                        .stroke(&stroke.to_tiny_skia(), res)
                        .and_then(|d| d.transform(ts))
                    {
                        out.extend(area(&data, FillRule::NonZero));
                    }
                }
            }
            _ => {}
        }
    }
}

/// Outlines of a path's area, in µm with Y up.
fn area(path: &tiny_skia_path::Path, rule: FillRule) -> Vec<Vec<Vec<IntPoint>>> {
    let contours = flatten(path);
    if contours.is_empty() {
        return Vec::new();
    }
    Overlay::from_subj(&contours).overlay(OverlayRule::Subject, rule)
}

fn to_int(p: Point) -> IntPoint {
    let x = f64::from(p.x) * MM_PER_PX * SCALE;
    let y = -f64::from(p.y) * MM_PER_PX * SCALE;
    IntPoint::new(x.round() as i32, y.round() as i32)
}

/// Pieces a curve needs to stay within the tolerance (from its control polygon).
fn pieces(points: &[Point]) -> usize {
    let len: f64 = points
        .windows(2)
        .map(|w| f64::from(w[0].distance(w[1])) * MM_PER_PX)
        .sum();
    ((len / (8.0 * TOLERANCE).sqrt()).sqrt() * 2.0)
        .ceil()
        .clamp(2.0, 256.0) as usize
}

fn flatten(path: &tiny_skia_path::Path) -> Vec<Vec<IntPoint>> {
    let mut contours = Vec::new();
    let mut current: Vec<IntPoint> = Vec::new();
    let mut last = Point::zero();
    let push = |c: &mut Vec<IntPoint>, p: Point| {
        let q = to_int(p);
        if c.last() != Some(&q) {
            c.push(q);
        }
    };
    let close = |c: &mut Vec<IntPoint>, contours: &mut Vec<Vec<IntPoint>>| {
        if c.len() > 1 && c.first() == c.last() {
            c.pop();
        }
        if c.len() >= 3 {
            contours.push(std::mem::take(c));
        } else {
            c.clear();
        }
    };
    for seg in path.segments() {
        match seg {
            PathSegment::MoveTo(p) => {
                close(&mut current, &mut contours);
                push(&mut current, p);
                last = p;
            }
            PathSegment::LineTo(p) => {
                push(&mut current, p);
                last = p;
            }
            PathSegment::QuadTo(c, p) => {
                let n = pieces(&[last, c, p]);
                for i in 1..=n {
                    let t = i as f32 / n as f32;
                    let u = 1.0 - t;
                    let x = u * u * last.x + 2.0 * u * t * c.x + t * t * p.x;
                    let y = u * u * last.y + 2.0 * u * t * c.y + t * t * p.y;
                    push(&mut current, Point::from_xy(x, y));
                }
                last = p;
            }
            PathSegment::CubicTo(c1, c2, p) => {
                let n = pieces(&[last, c1, c2, p]);
                for i in 1..=n {
                    let t = i as f32 / n as f32;
                    let u = 1.0 - t;
                    let (a, b, c, d) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
                    let x = a * last.x + b * c1.x + c * c2.x + d * p.x;
                    let y = a * last.y + b * c1.y + c * c2.y + d * p.y;
                    push(&mut current, Point::from_xy(x, y));
                }
                last = p;
            }
            PathSegment::Close => close(&mut current, &mut contours),
        }
    }
    close(&mut current, &mut contours);
    contours
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_ring_with_a_hole_becomes_a_solid_washer() {
        // 96 px = 1 inch = 25.4 mm square with a 48 px hole (even-odd).
        let svg = r#"<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
            <path fill-rule="evenodd" fill="black"
              d="M0 0 H96 V96 H0 Z M24 24 H72 V72 H24 Z"/>
        </svg>"#;
        let objs = parse(svg.as_bytes(), "logo").unwrap();
        let r = objs[0].mesh.report();
        assert!(r.is_watertight && !r.is_inverted);
        let side = 25.4;
        let expected = (side * side - (side / 2.0) * (side / 2.0)) * DEFAULT_DEPTH;
        assert!(
            (r.volume_mm3 - expected).abs() / expected < 0.01,
            "{} vs {expected}",
            r.volume_mm3
        );
    }

    #[test]
    fn circles_and_strokes_count_too() {
        let svg = r#"<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
            <circle cx="50" cy="50" r="40" fill="red"/>
            <line x1="0" y1="0" x2="96" y2="0" stroke="black" stroke-width="9.6"/>
        </svg>"#;
        let m = &parse(svg.as_bytes(), "x").unwrap()[0].mesh;
        let r = m.report();
        let circle = std::f64::consts::PI * (40.0 * MM_PER_PX).powi(2);
        let line = 25.4 * 2.54;
        let expected = (circle + line) * DEFAULT_DEPTH;
        assert!(
            (r.volume_mm3 - expected).abs() / expected < 0.02,
            "{} vs {expected}",
            r.volume_mm3
        );
        // Y is flipped: the line at the top of the drawing is the highest Y.
        let b = m.bounds().unwrap();
        assert!(b.max.y > -0.1 && b.max.y < 1.4);
    }

    #[test]
    fn a_drawing_with_nothing_filled_is_refused() {
        let svg = r#"<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" fill="none"/></svg>"#;
        assert!(parse(svg.as_bytes(), "x").is_err());
    }
}
