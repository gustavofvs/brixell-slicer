//! Reads sliced G-code: the summary the slicer writes (time, filament per
//! color, layers) and the tool paths for the layer preview.
//!
//! Written for OrcaSlicer-style output (also Anycubic Slicer Next and Bambu
//! Studio), which marks layers with `;LAYER_CHANGE` / `;Z:` and features with
//! `;TYPE:`. The Brixell engine will write the same markers.

use serde::{Deserialize, Serialize};

/// Summary of a sliced job.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GcodeSummary {
    /// Total print time estimated by the slicer, in seconds.
    pub print_seconds: u64,
    /// Grams used by each filament (index = extruder/ACE slot - 1).
    pub grams_per_filament: Vec<f64>,
    /// Millimetres of filament used by each filament.
    pub mm_per_filament: Vec<f64>,
    pub layer_count: u32,
    /// Times the printer switches filament during the print.
    pub filament_changes: u32,
    /// Net purge filament used across all tool changes, in grams.
    pub purge_grams: f64,
    pub max_z: f64,
    /// Filament swaps the person makes by hand, in print order.
    pub swaps: Vec<FilamentSwap>,
    /// Printing without supports: heights (mm) where a part starts in mid
    /// air, which that mode cannot print.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub floating_starts: Vec<f64>,
    /// Printing without supports: heights (mm) where a part starts in mid
    /// air and a thin pillar holds it.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub pillars: Vec<f64>,
    /// Printing without supports: how far (mm) waves of plastic get from
    /// what holds them. Past a few centimetres they may curl.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wave_reach: Option<f64>,
    /// The Brix that stands in for the prime tower, when asked: "printed", or
    /// why there is none ("no room", "too tall").
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prime_figure: Option<String>,
    /// Every filament change in print order: the ones by hand and the ones
    /// the ACE or AMS makes.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub changes: Vec<FilamentSwap>,
    /// Layers as the file counts them: parts printed in turns pass the same
    /// height more than once.
    pub file_layers: u32,
    /// What "change colour less" did with this plate: `used`, or why not.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color_blocks: Option<String>,
}

/// One change of filament during the print.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilamentSwap {
    /// Layer where it happens, from 0 in the order of the file.
    pub layer: u32,
    pub z: f64,
    /// Filament slots, from 1.
    pub from: u8,
    pub to: u8,
    /// Print time until the start of that layer, without the stops.
    pub seconds: u64,
}

const SWAP_MARK: &str = "BRIXELL_SWAP ";

/// The comment that marks a swap by hand; slots from 0. There is no `T`
/// command to read then, so the summary and the preview go by it.
pub fn swap_marker(from: u8, to: u8, seconds: impl std::fmt::Display) -> String {
    format!("; {SWAP_MARK}T{from} T{to} {seconds}")
}

/// (from, to, seconds) of a [`swap_marker`] comment, without its `;`.
fn swap_mark(comment: &str) -> Option<(u8, u8, u64)> {
    let mut words = comment.strip_prefix(SWAP_MARK)?.split_ascii_whitespace();
    let mut slot = || words.next()?.strip_prefix('T')?.parse().ok();
    let (from, to) = (slot()?, slot()?);
    Some((from, to, words.next()?.parse().ok()?))
}

impl GcodeSummary {
    pub fn total_grams(&self) -> f64 {
        self.grams_per_filament.iter().sum()
    }
}

/// Parses "1d 2h 3m 4s" (any subset) into seconds.
pub fn parse_duration(s: &str) -> Option<u64> {
    let mut total = 0u64;
    let mut any = false;
    for part in s.split_ascii_whitespace() {
        let (num, unit) = part.split_at(part.find(|c: char| !c.is_ascii_digit())?);
        let n: u64 = num.parse().ok()?;
        total += n * match unit {
            "d" => 86_400,
            "h" => 3_600,
            "m" => 60,
            "s" => 1,
            _ => return None,
        };
        any = true;
    }
    any.then_some(total)
}

fn list(value: &str) -> Vec<f64> {
    value
        .split(',')
        .filter_map(|v| v.trim().parse().ok())
        .collect()
}

