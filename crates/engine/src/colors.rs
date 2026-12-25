//! Several colours on one plate (Anycubic ACE and other filament changers).
//!
//! Each object prints with its own filament. On every layer the colours go
//! in the order that purges least over the whole print (see `order.rs`), so
//! a layer needs at most one change per extra colour. After each change the new colour primes
//! a strip of a small tower beside the print, so the first lines on the
//! parts come out clean; layers without a change still get a light tower
//! layer so it keeps growing straight up to the last change.

use crate::config::{Config, PrimeIn, PrimeTower};
use crate::geom::{self, Point, Shapes, point_mm, to_units};
use crate::order;
use crate::prime;
use crate::regions::Widths;
use crate::skirt::NO_OBJECT;
use crate::toolpath::{LayerPaths, Path, Role};
use rayon::prelude::*;

/// Plastic a new colour starts with out of sight when no tower says how
/// much, mm³ (the tower's own value on the Kobra 4).
const PRIME: f64 = 20.0;

/// What the colour pass decided, for the G-code writer.
#[derive(Debug, Clone, Default)]
pub struct Plan {
    /// Filament loaded for the first layer.
    pub first_tool: u8,
    pub changes: usize,
    /// Changes that found too little out of sight to prime with.
    pub poor: usize,
    /// Front-left and back-right corners of the tower, mm.
    pub tower: Option<((f64, f64), (f64, f64))>,
    /// What came of the colour blocks when they are on: `used`, or why the
    /// plate goes layer by layer.
    pub blocks: Option<&'static str>,
}

/// What changing between the plate's filaments costs, to compare orders.
pub fn costs(cfg: &Config) -> order::Costs<'_> {
    order::Costs {
        volumes: &cfg.flush_volumes,
        multiplier: cfg.flush_multiplier,
        fallback: crate::DEFAULT_FLUSH,
        nozzles: &cfg.nozzle_of,
    }
}

