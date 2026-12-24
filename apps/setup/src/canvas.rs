//! Draws shapes and text in memory, in the window's own units; `scale` turns
//! them into pixels. No graphics card involved, so it opens at once anywhere.

use rustybuzz::ttf_parser::{GlyphId, OutlineBuilder};
use rustybuzz::{Face, UnicodeBuffer};
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
use tiny_skia::{
    Color, FillRule, GradientStop, LineCap, Paint, Path, PathBuilder, Pixmap, PixmapPaint, Point,
    RadialGradient, Rect, Shader, SpreadMode, Stroke, Transform,
};

static INTER: &[u8] = include_bytes!("../assets/Inter.ttf");

#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct Area {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl Area {
    pub const fn new(x: f32, y: f32, w: f32, h: f32) -> Self {
        Self { x, y, w, h }
    }
    pub fn holds(&self, (x, y): (f32, f32)) -> bool {
        x >= self.x && x < self.x + self.w && y >= self.y && y < self.y + self.h
    }
    pub fn grown(&self, by: f32) -> Self {
        Self::new(
            self.x - by,
            self.y - by,
            self.w + by * 2.0,
            self.h + by * 2.0,
        )
    }
}

/// A color as 0xRRGGBB with its opacity.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ink(pub u32, pub f32);

impl Ink {
    pub fn fade(self, by: f32) -> Self {
        Self(self.0, self.1 * by.clamp(0.0, 1.0))
    }
    /// The color between this one and another.
    pub fn mix(self, to: Self, k: f32) -> Self {
        let channel = |s: u32| {
            let a = ((self.0 >> s) & 255) as f32;
            let b = ((to.0 >> s) & 255) as f32;
            ((a + (b - a) * k).round() as u32) << s
        };
        Self(
            channel(16) | channel(8) | channel(0),
            self.1 + (to.1 - self.1) * k,
        )
    }
    fn color(self) -> Color {
        let [_, r, g, b] = self.0.to_be_bytes();
        Color::from_rgba8(r, g, b, (self.1.clamp(0.0, 1.0) * 255.0).round() as u8)
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Type {
    pub size: f32,
    pub weight: f32,
    /// Extra space between letters, in ems.
    pub tracking: f32,
}

impl Type {
    pub const fn new(size: f32, weight: f32, tracking: f32) -> Self {
        Self {
            size,
            weight,
            tracking,
        }
    }
}

struct Line {
    /// At the size it is drawn, from the baseline; `None` for blank text.
    path: Option<Path>,
    width: f32,
}

/// Turns text into outlines and remembers them: the same words show for many frames.
#[derive(Default)]
struct Writer {
    lines: HashMap<(String, [u32; 3]), Rc<Line>>,
}

struct Outline<'a> {
    path: &'a mut PathBuilder,
    k: f32,
    x: f32,
}

impl OutlineBuilder for Outline<'_> {
    fn move_to(&mut self, x: f32, y: f32) {
        self.path.move_to(self.x + x * self.k, -y * self.k);
    }
    fn line_to(&mut self, x: f32, y: f32) {
        self.path.line_to(self.x + x * self.k, -y * self.k);
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        let (k, at) = (self.k, self.x);
        self.path.quad_to(at + x1 * k, -y1 * k, at + x * k, -y * k);
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let (k, at) = (self.k, self.x);
        self.path.cubic_to(
            at + x1 * k,
            -y1 * k,
            at + x2 * k,
            -y2 * k,
            at + x * k,
            -y * k,
        );
    }
    fn close(&mut self) {
        self.path.close();
    }
}

impl Writer {
    fn line(&mut self, text: &str, t: Type) -> Rc<Line> {
        let key = (
            text.to_owned(),
            [t.size, t.weight, t.tracking].map(f32::to_bits),
        );
        if let Some(line) = self.lines.get(&key) {
            return line.clone();
        }
        let line = Rc::new(Self::shape(text, t));
        // Percentages pass by; nothing else fills this up.
        if self.lines.len() > 400 {
            self.lines.clear();
        }
        self.lines.insert(key, line.clone());
        line
    }

