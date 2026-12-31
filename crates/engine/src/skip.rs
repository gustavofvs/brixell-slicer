//! Marks that let the printer leave out a part that failed while the rest of
//! the plate goes on: whose line each one is, and which parts there are.
//!
//! Klipper knows them by `EXCLUDE_OBJECT_*`, Bambu Lab's printers by `M624`
//! and `M625`. The list the app shows is a comment, the same on both.

use crate::config::Config;
use crate::gcode;
use crate::geom::{self, Point, to_mm};
use crate::skirt::NO_OBJECT;
use crate::toolpath::{LayerPaths, Path, Role};
use base64::Engine as _;
use brixell_core::engine::SliceJob;
use std::collections::HashMap;
use std::fmt::Write as _;

/// Parts one `M624` can tell apart.
const BAMBU_MOST: usize = 64;
/// Corners an outline keeps: a round part has hundreds.
const CORNERS: usize = 32;
/// Supports closer than this (mm) count as one.
const CELL: f64 = 3.0;

/// Names of the parts of a plate, and what the printer calls them.
#[derive(Debug, Default)]
pub struct Labels {
    /// Klipper names, by object. Empty when lines are not marked at all.
    pub names: Vec<String>,
    /// Bambu Lab's printers get their own marks.
    pub bambu: bool,
}

impl Labels {
    pub fn new(cfg: &Config, job: &SliceJob) -> Self {
        let bambu = marks_bambu(cfg, job.objects.len());
        Self {
            names: if cfg.exclude_object || cfg.label_objects || bambu {
                names(job)
            } else {
                Vec::new()
            },
            bambu,
        }
    }

    /// The number of an object on a Bambu Lab printer.
    pub fn id(object: usize) -> usize {
        object + 1
    }

    /// The header line with every number, in the order of the bits.
    pub fn bambu_ids(&self) -> String {
        if !self.bambu {
            return String::new();
        }
        let ids: Vec<String> = (0..self.names.len())
            .map(|o| Self::id(o).to_string())
            .collect();
        format!("; model label id: {}\n", ids.join(","))
    }

    /// Says which object the next lines are of: one bit for each, in base64.
    pub fn m624(object: usize) -> String {
        let bits = 1u64 << (object % BAMBU_MOST);
        base64::engine::general_purpose::STANDARD.encode(bits.to_le_bytes())
    }
}

fn marks_bambu(cfg: &Config, objects: usize) -> bool {
    cfg.skip_marks && (2..=BAMBU_MOST).contains(&objects)
}

/// Whether the printer can leave out one of the parts of this plate.
pub fn possible(cfg: &Config, objects: usize) -> bool {
    marks_bambu(cfg, objects) || cfg.exclude_object && objects > 1
}

/// Klipper object names: letters, digits and `_`, unique on the plate.
fn names(job: &SliceJob) -> Vec<String> {
    job.objects
        .iter()
        .enumerate()
        .map(|(i, o)| {
            let clean: String = o
                .name
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
                .collect();
            format!("{}_id_{i}", clean.trim_matches('_'))
        })
        .collect()
}

fn is_support(p: &Path) -> bool {
    matches!(p.role, Role::Support | Role::SupportInterface)
}

/// How far `p` is outside a convex, counter-clockwise outline, mm.
fn outside(hull: &[Point], p: Point) -> f64 {
    let (px, py) = (to_mm(p.x), to_mm(p.y));
    (0..hull.len())
        .map(|i| {
            let (a, b) = (hull[i], hull[(i + 1) % hull.len()]);
            let (ax, ay) = (to_mm(a.x), to_mm(a.y));
            let (dx, dy) = (to_mm(b.x) - ax, to_mm(b.y) - ay);
            ((px - ax) * dy - (py - ay) * dx) / dx.hypot(dy).max(1e-9)
        })
        .fold(f64::MIN, f64::max)
}

/// Outline of the lines of each object, seen from above.
fn footprints(paths: &[LayerPaths], objects: usize) -> Vec<Vec<Point>> {
    let mut points: Vec<Vec<Point>> = vec![Vec::new(); objects];
    for lp in paths {
        for p in lp.paths.iter().filter(|p| p.object < objects) {
            points[p.object].extend(p.points.iter().copied());
        }
        // Only the corners of what came so far matter.
        for own in points.iter_mut().filter(|o| o.len() > 20_000) {
            *own = geom::convex_hull(std::mem::take(own));
        }
    }
    points.into_iter().map(geom::convex_hull).collect()
}