/// Gives every path its filament, puts each layer in colour order and adds
/// the prime tower. `object_tool[o]` is the filament of object `o`;
/// `changes` are (height, filament) pairs going up: from the layer at that
/// height on, every object prints with that filament. `figure` is the object
/// that stands in for the prime tower and takes whatever colour comes.
pub fn assign(
    cfg: &Config,
    paths: &mut [LayerPaths],
    object_tool: &[u8],
    changes: &[(f64, u8)],
    figure: Option<usize>,
) -> Plan {
    paths.par_iter_mut().for_each(|lp| {
        let z = lp.layer.print_z;
        let forced = changes
            .iter()
            .rev()
            .find(|&&(at, _)| z + 0.005 >= at)
            .map(|&(_, t)| t);
        for p in &mut lp.paths {
            if Some(p.object) == figure {
                p.tool = None;
            }
            if p.object != NO_OBJECT && Some(p.object) != figure {
                // Painted colours come set; a change by height wins over them.
                p.tool = forced
                    .or(p.tool)
                    .or_else(|| object_tool.get(p.object).copied());
            }
        }
        // Supports with a filament of their own. Without one, the body
        // keeps clear of the interface filament if another is at hand.
        let avoid = cfg
            .support_interface_tool
            .filter(|_| cfg.support_tool.is_none() && cfg.interface_not_for_body);
        let other = avoid.and_then(|a| {
            lp.paths
                .iter()
                .filter(|p| p.object != NO_OBJECT)
                .filter_map(|p| p.tool)
                .find(|&t| t != a)
        });
        for p in &mut lp.paths {
            if p.object == NO_OBJECT && p.tool.is_none() {
                match p.role {
                    Role::Support => p.tool = cfg.support_tool.or(other),
                    Role::SupportInterface => p.tool = cfg.support_interface_tool,
                    _ => {}
                }
            }
        }
    });

    // The colour order that costs least over the whole print.
    let sets: Vec<Vec<u8>> = paths
        .iter()
        .map(|lp| {
            let mut used: Vec<u8> = lp.paths.iter().filter_map(|p| p.tool).collect();
            used.sort_unstable();
            used.dedup();
            used
        })
        .collect();
    let orders = order::cheapest(&sets, &costs(cfg));
    let mut current: Option<u8> = None;
    let mut starts: Vec<Option<u8>> = Vec::with_capacity(paths.len());
    for (lp, used) in paths.iter_mut().zip(&orders) {
        // The figure has no colour yet, so it stays with the first one.
        let rank = |t: Option<u8>| {
            t.and_then(|t| used.iter().position(|&u| u == t))
                .unwrap_or(0)
        };
        lp.paths.sort_by_key(|p| rank(p.tool));
        starts.push(current);
        current = used.last().copied().or(current);
    }

    // Changes per layer: every colour of the order that is not loaded yet.
    let changes: Vec<Vec<u8>> = orders
        .iter()
        .zip(&starts)
        .map(|(order, &start)| {
            let mut loaded = start;
            let mut out = Vec::new();
            for &t in order {
                if loaded.is_some_and(|l| l != t) {
                    out.push(t);
                }
                loaded = Some(t);
            }
            out
        })
        .collect();
    let first_tool = orders.iter().find_map(|o| o.first().copied()).unwrap_or(0);
    let total: usize = changes.iter().map(Vec::len).sum();
    let mut plan = Plan {
        first_tool,
        changes: total,
        poor: 0,
        tower: None,
        blocks: None,
    };

    if let Some(figure) = figure {
        let mut loaded = first_tool;
        for (i, lp) in paths.iter_mut().enumerate() {
            loaded = starts[i].unwrap_or(loaded);
            prime::share_figure(lp, figure, &changes[i], loaded);
        }
    }
    // Without a tower on every layer, the new colour starts out of sight.
    // The tower comes back only up to the last layer with too little inside.
    let hide = cfg.prime_in != PrimeIn::Tower || cfg.prime_tower.is_none();
    let changes: Vec<Vec<u8>> = if hide {
        let volume = cfg.prime_tower.as_ref().map_or(PRIME, |t| t.volume);
        paths
            .par_iter_mut()
            .zip(changes.par_iter())
            .map(|(lp, c)| prime::start_hidden(lp, c, volume, figure))
            .collect()
    } else {
        changes
    };
    if hide {
        plan.poor = changes.iter().map(Vec::len).sum();
    }
    if let (Some(tower), Some(last)) = (
        cfg.prime_tower.as_ref().filter(|_| figure.is_none()),
        changes.iter().rposition(|c| !c.is_empty()),
    ) {
        let most = changes.iter().map(Vec::len).max().unwrap_or(1).max(1);
        let shape = TowerShape::new(cfg, tower, most);
        plan.tower = Some(shape.bounds());
        paths[..=last]
            .par_iter_mut()
            .zip(changes[..=last].par_iter())
            .for_each(|(lp, layer_changes)| add_tower(cfg, &shape, lp, layer_changes));
    }

    // Lines of no object (skirt, supports) print with the loaded colour.
    let mut loaded = first_tool;
    for lp in paths.iter_mut() {
        for p in &mut lp.paths {
            match p.tool {
                Some(t) => loaded = t,
                None => p.tool = Some(loaded),
            }
        }
    }
    plan
}

/// The tower's size: one strip per change of the busiest layer, each strip
/// holding the prime volume.
struct TowerShape {
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
    /// Depth of one strip, mm.
    strip: f64,
    /// Gap of the purge lines, mm.
    pitch: f64,
    brim: f64,
    /// The outline: the box, with ribs along its diagonals when asked.
    outline: Shapes,
}

/// Lines farther apart than this in the light (sparse) part of the tower.
const SPARSE_PITCH: f64 = 9.0;
/// The tower is never thinner than this, so it stands up on its own.
const MIN_DEPTH: f64 = 10.0;