/// Reads the summary from the comments and the layer and tool markers.
pub fn summarize(gcode: &str) -> GcodeSummary {
    let mut s = GcodeSummary::default();
    let mut layers = 0u32;
    // Parts printed in turns pass the same height again; it is one layer.
    let mut heights = std::collections::HashSet::new();
    let mut current_tool: Option<u32> = None;
    let mut layer_z = 0.0;
    // Minutes left at the start (`M73`), and how far the print is by them.
    let mut minutes: Option<u64> = None;
    let mut seconds = 0u64;

    for line in gcode.lines() {
        let line = line.trim();
        if let Some(comment) = line.strip_prefix(';') {
            let comment = comment.trim();
            if comment == "LAYER_CHANGE" {
                layers += 1;
            } else if let Some(z) = comment.strip_prefix("Z:") {
                if let Ok(z) = z.trim().parse::<f64>() {
                    s.max_z = s.max_z.max(z);
                    layer_z = z;
                    heights.insert((z * 1000.0).round() as i64);
                }
            } else if let Some((from, to, seconds)) = swap_mark(comment) {
                s.filament_changes += 1;
                let swap = FilamentSwap {
                    layer: layers.saturating_sub(1),
                    z: layer_z,
                    from: from.saturating_add(1),
                    to: to.saturating_add(1),
                    seconds,
                };
                s.changes.push(swap.clone());
                s.swaps.push(swap);
            } else if let Some((key, value)) = comment.split_once('=') {
                let (key, value) = (key.trim(), value.trim());
                match key {
                    "estimated printing time (normal mode)" | "total estimated time" => {
                        if let Some(t) = parse_duration(value) {
                            s.print_seconds = t;
                        }
                    }
                    "filament used [g]" => s.grams_per_filament = list(value),
                    "supportless floating starts" => s.floating_starts = list(value),
                    "supportless pillars" => s.pillars = list(value),
                    "supportless reach" => {
                        s.wave_reach = value.parse().ok().filter(|r: &f64| r.is_finite());
                    }
                    "prime figure" => s.prime_figure = Some(value.to_owned()),
                    "color blocks" => s.color_blocks = Some(value.to_owned()),
                    "filament used [mm]" => s.mm_per_filament = list(value),
                    "total purge used [g]" => {
                        if let Ok(g) = value.parse::<f64>()
                            && g.is_finite()
                            && g >= 0.0
                        {
                            s.purge_grams = g;
                        }
                    }
                    "total layers count" | "total layer number" => {
                        if let Ok(n) = value.parse() {
                            layers = layers.max(n);
                            s.layer_count = n;
                        }
                    }
                    _ => {}
                }
            }
        } else if let Some(t) = tool_change(line) {
            if let Some(from) = current_tool.filter(|&c| c != t) {
                s.filament_changes += 1;
                s.changes.push(FilamentSwap {
                    layer: layers.saturating_sub(1),
                    z: layer_z,
                    // Below MAX_TOOLS, so they fit.
                    from: from as u8 + 1,
                    to: t as u8 + 1,
                    seconds,
                });
            }
            current_tool = Some(t);
        } else if let Some(left) = minutes_left(line) {
            let total = *minutes.get_or_insert(left);
            seconds = total.saturating_sub(left) * 60;
        }
    }
    s.file_layers = layers;
    s.layer_count = if heights.is_empty() {
        s.layer_count.max(layers)
    } else {
        heights.len() as u32
    };
    s
}

/// `T1` → Some(1). Ignores `T` in other commands and comments, and the high
/// numbers Bambu Lab uses for other things (`T255` unloads, `T1000` picks the
/// nozzle).
fn tool_change(line: &str) -> Option<u32> {
    let word = line.split([';', ' ']).next()?;
    let n = word.strip_prefix('T')?.parse().ok()?;
    (n < MAX_TOOLS).then_some(n)
}

/// `M73 P12 R34` → 34, the minutes the printer still shows.
fn minutes_left(line: &str) -> Option<u64> {
    line.strip_prefix("M73 ")?
        .split_ascii_whitespace()
        .find_map(|w| w.strip_prefix('R')?.parse().ok())
}

/// More filaments than any changer holds.
const MAX_TOOLS: u32 = 64;

/// Starts the header line of each part a printer can leave out: see
/// [`printed_parts`].
pub const OBJECT_LINE: &str = "; BRIXELL_OBJECT ";

/// A part of a print the printer can leave out when it fails.
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct PrintedPart {
    /// The printer's number for it (Bambu Lab), from 1.
    pub id: u32,
    /// The printer's name for it (Klipper).
    pub label: String,
    /// The person's name for it.
    pub name: String,
    /// Outline on the plate, mm.
    pub outline: Vec<[f64; 2]>,
}

/// The parts of a print the printer can leave out, from the top of its G-code.
pub fn printed_parts(gcode: impl std::io::BufRead) -> Vec<PrintedPart> {
    let mut parts = Vec::new();
    for line in gcode.lines().map_while(Result::ok) {
        if let Some(part) = line.strip_prefix(OBJECT_LINE) {
            parts.extend(serde_json::from_str::<PrintedPart>(part));
        } else if line.starts_with("; HEADER_BLOCK_END") {
            break;
        }
    }
    parts
}