/// The parts a support may hold.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Above {
    Nobody,
    One(usize),
    Several,
}

impl Above {
    fn and(self, other: Self) -> Self {
        match (self, other) {
            (Self::Nobody, x) | (x, Self::Nobody) => x,
            (a, b) if a == b => a,
            _ => Self::Several,
        }
    }
}

/// The object of each line, as `[layer][path]`.
///
/// Supports are drawn for the whole plate. One that only stands under one part
/// goes with it, or it would keep growing where the part no longer is. One
/// that may hold two parts stays: without it, the good one would fall too.
pub fn owners(paths: &[LayerPaths], objects: usize) -> Vec<Vec<usize>> {
    let plain = || {
        paths
            .iter()
            .map(|lp| lp.paths.iter().map(|p| p.object).collect())
            .collect()
    };
    let loose = |p: &Path| p.object == NO_OBJECT && is_support(p);
    if !paths.iter().flat_map(|lp| &lp.paths).any(loose) {
        return plain();
    }
    let hulls = footprints(paths, objects);
    let cell = |p: Point| {
        (
            (to_mm(p.x) / CELL).floor() as i32,
            (to_mm(p.y) / CELL).floor() as i32,
        )
    };
    // Every cell a support line goes over, and whose parts are above it.
    let mut above: HashMap<(i32, i32), Above> = HashMap::new();
    let mut cells: Vec<(i32, i32)> = Vec::new();
    for p in paths.iter().flat_map(|lp| &lp.paths).filter(|p| loose(p)) {
        let ends = p.points.iter().skip(1).chain(p.points.last());
        for (a, b) in p.points.iter().zip(ends) {
            let (ax, ay) = (to_mm(a.x), to_mm(a.y));
            let (dx, dy) = (to_mm(b.x) - ax, to_mm(b.y) - ay);
            let steps = (dx.hypot(dy) / (CELL / 2.0)).ceil().max(1.0);
            for k in 0..steps as usize {
                let t = k as f64 / steps;
                let at = geom::point_mm(ax + dx * t, ay + dy * t);
                let c = cell(at);
                let mut seen = *above.entry(c).or_insert_with(|| {
                    cells.push(c);
                    Above::Nobody
                });
                for (o, h) in hulls.iter().enumerate() {
                    if h.len() > 2 && outside(h, at) <= 0.5 {
                        seen = seen.and(Above::One(o));
                    }
                }
                above.insert(c, seen);
            }
        }
    }
    // Cells that touch are one support.
    let mut group: HashMap<(i32, i32), usize> = HashMap::new();
    let mut whose: Vec<Above> = Vec::new();
    for &first in &cells {
        if group.contains_key(&first) {
            continue;
        }
        let id = whose.len();
        let mut all = Above::Nobody;
        let mut todo = vec![first];
        group.insert(first, id);
        while let Some(c) = todo.pop() {
            all = all.and(above[&c]);
            for (dx, dy) in (-1..=1).flat_map(|x| (-1..=1).map(move |y| (x, y))) {
                let n = (c.0 + dx, c.1 + dy);
                if above.contains_key(&n) && !group.contains_key(&n) {
                    group.insert(n, id);
                    todo.push(n);
                }
            }
        }
        whose.push(all);
    }
    paths
        .iter()
        .map(|lp| {
            lp.paths
                .iter()
                .map(|p| match p.points.first() {
                    Some(&at) if loose(p) => match group.get(&cell(at)).map(|&g| whose[g]) {
                        Some(Above::One(o)) => o,
                        _ => NO_OBJECT,
                    },
                    _ => p.object,
                })
                .collect()
        })
        .collect()
}

/// Keeps the corners that shape an outline the most.
fn simplify(mut hull: Vec<(f64, f64)>, most: usize) -> Vec<(f64, f64)> {
    while hull.len() > most.max(3) {
        let n = hull.len();
        let area = |i: usize| {
            let (a, b, c) = (hull[(i + n - 1) % n], hull[i], hull[(i + 1) % n]);
            ((b.0 - a.0) * (c.1 - a.1) - (b.1 - a.1) * (c.0 - a.0)).abs()
        };
        let least = (0..n).min_by(|&a, &b| area(a).total_cmp(&area(b)));
        hull.remove(least.unwrap_or(0));
    }
    hull
}