impl TowerShape {
    fn new(cfg: &Config, t: &PrimeTower, strips: usize) -> Self {
        let w = Widths::for_layer(cfg, 1).inner;
        let h = cfg.layer_height;
        let s = Config::spacing(w, h);
        let pitch = (w * t.purge_gap).max(s);
        let inner_len = (t.width - 2.0 * (w + s)).max(s);
        let per_line = inner_len * Config::line_area(w, h);
        let lines = (t.volume / per_line.max(1e-6)).ceil().max(1.0);
        let strip = lines * pitch;
        let depth = (strip * strips as f64 + 2.0 * (w + s)).max(MIN_DEPTH);
        let brim = t.brim_width;
        // Keep it, brim included, on the bed.
        let x0 = t.x.clamp(
            cfg.reach_min.0 + brim,
            (cfg.reach_max.0 - t.width - brim).max(cfg.reach_min.0 + brim),
        );
        let y0 = t.y.clamp(
            cfg.reach_min.1 + brim,
            (cfg.reach_max.1 - depth - brim).max(cfg.reach_min.1 + brim),
        );
        let (x1, y1) = (x0 + t.width, y0 + depth);
        let mut outline = vec![geom::rect(x0, y0, x1, y1)];
        if let Some(rib) = t.rib {
            // Two bars along the diagonals, reaching past the corners.
            let bar = |(ax, ay): (f64, f64), (bx, by): (f64, f64)| {
                let (dx, dy) = (bx - ax, by - ay);
                let len = dx.hypot(dy).max(1e-6);
                let (ux, uy) = (dx / len, dy / len);
                let (nx, ny) = (-uy * rib.width / 2.0, ux * rib.width / 2.0);
                let e = rib.extra_length;
                let (sx, sy) = (ax - ux * e, ay - uy * e);
                let (ex, ey) = (bx + ux * e, by + uy * e);
                vec![vec![
                    point_mm(sx + nx, sy + ny),
                    point_mm(sx - nx, sy - ny),
                    point_mm(ex - nx, ey - ny),
                    point_mm(ex + nx, ey + ny),
                ]]
            };
            let mut all = outline.clone();
            all.push(bar((x0, y0), (x1, y1)));
            all.push(bar((x1, y0), (x0, y1)));
            outline = geom::union_all(&all);
            if rib.fillet {
                let r = (rib.width / 4.0).clamp(0.5, 3.0);
                outline = outline
                    .into_iter()
                    .map(|shape| shape.iter().map(|c| fillet(c, r)).collect())
                    .collect();
            }
            let bed = vec![geom::rect(
                cfg.reach_min.0 + brim,
                cfg.reach_min.1 + brim,
                cfg.reach_max.0 - brim,
                cfg.reach_max.1 - brim,
            )];
            outline = geom::intersect(&outline, &bed);
        }
        Self {
            x0,
            y0,
            x1,
            y1,
            strip,
            pitch,
            brim,
            outline,
        }
    }

    /// Front-left and back-right corners of everything it prints, mm.
    fn bounds(&self) -> ((f64, f64), (f64, f64)) {
        geom::bounds(&self.outline).map_or(((self.x0, self.y0), (self.x1, self.y1)), |(lo, hi)| {
            (
                (geom::to_mm(lo.x), geom::to_mm(lo.y)),
                (geom::to_mm(hi.x), geom::to_mm(hi.y)),
            )
        })
    }
}