    fn shape(text: &str, t: Type) -> Line {
        let Some(mut face) = Face::from_slice(INTER, 0) else {
            return Line {
                path: None,
                width: 0.0,
            };
        };
        face.set_variations(&[rustybuzz::Variation {
            tag: rustybuzz::ttf_parser::Tag::from_bytes(b"wght"),
            value: t.weight,
        }]);
        let mut buffer = UnicodeBuffer::new();
        buffer.push_str(text);
        // Digits of one width, so a running number does not shake.
        let tabular =
            rustybuzz::Feature::new(rustybuzz::ttf_parser::Tag::from_bytes(b"tnum"), 1, ..);
        let glyphs = rustybuzz::shape(&face, &[tabular], buffer);
        let k = t.size / face.units_per_em() as f32;
        let mut path = PathBuilder::new();
        let mut x = 0.0;
        for (info, at) in glyphs.glyph_infos().iter().zip(glyphs.glyph_positions()) {
            let mut outline = Outline {
                path: &mut path,
                k,
                x: x + at.x_offset as f32 * k,
            };
            face.outline_glyph(GlyphId(info.glyph_id as u16), &mut outline);
            x += at.x_advance as f32 * k + t.tracking * t.size;
        }
        Line {
            path: path.finish(),
            width: x - t.tracking * t.size,
        }
    }
}

pub struct Canvas {
    pub pixels: Pixmap,
    pub scale: f32,
    writer: RefCell<Writer>,
}

fn paint(shader: Shader) -> Paint {
    Paint {
        shader,
        anti_alias: true,
        ..Paint::default()
    }
}

fn round(a: Area, r: f32) -> Option<Path> {
    let r = r.min(a.w / 2.0).min(a.h / 2.0).max(0.0);
    // How far the handles of a curve go to draw a quarter of a circle.
    let c = r * 0.447_715;
    let (x0, y0, x1, y1) = (a.x, a.y, a.x + a.w, a.y + a.h);
    let mut p = PathBuilder::new();
    p.move_to(x0 + r, y0);
    p.line_to(x1 - r, y0);
    p.cubic_to(x1 - c, y0, x1, y0 + c, x1, y0 + r);
    p.line_to(x1, y1 - r);
    p.cubic_to(x1, y1 - c, x1 - c, y1, x1 - r, y1);
    p.line_to(x0 + r, y1);
    p.cubic_to(x0 + c, y1, x0, y1 - c, x0, y1 - r);
    p.line_to(x0, y0 + r);
    p.cubic_to(x0, y0 + c, x0 + c, y0, x0 + r, y0);
    p.close();
    p.finish()
}

impl Canvas {
    pub fn new(width: u32, height: u32, scale: f32) -> Option<Self> {
        Some(Self {
            pixels: Pixmap::new(width, height)?,
            scale,
            writer: RefCell::default(),
        })
    }

    fn unit(&self) -> Transform {
        Transform::from_scale(self.scale, self.scale)
    }

    pub fn fill(&mut self, a: Area, r: f32, ink: Ink) {
        if let Some(path) = round(a, r) {
            let unit = self.unit();
            self.pixels.fill_path(
                &path,
                &paint(Shader::SolidColor(ink.color())),
                FillRule::Winding,
                unit,
                None,
            );
        }
    }

    pub fn outline(&mut self, a: Area, r: f32, width: f32, ink: Ink) {
        if let Some(path) = round(a, r) {
            self.stroke(&path, width, ink);
        }
    }

    pub fn stroke(&mut self, path: &Path, width: f32, ink: Ink) {
        let stroke = Stroke {
            width,
            line_cap: LineCap::Round,
            line_join: tiny_skia::LineJoin::Round,
            ..Stroke::default()
        };
        let unit = self.unit();
        self.pixels.stroke_path(
            path,
            &paint(Shader::SolidColor(ink.color())),
            &stroke,
            unit,
            None,
        );
    }

    /// A line through points, for icons.
    pub fn lines(&mut self, points: &[(f32, f32)], width: f32, ink: Ink) {
        let mut p = PathBuilder::new();
        for (i, (x, y)) in points.iter().enumerate() {
            if i == 0 {
                p.move_to(*x, *y);
            } else {
                p.line_to(*x, *y);
            }
        }
        if let Some(path) = p.finish() {
            self.stroke(&path, width, ink);
        }
    }