/// `; BRIXELL_ORIGIN -185 -185` → where the G-code puts the front left of the
/// bed, on printers with their zero elsewhere.
fn origin(comment: &str) -> Option<(f32, f32)> {
    let mut words = comment
        .strip_prefix("BRIXELL_ORIGIN ")?
        .split_ascii_whitespace();
    Some((words.next()?.parse().ok()?, words.next()?.parse().ok()?))
}

/// What a piece of path is, for coloring the preview.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum Feature {
    OuterWall = 0,
    InnerWall = 1,
    OverhangWall = 2,
    SparseInfill = 3,
    SolidInfill = 4,
    TopSurface = 5,
    BottomSurface = 6,
    Bridge = 7,
    GapFill = 8,
    SkirtBrim = 9,
    Support = 10,
    SupportInterface = 11,
    PrimeTower = 12,
    Ironing = 13,
    Travel = 14,
    Other = 15,
}

impl Feature {
    fn from_type(name: &str) -> Self {
        match name.trim().to_ascii_lowercase().as_str() {
            "outer wall" | "external perimeter" => Self::OuterWall,
            "inner wall" | "perimeter" => Self::InnerWall,
            "overhang wall" | "overhang perimeter" => Self::OverhangWall,
            "sparse infill" | "internal infill" => Self::SparseInfill,
            "internal solid infill" | "solid infill" => Self::SolidInfill,
            "top surface" | "top solid infill" => Self::TopSurface,
            "bottom surface" => Self::BottomSurface,
            "bridge" | "internal bridge" | "bridge infill" => Self::Bridge,
            "gap infill" | "gap fill" => Self::GapFill,
            "skirt" | "brim" | "skirt/brim" => Self::SkirtBrim,
            "support" | "support material" | "support transition" => Self::Support,
            "support interface" | "support material interface" => Self::SupportInterface,
            "prime tower" | "wipe tower" => Self::PrimeTower,
            "ironing" => Self::Ironing,
            _ => Self::Other,
        }
    }
}

/// Extruding moves of one layer, packed for the preview.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerPaths {
    pub z: f32,
    /// x1, y1, x2, y2 per segment.
    pub segments: Vec<f32>,
    /// One feature per segment.
    pub features: Vec<u8>,
    /// One tool (ACE slot, from 0) per segment.
    pub tools: Vec<u8>,
    /// G-code line (from 1) of each segment, so the preview can show the code.
    pub lines: Vec<u32>,
    /// Seconds each segment takes at its feed rate (no acceleration, so a
    /// little short; the preview scales the sum to the slicer's total).
    pub seconds: Vec<f32>,
    /// Seconds of the layer spent travelling, retracting and changing Z.
    pub travel_seconds: f32,
    /// Feed rate of each segment, mm/s.
    pub speeds: Vec<f32>,
    /// Line width of each segment, mm (Orca's `;WIDTH:`, or worked out from
    /// the plastic pushed when the slicer did not say).
    pub widths: Vec<f32>,
    /// Layer height of each segment, mm (`;HEIGHT:`).
    pub heights: Vec<f32>,
    /// Part fan of each segment, 0–100 %.
    pub fans: Vec<f32>,
    /// Nozzle temperature of each segment, °C.
    pub temps: Vec<f32>,
    /// Plastic melted per second on each segment, mm³/s.
    pub flows: Vec<f32>,
}

/// Cross-section of 1.75 mm filament, mm²: turns E (mm of filament) into mm³.
const FILAMENT_AREA: f32 = std::f32::consts::PI * 0.875 * 0.875;

/// The numbered words of a move (`X12.3 E0.01`) up to its comment, if any. A
/// print has millions of them, so plain decimals are read digit by digit.
struct Words<'a>(&'a [u8]);

impl Iterator for Words<'_> {
    type Item = (u8, f32);

    fn next(&mut self) -> Option<(u8, f32)> {
        loop {
            let from = self.0.iter().position(|b| !b.is_ascii_whitespace())?;
            let rest = &self.0[from..];
            if rest[0] == b';' {
                return None;
            }
            let len = rest
                .iter()
                .position(|b| b.is_ascii_whitespace() || *b == b';')
                .unwrap_or(rest.len());
            self.0 = &rest[len..];
            if let Some(v) = decimal(&rest[1..len]) {
                return Some((rest[0], v));
            }
        }
    }
}