/// `EXCLUDE_OBJECT_DEFINE` lines: each object's outline as Klipper wants it.
pub fn defines(job: &SliceJob, cfg: &Config, names: &[String]) -> String {
    let mut out = String::new();
    for (o, name) in job.objects.iter().zip(names) {
        let hull: Vec<(f64, f64)> = geom::convex_hull(
            o.mesh
                .vertices
                .iter()
                .map(|v| geom::point_mm(f64::from(v.x), f64::from(v.y))),
        )
        .iter()
        .map(|p| (to_mm(p.x) + cfg.origin.0, to_mm(p.y) + cfg.origin.1))
        .collect();
        if hull.is_empty() {
            continue;
        }
        let n = hull.len() as f64;
        let (cx, cy) = hull.iter().fold((0.0, 0.0), |a, p| (a.0 + p.0, a.1 + p.1));
        let poly: Vec<String> = simplify(hull, CORNERS)
            .iter()
            .map(|p| format!("[{},{}]", gcode::trim(p.0, 3), gcode::trim(p.1, 3)))
            .collect();
        let _ = writeln!(
            out,
            "EXCLUDE_OBJECT_DEFINE NAME={name} CENTER={},{} POLYGON=[{}]",
            gcode::trim(cx / n, 3),
            gcode::trim(cy / n, 3),
            poly.join(",")
        );
    }
    out
}

/// The parts the printer can leave out, for the app: number, name on the
/// printer, the person's name for it and its outline on the plate.
/// `helper` is the Brix that primes the colours, which has to stay.
pub fn list(
    job: &SliceJob,
    names: &[String],
    paths: &[LayerPaths],
    helper: Option<usize>,
    joined: &dyn Fn(usize, usize) -> bool,
) -> String {
    let hulls = footprints(paths, job.objects.len());
    let mut out = String::new();
    for (i, hull) in hulls.iter().enumerate() {
        if hull.is_empty() || Some(i) == helper {
            continue;
        }
        // Touching parts of one filament print as one, under one name.
        let mut called = vec![job.objects[i].name.as_str()];
        for (k, other) in job.objects.iter().enumerate() {
            if hulls[k].is_empty() && joined(i, k) {
                called.push(&other.name);
            }
        }
        let corners = hull.iter().map(|p| (to_mm(p.x), to_mm(p.y))).collect();
        let round = |v: f64| (v * 100.0).round() / 100.0;
        let outline: Vec<[f64; 2]> = simplify(corners, CORNERS)
            .iter()
            .map(|p| [round(p.0), round(p.1)])
            .collect();
        // The fields of a `PrintedPart` in order: braces look like a template
        // nobody filled in.
        let line =
            serde_json::json!([Labels::id(i), names[i], called.join(" + "), outline]).to_string();
        // Some printers only read ASCII.
        let _ = write!(out, "{}", brixell_core::gcode::OBJECT_LINE);
        let mut units = [0u16; 2];
        for c in line.chars() {
            if c.is_ascii() {
                out.push(c);
            } else {
                for u in c.encode_utf16(&mut units) {
                    let _ = write!(out, "\\u{u:04x}");
                }
            }
        }
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_bit_for_each_part() {
        // As Bambu Studio writes them.
        assert_eq!(Labels::m624(0), "AQAAAAAAAAA=");
        assert_eq!(Labels::m624(1), "AgAAAAAAAAA=");
        assert_eq!(Labels::m624(63), "AAAAAAAAAIA=");
    }

    #[test]
    fn a_round_outline_keeps_its_shape_with_few_corners() {
        let circle: Vec<(f64, f64)> = (0..500)
            .map(|i| (f64::from(i) * std::f64::consts::TAU / 500.0).sin_cos())
            .collect();
        let few = simplify(circle, CORNERS);
        assert_eq!(few.len(), CORNERS);
        assert!(few.iter().all(|p| (p.0.hypot(p.1) - 1.0).abs() < 1e-9));
    }
}