/// `c` with every corner rounded to radius `r` mm (less where the edges
/// are too short).
fn fillet(c: &[Point], r: f64) -> Vec<Point> {
    let n = c.len();
    if n < 3 {
        return c.to_vec();
    }
    let mm = |p: Point| (geom::to_mm(p.x), geom::to_mm(p.y));
    let mut out = Vec::with_capacity(n * 6);
    for i in 0..n {
        let (px, py) = mm(c[(i + n - 1) % n]);
        let (x, y) = mm(c[i]);
        let (nx, ny) = mm(c[(i + 1) % n]);
        let (ax, ay, al) = (px - x, py - y, (px - x).hypot(py - y));
        let (bx, by, bl) = (nx - x, ny - y, (nx - x).hypot(ny - y));
        if al < 1e-6 || bl < 1e-6 {
            continue;
        }
        let (ux, uy, vx, vy) = (ax / al, ay / al, bx / bl, by / bl);
        let half = (ux * vx + uy * vy).clamp(-1.0, 1.0).acos() / 2.0;
        if half < 1e-3 || (std::f64::consts::FRAC_PI_2 - half).abs() < 1e-3 {
            out.push(c[i]);
            continue;
        }
        // Tangent points along both edges, and the arc between them.
        let d = (r / half.tan()).min(al / 2.0).min(bl / 2.0);
        let rr = d * half.tan();
        let (sx, sy) = (x + ux * d, y + uy * d);
        let (ex, ey) = (x + vx * d, y + vy * d);
        let (bisx, bisy) = (ux + vx, uy + vy);
        let bl2 = bisx.hypot(bisy);
        let k = rr / half.sin() / bl2;
        let (cx, cy) = (x + bisx * k, y + bisy * k);
        let a0 = (sy - cy).atan2(sx - cx);
        let mut a1 = (ey - cy).atan2(ex - cx);
        let mut sweep = a1 - a0;
        if sweep > std::f64::consts::PI {
            sweep -= std::f64::consts::TAU;
        } else if sweep < -std::f64::consts::PI {
            sweep += std::f64::consts::TAU;
        }
        a1 = a0 + sweep;
        let steps = ((sweep.abs() / 0.2).ceil() as usize).max(1);
        for k in 0..=steps {
            let t = a0 + (a1 - a0) * k as f64 / steps as f64;
            out.push(point_mm(cx + rr * t.cos(), cy + rr * t.sin()));
        }
    }
    out
}

/// Closed loops along the borders of `shapes`.
fn loops(shapes: &Shapes) -> Vec<Vec<Point>> {
    shapes
        .iter()
        .flatten()
        .filter(|c| c.len() >= 3)
        .map(|c| {
            let mut l = c.clone();
            l.push(c[0]);
            l
        })
        .collect()
}

fn tower_path(points: Vec<Point>, width: f64, tool: Option<u8>, inside: bool) -> Path {
    Path {
        role: Role::PrimeTower,
        width,
        points,
        overhang: 0,
        widths: Vec::new(),
        object: NO_OBJECT,
        travel_inside: inside,
        tool,
        region: Default::default(),
        scarf_z: Vec::new(),
        scarf_flow: Vec::new(),
    }
}

/// Back-and-forth lines along X filling `y0..y1` inside `x0..x1`.
fn zigzag(x0: f64, x1: f64, y0: f64, y1: f64, pitch: f64) -> Vec<Point> {
    let mut pts = Vec::new();
    let mut y = y0;
    let mut forward = true;
    while y <= y1 + 1e-6 {
        let (a, b) = if forward { (x0, x1) } else { (x1, x0) };
        pts.push(point_mm(a, y));
        pts.push(point_mm(b, y));
        forward = !forward;
        y += pitch;
    }
    pts
}