fn decimal(text: &[u8]) -> Option<f32> {
    const TENS: [f64; 10] = [1.0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9];
    let slow = || std::str::from_utf8(text).ok()?.parse().ok();
    let (negative, digits) = match text {
        [b'-', rest @ ..] => (true, rest),
        rest => (false, rest),
    };
    // Longer numbers could overflow the integer below.
    if digits.is_empty() || digits.len() > 10 {
        return slow();
    }
    let (mut value, mut decimals, mut point) = (0u64, 0usize, false);
    for &b in digits {
        match b {
            b'0'..=b'9' => {
                value = value * 10 + u64::from(b - b'0');
                decimals += usize::from(point);
            }
            b'.' if !point => point = true,
            _ => return slow(),
        }
    }
    if digits == b"." {
        return None;
    }
    let v = (value as f64 / TENS[decimals]) as f32;
    Some(if negative { -v } else { v })
}

/// Walks the moves and groups extrusions by layer. Travel moves are left
/// out; they would only clutter the preview.
pub fn toolpaths(gcode: &str) -> Vec<LayerPaths> {
    let mut layers: Vec<LayerPaths> = Vec::new();
    let (mut x, mut y, mut z, mut e) = (0f32, 0f32, 0f32, 0f32);
    let mut absolute = true;
    let mut absolute_e = true;
    let mut feature = Feature::Other;
    let mut tool = 0u8;
    let mut pending_layer = false;
    // The start code's purge line is not a layer of the print.
    let mut started = false;
    let (mut ox, mut oy) = (0f32, 0f32);
    // Feed rate in mm/s (G-code F is mm/min).
    let mut feed = 25f32;
    let mut width: Option<f32> = None;
    let mut height: Option<f32> = None;
    // Without `;HEIGHT:`, a layer is as thick as the step from the one below.
    let mut layer_step = 0.2f32;
    let mut last_layer_z = 0f32;
    let mut fan = 0f32;
    let mut temp = 0f32;

    for (index, raw) in gcode.lines().enumerate() {
        let line = raw.trim();
        if let Some(comment) = line.strip_prefix(';') {
            let comment = comment.trim();
            if comment == "LAYER_CHANGE" {
                pending_layer = true;
            } else if let Some(v) = comment.strip_prefix("Z:") {
                if pending_layer {
                    if !started {
                        started = true;
                        layers.clear();
                    }
                    let lz: f32 = v.trim().parse().unwrap_or(z);
                    if lz > last_layer_z {
                        layer_step = lz - last_layer_z;
                    }
                    last_layer_z = lz;
                    height = None;
                    layers.push(LayerPaths {
                        z: lz,
                        ..Default::default()
                    });
                    pending_layer = false;
                }
            } else if let Some(t) = comment.strip_prefix("TYPE:") {
                feature = Feature::from_type(t);
            } else if let Some(v) = comment.strip_prefix("WIDTH:") {
                width = v.trim().parse().ok();
            } else if let Some(v) = comment.strip_prefix("HEIGHT:") {
                height = v.trim().parse().ok();
            } else if let Some(at) = origin(comment) {
                (ox, oy) = at;
                (x, y) = (-ox, -oy);
            } else if let Some((_, to, _)) = swap_mark(comment) {
                tool = to;
            }
            continue;
        }
        // Nearly every line is a move, and `Words` stops at a comment by itself.
        let is_move = matches!(line.as_bytes(), [b'G', b'0' | b'1', b' ', ..]);
        let (cmd, rest) = if is_move {
            line.split_at(2)
        } else {
            let code = line.split(';').next().unwrap_or("");
            code.split_at(
                code.find(|c: char| c.is_ascii_whitespace())
                    .unwrap_or(code.len()),
            )
        };
        let words = rest.split_ascii_whitespace();
        match cmd {
            "G90" => absolute = true,
            "G91" => absolute = false,
            "M82" => absolute_e = true,
            "M83" => absolute_e = false,
            "M106" | "M107" => {
                let mut speed = if cmd == "M107" { Some(0.0) } else { None };
                let mut main_fan = true;
                for w in words {
                    if let Some(v) = w.strip_prefix('S') {
                        speed = v.parse::<f32>().ok();
                    } else if let Some(v) = w.strip_prefix('P') {
                        main_fan = v == "0";
                    }
                }
                if let (true, Some(v)) = (main_fan, speed) {
                    fan = (v / 255.0 * 100.0).clamp(0.0, 100.0);
                }
            }
            "M104" | "M109" => {
                for w in words {
                    if let Some(v) = w.strip_prefix('S').and_then(|v| v.parse::<f32>().ok()) {
                        temp = v;
                    }
                }
            }
            "G92" => {
                for w in words {
                    if let Some(v) = w.strip_prefix('E') {
                        e = v.parse().unwrap_or(0.0);
                    }
                }
            }
            "G0" | "G1" | "G2" | "G3" => {
                let (mut nx, mut ny, mut nz) = (x, y, z);
                let mut de = 0f32;
                let (mut ci, mut cj) = (0f32, 0f32);
                for (axis, v) in Words(rest.as_bytes()) {
                    match axis {
                        b'X' => nx = if absolute { v - ox } else { x + v },
                        b'Y' => ny = if absolute { v - oy } else { y + v },
                        b'Z' => nz = if absolute { v } else { z + v },
                        b'E' => {
                            if absolute_e {
                                de = v - e;
                                e = v;
                            } else {
                                de = v;
                            }
                        }
                        b'F' if v > 0.0 => feed = v / 60.0,
                        b'I' => ci = v,
                        b'J' => cj = v,
                        _ => {}
                    }
                }
                if (cmd == "G2" || cmd == "G3") && (ci != 0.0 || cj != 0.0) {
                    // Arcs are drawn as short chords so the preview stays round.
                    let pts = arc_points((x, y), (nx, ny), (x + ci, y + cj), cmd == "G3");
                    let steps = pts.len() as f32;
                    for (k, (px, py)) in pts.into_iter().enumerate() {
                        let pz = z + (nz - z) * (k as f32 + 1.0) / steps;
                        let xy = (px - x).hypot(py - y);
                        let part = de / steps;
                        let secs = xy.max(part.abs()) / feed;
                        if part > 0.0 && xy > 0.0 {
                            if layers.is_empty() {
                                layers.push(LayerPaths {
                                    z: pz,
                                    ..Default::default()
                                });
                            }
                            let layer = layers.last_mut().expect("layer exists");
                            layer.segments.extend_from_slice(&[x, y, px, py]);
                            layer.features.push(feature as u8);
                            layer.tools.push(tool);
                            layer
                                .lines
                                .push(u32::try_from(index + 1).unwrap_or(u32::MAX));
                            layer.seconds.push(secs);
                            let volume = part * FILAMENT_AREA;
                            let h = height.unwrap_or(layer_step);
                            layer.speeds.push(feed);
                            layer.heights.push(h);
                            layer
                                .widths
                                .push(width.unwrap_or_else(|| volume / (xy * h).max(1e-6)));
                            layer.fans.push(fan);
                            layer.temps.push(temp);
                            layer
                                .flows
                                .push(if secs > 0.0 { volume / secs } else { 0.0 });
                        } else if let Some(layer) = layers.last_mut() {
                            layer.travel_seconds += secs;
                        }
                        (x, y, z) = (px, py, pz);
                    }
                    continue;
                }
                let moved = nx != x || ny != y;
                let xy = (nx - x).hypot(ny - y);
                // A move takes as long as its longest axis; E alone is a retraction.
                let secs = xy.max((nz - z).abs()).max(de.abs()) / feed;
                if de > 0.0 && moved {
                    if layers.is_empty() {
                        layers.push(LayerPaths {
                            z: nz,
                            ..Default::default()
                        });
                    }
                    let layer = layers.last_mut().expect("layer exists");
                    layer.segments.extend_from_slice(&[x, y, nx, ny]);
                    layer.features.push(feature as u8);
                    layer.tools.push(tool);
                    layer
                        .lines
                        .push(u32::try_from(index + 1).unwrap_or(u32::MAX));
                    layer.seconds.push(secs);
                    let volume = de * FILAMENT_AREA;
                    let h = height.unwrap_or(layer_step);
                    layer.speeds.push(feed);
                    layer.heights.push(h);
                    layer
                        .widths
                        .push(width.unwrap_or_else(|| volume / (xy * h).max(1e-6)));
                    layer.fans.push(fan);
                    layer.temps.push(temp);
                    layer
                        .flows
                        .push(if secs > 0.0 { volume / secs } else { 0.0 });
                } else if let Some(layer) = layers.last_mut() {
                    layer.travel_seconds += secs;
                }
                (x, y, z) = (nx, ny, nz);
            }
            t if t.starts_with('T') => {
                if let Some(n) = tool_change(t).and_then(|n| u8::try_from(n).ok()) {
                    tool = n;
                }
            }
            _ => {}
        }
    }
    layers
}