    /// Light (or shade) that fades out toward the edge of the oval in `a`.
    pub fn glow(&mut self, a: Area, ink: Ink) {
        let stops = [1.0, 0.72, 0.34, 0.1, 0.0]
            .iter()
            .enumerate()
            .map(|(i, k)| GradientStop::new(i as f32 / 4.0, ink.fade(*k).color()))
            .collect();
        let center = Point::from_xy(0.0, 0.0);
        let shader = RadialGradient::new(
            center,
            0.0,
            center,
            1.0,
            stops,
            SpreadMode::Pad,
            Transform::identity(),
        );
        let (Some(shader), Some(rect)) = (shader, Rect::from_xywh(-1.0, -1.0, 2.0, 2.0)) else {
            return;
        };
        let at = Transform::from_scale(a.w / 2.0, a.h / 2.0)
            .post_translate(a.x + a.w / 2.0, a.y + a.h / 2.0)
            .post_concat(self.unit());
        self.pixels.fill_rect(rect, &paint(shader), at, None);
    }

    /// Copies a picture that already has its size in pixels.
    pub fn picture(&mut self, picture: &Pixmap, x: f32, y: f32, opacity: f32) {
        let paint = PixmapPaint {
            opacity: opacity.clamp(0.0, 1.0),
            ..PixmapPaint::default()
        };
        let (x, y) = (
            (x * self.scale).round() as i32,
            (y * self.scale).round() as i32,
        );
        self.pixels
            .draw_pixmap(x, y, picture.as_ref(), &paint, Transform::identity(), None);
    }

    pub fn width(&self, text: &str, t: Type) -> f32 {
        self.writer.borrow_mut().line(text, t).width
    }

    /// Writes a line with its baseline at `y`.
    pub fn text(&mut self, text: &str, x: f32, y: f32, t: Type, ink: Ink) {
        let line = self.writer.borrow_mut().line(text, t);
        if let Some(path) = &line.path {
            // On a whole pixel, so the letters stay sharp.
            let y = (y * self.scale).round() / self.scale;
            let at = Transform::from_translate(x, y).post_concat(self.unit());
            self.pixels.fill_path(
                path,
                &paint(Shader::SolidColor(ink.color())),
                FillRule::Winding,
                at,
                None,
            );
        }
    }

    /// Breaks a text into lines no wider than `max`. A word longer than that is cut.
    pub fn wrap(&self, text: &str, t: Type, max: f32) -> Vec<String> {
        let mut lines = vec![String::new()];
        for word in text.split_whitespace() {
            let last = lines.last().cloned().unwrap_or_default();
            let joined = if last.is_empty() {
                word.to_owned()
            } else {
                format!("{last} {word}")
            };
            if self.width(&joined, t) <= max {
                lines.pop();
                lines.push(joined);
                continue;
            }
            if last.is_empty() {
                lines.pop();
            }
            let mut piece = String::new();
            for ch in word.chars() {
                piece.push(ch);
                if piece.chars().count() > 1 && self.width(&piece, t) > max {
                    piece.pop();
                    lines.push(std::mem::replace(&mut piece, ch.to_string()));
                }
            }
            lines.push(piece);
        }
        lines
    }

    /// The text if it fits, or its start and its end around "…" (for folders).
    pub fn squeeze(&self, text: &str, t: Type, max: f32) -> String {
        let all: Vec<char> = text.chars().collect();
        let mut keep = all.len();
        let mut out = text.to_owned();
        while keep > 4 && self.width(&out, t) > max {
            keep -= 1;
            let head = keep / 3;
            out = all[..head]
                .iter()
                .chain(['…'].iter())
                .chain(&all[all.len() - (keep - head)..])
                .collect();
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const BODY: Type = Type::new(16.0, 400.0, 0.0);

    #[test]
    fn wraps_and_squeezes_to_the_width() {
        let c = Canvas::new(10, 10, 1.0).unwrap();
        for text in [
            "Salve o que estiver fazendo e feche o aplicativo.",
            "C:/uma-pasta-de-nome-muito-comprido-sem-espaço-nenhum",
        ] {
            let lines = c.wrap(text, BODY, 120.0);
            assert!(lines.len() > 1);
            assert!(
                lines
                    .iter()
                    .all(|l| !l.is_empty() && c.width(l, BODY) <= 120.0)
            );
            assert!(c.width(&c.squeeze(text, BODY, 120.0), BODY) <= 120.0);
        }
        assert_eq!(c.squeeze("curto", BODY, 120.0), "curto");
    }

    #[test]
    fn writes_every_letter_of_both_languages() {
        let face = Face::from_slice(INTER, 0).unwrap();
        for ch in "áàâãéêíóôõúçÁÉÍÓÚÇ…?!'.,:/\\{}0123456789%-–".chars() {
            assert!(face.glyph_index(ch).is_some(), "{ch}");
        }
    }
}