/// Puts this layer's tower lines in front of the colour they prime.
fn add_tower(cfg: &Config, shape: &TowerShape, lp: &mut LayerPaths, changes: &[u8]) {
    let tower_tool = cfg.prime_tower.as_ref().and_then(|t| t.tool);
    let w = Widths::for_layer(cfg, lp.index).inner;
    let s = Config::spacing(w, lp.layer.height);
    let first = lp.index == 0;
    let (xi0, xi1) = (shape.x0 + w / 2.0 + s, shape.x1 - w / 2.0 - s);
    let (yi0, yi1) = (shape.y0 + w / 2.0 + s, shape.y1 - w / 2.0 - s);

    // The outline, the brim on the first layer and the light part go with
    // the first colour that reaches the tower.
    let mut base = Vec::new();
    if first && shape.brim > 0.0 {
        let rounds = (shape.brim / s).floor() as usize;
        for k in 1..=rounds {
            let ring = geom::offset_round(&shape.outline, to_units(k as f64 * s));
            base.extend(
                loops(&ring)
                    .into_iter()
                    .map(|l| tower_path(l, w, None, true)),
            );
        }
    }
    let wall = geom::offset(&shape.outline, -to_units(w / 2.0));
    base.extend(
        loops(&wall)
            .into_iter()
            .map(|l| tower_path(l, w, None, true)),
    );
    let used_to = (yi0 + shape.strip * changes.len() as f64).min(yi1);
    if yi1 - used_to > s {
        if first {
            base.push(tower_path(
                zigzag(xi0, xi1, used_to + s, yi1, s),
                w,
                None,
                true,
            ));
        } else {
            let mut x = xi0;
            let mut up = true;
            while x <= xi1 + 1e-6 {
                let (a, b) = if up { (used_to, yi1) } else { (yi1, used_to) };
                base.push(tower_path(
                    vec![point_mm(x, a), point_mm(x, b)],
                    w,
                    None,
                    true,
                ));
                up = !up;
                x += SPARSE_PITCH;
            }
        }
    }

    if changes.is_empty() {
        let mut paths = base;
        paths.append(&mut lp.paths);
        lp.paths = paths;
        return;
    }
    let mut out = Vec::with_capacity(lp.paths.len() + base.len() + changes.len());
    let mut rest = std::mem::take(&mut lp.paths).into_iter().peekable();
    for (j, &tool) in changes.iter().enumerate() {
        // Everything before the first path of the new colour stays first.
        while let Some(p) = rest.next_if(|p| p.tool != Some(tool)) {
            out.push(p);
        }
        let y0 = yi0 + shape.strip * j as f64;
        let y1 = (y0 + shape.strip - s).min(yi1);
        out.push(tower_path(
            zigzag(xi0, xi1, y0, y1, shape.pitch),
            w,
            Some(tool),
            false,
        ));
        // The outline and light part go with the tower's own filament when
        // it changes on this layer, otherwise with the first colour.
        let owner = tower_tool
            .filter(|t| changes.contains(t))
            .unwrap_or(changes[0]);
        if tool == owner {
            out.extend(base.drain(..).map(|mut p| {
                p.tool = Some(tool);
                p
            }));
        }
    }
    out.extend(rest);
    lp.paths = out;
}

/// Whether a filament change macro asks for the new filament itself.
pub fn changes_tool(text: &str) -> bool {
    text.lines().any(|l| {
        l.trim()
            .strip_prefix('T')
            .is_some_and(|t| t.starts_with(|c: char| c.is_ascii_digit()))
    })
}

/// Net filament (mm) pushed during a filament change macro, counting `;;;`
/// printer-side moves and subtracting retractions so the estimate matches
/// what Anycubic Slicer Next reports. Returns `None` when the macro leaves the
/// purge to the printer: no `E` move, or no more pushed than pulled back.
pub fn change_filament_mm(text: &str) -> Option<f64> {
    let mut net = 0.0f64;
    let mut seen = false;
    for raw in text.lines() {
        let line = raw.trim();
        let line = match line.strip_prefix(";;;") {
            Some(ghost) => ghost.trim(),
            None if line.starts_with(';') => continue,
            None => line,
        };
        let code = line.split(';').next().unwrap_or("").trim();
        let mut words = code.split_whitespace();
        let Some(cmd @ ("G0" | "G1")) = words.next() else {
            continue;
        };
        let _ = cmd;
        if let Some(e) = words.find_map(|w| w.strip_prefix('E').and_then(|v| v.parse::<f64>().ok()))
        {
            net += e;
            seen = true;
        }
    }
    (seen && net > 0.0).then_some(net)
}