/// Points along an arc from `a` to `b` around `c`, ending exactly at `b`,
/// about one every 0.5 mm (at least 2, at most 720).
fn arc_points(a: (f32, f32), b: (f32, f32), c: (f32, f32), ccw: bool) -> Vec<(f32, f32)> {
    let r = (a.0 - c.0).hypot(a.1 - c.1);
    let start = (a.1 - c.1).atan2(a.0 - c.0);
    let end = (b.1 - c.1).atan2(b.0 - c.0);
    let tau = std::f32::consts::TAU;
    let mut sweep = end - start;
    if ccw {
        if sweep <= 0.0 {
            sweep += tau;
        }
    } else if sweep >= 0.0 {
        sweep -= tau;
    }
    let steps = ((sweep.abs() * r / 0.5).ceil() as usize).clamp(2, 720);
    (1..=steps)
        .map(|k| {
            if k == steps {
                return b;
            }
            let t = start + sweep * k as f32 / steps as f32;
            (c.0 + r * t.cos(), c.1 + r * t.sin())
        })
        .collect()
}

/// Adds a pause before the layers at the given heights (mm): the printer runs
/// `pause_gcode` (Orca's `machine_pause_gcode`, `M600` on the Kobra 4) once the
/// nozzle is at that layer and before it prints anything there, so the user
/// can swap filament or drop in a magnet or a nut.
///
/// A height matches the first layer at or above it, so a pause set on the
/// preview survives a re-slice that shifts layers a little.
pub fn insert_pauses(gcode: &str, heights: &[f64], pause_gcode: &str) -> String {
    let mut todo: Vec<f64> = heights.iter().copied().filter(|h| h.is_finite()).collect();
    todo.sort_by(f64::total_cmp);
    todo.dedup_by(|a, b| (*a - *b).abs() < 1e-6);
    let mut out = String::with_capacity(gcode.len() + todo.len() * 64);
    let mut next = 0;
    let mut in_change = false;
    let mut armed: Option<f64> = None;
    let emit_pause = |out: &mut String, armed: &mut Option<f64>| {
        if let Some(z) = armed.take() {
            out.push_str(&format!("; BRIXELL_PAUSE before layer at {z:.2} mm\n"));
            for l in pause_gcode.lines() {
                out.push_str(l);
                out.push('\n');
            }
        }
    };
    for line in gcode.lines() {
        let trimmed = line.trim();
        let comment = trimmed.strip_prefix(';').map(str::trim);
        match comment {
            Some("LAYER_CHANGE") => in_change = true,
            Some(c) if in_change && c.starts_with("Z:") => {
                in_change = false;
                if let (Some(&want), Ok(z)) = (todo.get(next), c[2..].trim().parse::<f64>())
                    && z + 0.005 >= want
                {
                    armed = Some(z);
                    // Several pauses below this layer collapse into one.
                    while todo.get(next).is_some_and(|&h| z + 0.005 >= h) {
                        next += 1;
                    }
                }
            }
            Some(c) if c.starts_with("TYPE:") => emit_pause(&mut out, &mut armed),
            None if armed.is_some() => {
                let code = trimmed.split(';').next().unwrap_or("").trim();
                let is_xy_move = ["G0 ", "G1 ", "G2 ", "G3 "]
                    .iter()
                    .any(|g| code.starts_with(g))
                    && code
                        .split_ascii_whitespace()
                        .skip(1)
                        .any(|w| w.starts_with('X') || w.starts_with('Y'));
                if code.starts_with("EXCLUDE_OBJECT_START")
                    || code.starts_with("M624")
                    || is_xy_move
                {
                    emit_pause(&mut out, &mut armed);
                }
            }
            _ => {}
        }
        out.push_str(line);
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "\
; HEADER_BLOCK_START
; total layer number: 2
; HEADER_BLOCK_END
M83
T0
;LAYER_CHANGE
;Z:0.2
;HEIGHT:0.2
G1 Z0.2 F600
;TYPE:Outer wall
G1 X10 Y0 F3000
G1 X20 Y0 E0.5
G1 X20 Y10 E0.5
;TYPE:Sparse infill
G1 X10 Y10 E0.4
G1 X0 Y0 F12000
T1
;LAYER_CHANGE
;Z:0.4
G1 Z0.4
;TYPE:Prime tower
G1 X5 Y5 E0.3 ; with a comment
T0
; filament used [mm] = 1000.50, 200.25
; filament used [g] = 3.01, 0.60
; total filament used [g] = 3.61
; total layers count = 2
; estimated printing time (normal mode) = 1h 2m 3s
";

    #[test]
    fn move_words_read_like_the_standard_parser() {
        for text in [
            "12.345",
            "-0.5",
            ".25",
            "7",
            "7.",
            "-.5",
            "1e3",
            "+4",
            "123456789.123",
        ] {
            assert_eq!(decimal(text.as_bytes()), text.parse().ok(), "{text}");
        }
        for text in ["", "-", ".", "1.2.3", "abc"] {
            assert_eq!(decimal(text.as_bytes()), None, "{text}");
        }
        let words: Vec<_> = Words(b" X1.5  Ybad E-0.8 F;Z9").collect();
        assert_eq!(words, [(b'X', 1.5), (b'E', -0.8)]);
    }

    #[test]
    fn arcs_are_drawn_round_in_the_preview() {
        let g = ";LAYER_CHANGE\n;Z:0.2\nG1 X10 Y0 F3000\nG3 X-10 Y0 I-10 J0 E2\n";
        let layers = toolpaths(g);
        let l = &layers[0];
        let n = l.segments.len() / 4;
        assert!(n > 20, "{n}");
        for s in l.segments.chunks(4) {
            let r = s[2].hypot(s[3]);
            assert!((r - 10.0).abs() < 0.01, "{r}");
            // Counter-clockwise from (10, 0) goes through positive Y.
            assert!(s[3] >= -1e-3);
        }
        let e: f32 = l.widths.len() as f32;
        assert_eq!(e as usize, n);
    }

    #[test]
    fn reads_the_summary() {
        let s = summarize(SAMPLE);
        assert_eq!(s.print_seconds, 3723);
        assert_eq!(s.grams_per_filament, vec![3.01, 0.60]);
        assert_eq!(s.mm_per_filament, vec![1000.50, 200.25]);
        assert_eq!(s.layer_count, 2);
        assert_eq!(s.filament_changes, 2);
        assert_eq!(s.changes.len(), 2);
        assert!(s.swaps.is_empty(), "the ACE makes them, not the person");
        assert!((s.total_grams() - 3.61).abs() < 1e-9);
        assert!((s.max_z - 0.4).abs() < 1e-9);
    }

    #[test]
    fn parses_durations() {
        assert_eq!(parse_duration("2d 1h 0m 5s"), Some(176_405));
        assert_eq!(parse_duration("45s"), Some(45));
        assert_eq!(parse_duration("abc"), None);
        assert_eq!(parse_duration(""), None);
    }

    #[test]
    fn builds_layer_paths() {
        let layers = toolpaths(SAMPLE);
        assert_eq!(layers.len(), 2);
        let first = &layers[0];
        assert!((first.z - 0.2).abs() < 1e-6);
        // Travel to X10 is skipped; three extrusions remain.
        assert_eq!(
            first.features,
            vec![
                Feature::OuterWall as u8,
                Feature::OuterWall as u8,
                Feature::SparseInfill as u8
            ]
        );
        assert_eq!(&first.segments[..4], &[10.0, 0.0, 20.0, 0.0]);
        assert_eq!(first.lines, vec![12, 13, 15]);
        // 10 mm at F3000 (50 mm/s) each.
        for secs in &first.seconds {
            assert!((secs - 0.2).abs() < 1e-5, "{secs}");
        }
        // Z lift at 10 mm/s, the 10 mm travel at 50 mm/s and the 14.1 mm one at 200 mm/s.
        let travel = 0.02 + 0.2 + 200f32.sqrt() / 200.0;
        assert!(
            (first.travel_seconds - travel).abs() < 1e-4,
            "{}",
            first.travel_seconds
        );
        let second = &layers[1];
        assert_eq!(second.features, vec![Feature::PrimeTower as u8]);
        assert_eq!(second.tools, vec![1]);
        // Speed, height, width and flow of each move for the preview colors.
        assert_eq!(first.speeds, vec![50.0, 50.0, 50.0]);
        assert_eq!(first.heights, vec![0.2, 0.2, 0.2]);
        assert!(
            (second.heights[0] - 0.2).abs() < 1e-5,
            "step from the layer below"
        );
        // 0.5 mm of 1.75 filament over 10 mm at 0.2 mm high: about 0.6 mm wide.
        assert!(
            (first.widths[0] - 0.601).abs() < 0.01,
            "{}",
            first.widths[0]
        );
        assert!((first.flows[0] - 0.5 * FILAMENT_AREA / 0.2).abs() < 1e-3);
    }

    #[test]
    fn follows_fan_temperature_and_width_comments() {
        let g = "M83\n;LAYER_CHANGE\n;Z:0.2\n;HEIGHT:0.2\nM104 S215\nM106 S255\n;WIDTH:0.45\nG1 X1 Y0 E0.1 F600\nM106 P2 S0\nM107\nG1 X2 Y0 E0.1\n";
        let l = &toolpaths(g)[0];
        assert_eq!(l.fans, vec![100.0, 0.0]);
        assert_eq!(l.temps, vec![215.0, 215.0]);
        assert_eq!(l.widths, vec![0.45, 0.45]);
        assert_eq!(l.speeds, vec![10.0, 10.0]);
    }

    #[test]
    fn handles_absolute_extrusion_and_resets() {
        let g = "M82\n;LAYER_CHANGE\n;Z:0.2\nG1 X1 Y0 E1\nG92 E0\nG1 X2 Y0 E0.5\nG1 X3 Y0 E0.5\n";
        let layers = toolpaths(g);
        // The last move has no new extrusion (E stays at 0.5).
        assert_eq!(layers[0].features.len(), 2);
    }

    #[test]
    fn pauses_go_before_the_first_move_of_their_layer() {
        let g = ";LAYER_CHANGE\n;Z:0.2\nG1 Z0.2\n;TYPE:Outer wall\nG1 X1 E1\n;LAYER_CHANGE\n;Z:0.4\nG1 Z0.4\n;TYPE:Outer wall\nG1 X2 E1\n;LAYER_CHANGE\n;Z:0.6\nG1 Z0.6\n;TYPE:Inner wall\nG1 X3 E1\n";
        let out = insert_pauses(g, &[0.39, 5.0], "M600");
        let lines: Vec<&str> = out.lines().collect();
        let at = lines
            .iter()
            .position(|l| *l == "M600")
            .expect("pause written");
        assert_eq!(lines[at - 2], "G1 Z0.4");
        assert_eq!(lines[at + 1], ";TYPE:Outer wall");
        assert_eq!(
            out.matches("M600").count(),
            1,
            "a height above the print adds nothing"
        );
        assert_eq!(insert_pauses(g, &[], "M600"), g);
    }

    #[test]
    fn reads_purge_grams_from_summary() {
        let g = format!("{SAMPLE}; total purge used [g] = 16.52\n");
        let s = summarize(&g);
        assert!((s.purge_grams - 16.52).abs() < 1e-9);
    }

    #[test]
    fn pauses_before_exclude_object_and_xy_move_but_after_z_and_retract() {
        let g = "\
;LAYER_CHANGE
;Z:0.4
G1 E-0.8 F1800
G1 Z0.4 F600
EXCLUDE_OBJECT_START NAME=cubo_id_0
G1 X10 Y10 F12000
G1 E0.8 F1800
;TYPE:Outer wall
G1 X20 Y10 E0.5
;LAYER_CHANGE
;Z:0.6
G1 Z0.6 F600
G1 X10 Y10 F12000
G1 E0.8 F1800
;TYPE:Outer wall
G1 X20 Y10 E0.5
";
        let out = insert_pauses(g, &[0.4, 0.6], "M600");
        let lines: Vec<&str> = out.lines().collect();
        let pause_positions: Vec<usize> = lines
            .iter()
            .enumerate()
            .filter_map(|(i, l)| (*l == "M600").then_some(i))
            .collect();
        assert_eq!(pause_positions.len(), 2);
        // First pause goes after G1 Z0.4 and before EXCLUDE_OBJECT_START.
        assert_eq!(lines[pause_positions[0] - 2], "G1 Z0.4 F600");
        assert_eq!(
            lines[pause_positions[0] + 1],
            "EXCLUDE_OBJECT_START NAME=cubo_id_0"
        );
        // Second pause goes after G1 Z0.6 and before the XY travel + unretract.
        assert_eq!(lines[pause_positions[1] - 2], "G1 Z0.6 F600");
        assert_eq!(lines[pause_positions[1] + 1], "G1 X10 Y10 F12000");
    }

    #[test]
    fn changes_say_when_they_happen() {
        let s = summarize(
            "; color blocks = near\nT0\nM73 P0 R30\n;LAYER_CHANGE\n;Z:0.2\nT2\nM73 P50 R12\n\
             ;LAYER_CHANGE\n;Z:0.4\nT2\nT0 ; back\nM73 P100 R0\n",
        );
        let at: Vec<_> = s
            .changes
            .iter()
            .map(|c| (c.layer, c.from, c.to, c.seconds))
            .collect();
        assert_eq!(at, vec![(0, 1, 3, 0), (1, 3, 1, 18 * 60)]);
        assert_eq!((s.filament_changes, s.file_layers), (2, 2));
        assert_eq!(s.color_blocks.as_deref(), Some("near"));
    }

    #[test]
    fn swaps_by_hand_are_read_from_their_marker() {
        let g = format!(
            ";LAYER_CHANGE\n;Z:0.2\nG1 X1 Y1 E1\n;LAYER_CHANGE\n;Z:0.4\n{}\nM600\nG1 X5 Y5 E9\n; total layers count = 2\n",
            swap_marker(0, 2, 90)
        );
        let s = summarize(&g);
        assert_eq!(s.filament_changes, 1);
        assert_eq!(
            s.swaps,
            vec![FilamentSwap {
                layer: 1,
                z: 0.4,
                from: 1,
                to: 3,
                seconds: 90
            }]
        );
        let layers = toolpaths(&g);
        assert_eq!((layers[0].tools[0], layers[1].tools[0]), (0, 2));
    }
}