/// Time of the moves of a script that starts over the part at `from`: the
/// waits in it do not count.
pub fn trip_seconds(text: &str, from: (f64, f64)) -> f64 {
    let moves: Vec<&str> = text
        .lines()
        .filter(|l| l.trim_start().starts_with(['G', 'g']))
        .collect();
    if moves.is_empty() {
        return 0.0;
    }
    let start = format!("G0 X{} Y{} F6000\n", from.0, from.1);
    // The height it rises by is known only to the script.
    let z = moves
        .iter()
        .find_map(|l| l.split_whitespace().find_map(|w| w.strip_prefix('Z')))
        .and_then(|z| z.parse().ok())
        .unwrap_or(0.0);
    change_seconds(&(start + &moves.join("\n")), z)
}

/// Time a filament change takes and the filament it pushes out, from the
/// filled-in change G-code. Lines written as `;;; G1 ...` are moves the
/// printer makes on its own (the ACE purge); they count for time too.
pub fn change_seconds(text: &str, start_z: f64) -> f64 {
    let (mut x, mut y, mut z) = (0.0f64, 0.0f64, start_z);
    let mut known_xy = false;
    let mut relative = false;
    let mut feed = 3000.0f64;
    let mut t = 0.0;
    for raw in text.lines() {
        let line = raw.trim();
        let line = match line.strip_prefix(";;;") {
            Some(ghost) => ghost.trim(),
            None if line.starts_with(';') => continue,
            None => line,
        };
        let code = line.split(';').next().unwrap_or("").trim();
        let mut words = code.split_whitespace();
        let Some(cmd) = words.next() else {
            continue;
        };
        let arg = |letter: char| {
            code.split_whitespace()
                .skip(1)
                .find_map(|w| w.strip_prefix(letter).and_then(|v| v.parse::<f64>().ok()))
        };
        match cmd {
            "G90" => relative = false,
            "G91" => relative = true,
            "G0" | "G1" => {
                if let Some(f) = arg('F') {
                    feed = f.max(1.0);
                }
                let to =
                    |axis, from: f64| arg(axis).map(|v: f64| if relative { from + v } else { v });
                let (nx, ny, nz) = (to('X', x), to('Y', y), to('Z', z));
                let mut dist = 0.0f64;
                if nx.is_some() || ny.is_some() {
                    let tx = nx.unwrap_or(x);
                    let ty = ny.unwrap_or(y);
                    if known_xy {
                        dist += (tx - x).hypot(ty - y);
                    }
                    (x, y) = (tx, ty);
                    known_xy = true;
                }
                if let Some(nz) = nz {
                    dist = dist.hypot(nz - z);
                    z = nz;
                }
                if dist == 0.0 {
                    dist = arg('E').map_or(0.0, f64::abs);
                }
                t += dist / (feed / 60.0);
            }
            "M400" | "G4" => {
                t += arg('P').map_or(0.0, |ms| ms / 1000.0) + arg('S').unwrap_or(0.0);
            }
            _ => {}
        }
    }
    t
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::slicer::Layer;
    use crate::testing::config;

    fn path(object: usize) -> Path {
        tower_path(
            vec![point_mm(0.0, 0.0), point_mm(1.0, 0.0)],
            0.4,
            None,
            false,
        )
        .with_object(object)
    }

    impl Path {
        fn with_object(mut self, object: usize) -> Self {
            self.object = object;
            self.role = Role::OuterWall;
            self
        }
    }

    fn layers(n: usize) -> Vec<LayerPaths> {
        (0..n)
            .map(|index| LayerPaths {
                layer: Layer {
                    print_z: 0.2 * (index + 1) as f64,
                    height: 0.2,
                    slice_z: 0.1 + 0.2 * index as f64,
                },
                index,
                paths: vec![path(0), path(1), path(0)],
            })
            .collect()
    }

    #[test]
    fn one_change_per_layer_starting_with_the_loaded_colour() {
        let mut cfg = config();
        cfg.prime_tower = None;
        let mut paths = layers(3);
        let plan = assign(&cfg, &mut paths, &[0, 1], &[], None);
        assert_eq!(plan.first_tool, 0);
        let tools = |lp: &LayerPaths| lp.paths.iter().map(|p| p.tool.unwrap()).collect::<Vec<_>>();
        assert_eq!(tools(&paths[0]), vec![0, 0, 1]);
        assert_eq!(tools(&paths[1]), vec![1, 0, 0]);
        assert_eq!(tools(&paths[2]), vec![0, 0, 1]);
        assert_eq!(plan.changes, 3);
    }

    #[test]
    fn a_layer_ends_with_a_colour_the_next_one_needs() {
        let mut cfg = config();
        cfg.prime_tower = None;
        let mut paths = layers(2);
        // The second layer only has the object of filament 0.
        paths[1].paths.retain(|p| p.object == 0);
        let plan = assign(&cfg, &mut paths, &[0, 1], &[], None);
        assert_eq!((plan.first_tool, plan.changes), (1, 1));
    }

    #[test]
    fn a_change_on_the_preview_switches_every_object_from_that_layer() {
        let mut cfg = config();
        cfg.prime_tower = None;
        let mut paths = layers(4);
        // Both objects use filament 0; from 0.6 mm (third layer) on, filament 2.
        let plan = assign(&cfg, &mut paths, &[0, 0], &[(0.6, 2)], None);
        let tools = |lp: &LayerPaths| lp.paths.iter().map(|p| p.tool.unwrap()).collect::<Vec<_>>();
        assert_eq!(tools(&paths[1]), vec![0, 0, 0]);
        assert_eq!(tools(&paths[2]), vec![2, 2, 2]);
        assert_eq!(tools(&paths[3]), vec![2, 2, 2]);
        assert_eq!(plan.changes, 1);
    }

    #[test]
    fn the_tower_primes_after_each_change() {
        let mut cfg = config();
        cfg.prime_tower = Some(PrimeTower {
            x: 15.0,
            y: 220.0,
            width: 30.0,
            volume: 30.0,
            brim_width: 5.0,
            speed: 90.0,
            max_speed: 90.0,
            extra_flow: 1.0,
            purge_gap: 1.0,
            tool: None,
            rib: None,
        });
        let mut paths = layers(2);
        let plan = assign(&cfg, &mut paths, &[0, 1], &[], None);
        let ((x0, y0), (x1, y1)) = plan.tower.unwrap();
        assert!((x1 - x0 - 30.0).abs() < 1e-9 && y1 - y0 >= MIN_DEPTH);
        for lp in &paths {
            // The dense strip comes right after the switch, in the new colour.
            let first_tower = lp
                .paths
                .iter()
                .position(|p| p.role == Role::PrimeTower)
                .unwrap();
            let before = lp.paths[first_tower - 1].tool;
            assert_ne!(before, lp.paths[first_tower].tool);
            assert_eq!(lp.paths[first_tower].tool, lp.paths.last().unwrap().tool);
        }
    }

    #[test]
    fn counts_the_printer_purge_time() {
        let text = "T1\n;;; G1 E30 F300\n;;; M400 P3000\n; G1 X10 F60\nG1 X10 F600\nG1 X20\n";
        // 6 s pushing, 3 s waiting, 1 s moving 10 mm (the first XY sets the start).
        assert!((change_seconds(text, 0.2) - 10.0).abs() < 1e-9);
    }

    #[test]
    fn measures_net_filament_consumed_by_change_macro() {
        let text = "\
;;; G1 E-3 F3600\n\
;;; G1 E-1 F3600\n\
;;; G1 E-30 F300\n\
;;; G1 E-30 F300\n\
T1\n\
;;; G1 E30 F300\n\
;;; G1 E34.65 F300\n\
;;; G1 E81.7605 F300\n\
;;; G1 E-2 F3600\n\
;;; G1 E2 F1800\n";
        let net = change_filament_mm(text).expect("has E moves");
        // -64 + 30 + 34.65 + 81.7605 = 82.4105 mm
        assert!((net - 82.4105).abs() < 1e-4, "got {net}");
        assert!(change_filament_mm("T1\nM400\n").is_none());
    }
}
