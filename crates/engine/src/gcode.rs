//! Turns ordered paths into moves, estimates their time like the printer's
//! motion planner would, slows small layers down so they can cool, and writes
//! the G-code text.

use crate::config::Config;
use crate::geom::{self, to_mm};
use crate::skip::Labels;
use crate::toolpath::{LayerPaths, Path, Role};
use std::fmt::Write as _;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Travel,
    Extrude(Role),
    Retract,
    Unretract,
    /// Moving back over the last line while retracting.
    Wipe,
    /// Z move: layer change or the hop over the part.
    Z,
    /// From here on the moves print this object (Klipper exclude object).
    Object(usize),
    /// From here on the part fan runs at least this fast (0–255), over air;
    /// `None` goes back to the layer's own speed.
    Fan(Option<u8>),
    /// The fan at exactly this (0-255): a hook set it for one line.
    FanExact(u8),
    /// Swap to another filament (the printer's change G-code goes here).
    ToolChange {
        from: u8,
        /// What the nozzle of `to` printed last: `from`, with one nozzle.
        was: u8,
        to: u8,
    },
}

#[derive(Debug, Clone, Copy)]
pub struct Move {
    pub kind: Kind,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    /// Filament pushed (negative pulls back), mm.
    pub e: f64,
    /// mm/s.
    pub speed: f64,
    /// mm/s².
    pub accel: f64,
}

/// Everything about one layer, ready to write.
#[derive(Debug, Clone)]
pub struct LayerMoves {
    pub index: usize,
    pub print_z: f64,
    pub height: f64,
    pub moves: Vec<Move>,
    pub seconds: f64,
    /// Fan of each filament (ACE slot from 0) on this layer, 0–255.
    pub fans: Vec<u8>,
    /// Filament loaded when the layer starts.
    pub tool: u8,
    /// Its temperature past the first layer.
    pub nozzle_temp: f64,
    /// Everything pushed, purges included.
    pub filament_mm: f64,
    /// The same, per filament (ACE slot from 0).
    pub per_tool: Vec<f64>,
    /// Spent only on the changes: purges and the prime tower, per slot (from 0), mm.
    pub purge_per_tool: Vec<f64>,
}

/// Time and filament accounting for one filament change.
#[derive(Debug, Clone, Copy, Default)]
pub struct ChangeCost {
    pub seconds: f64,
    /// Nominal `flush_length` (mm) passed into `change_filament_gcode`.
    pub flush_mm: f64,
    /// Net filament actually consumed (mm) after retract/reload accounting.
    pub consumed_mm: f64,
}

/// The settings of every filament on the plate and what each change costs.
pub struct Tools {
    pub cfgs: Vec<Config>,
    /// Cost of a change, `[(from * n + was) * n + to]`: `was` is what the
    /// nozzle of `to` last held, which is `from` with a single nozzle.
    pub costs: Vec<ChangeCost>,
    /// Settings of the paths with `region` n > 0 (index 0 is unused).
    pub regions: Vec<Config>,
    /// What a hook asked of each line, as `[layer][path]`; empty without one.
    pub tweaks: Vec<Vec<Tweak>>,
    /// The object of each line, as `[layer][path]`, when the printer can leave
    /// one out; empty when it cannot.
    pub owners: Vec<Vec<usize>>,
}

/// Speed, flow and fan a hook gave to one line.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Tweak {
    /// mm/s; `None` keeps the feature's.
    pub speed: Option<f64>,
    pub flow: f64,
    /// Part fan, %; `None` keeps the layer's.
    pub fan: Option<f64>,
}

impl Default for Tweak {
    fn default() -> Self {
        Self {
            speed: None,
            flow: 1.0,
            fan: None,
        }
    }
}

impl Tools {
    pub fn cost(&self, from: u8, was: u8, to: u8) -> ChangeCost {
        let n = self.cfgs.len();
        self.costs
            .get((usize::from(from) * n + usize::from(was)) * n + usize::from(to))
            .copied()
            .unwrap_or_default()
    }

    /// Which nozzle a filament prints with.
    pub fn nozzle(&self, tool: u8) -> usize {
        self.cfgs.get(usize::from(tool)).map_or(0, |c| c.nozzle_at)
    }
}

/// The filament each nozzle last printed with. A nozzle that has not printed
/// yet holds its first one, which the printer loads before starting.
#[derive(Debug, Clone, Copy, Default)]
pub struct Held([Option<u8>; 2]);

impl Held {
    /// Puts `tool` in its nozzle and tells what was there.
    pub fn load(&mut self, tools: &Tools, tool: u8) -> u8 {
        match self.0.get_mut(tools.nozzle(tool)) {
            Some(slot) => slot.replace(tool).unwrap_or(tool),
            None => tool,
        }
    }
}

/// Where the head is when a layer starts.
#[derive(Debug, Clone, Copy)]
pub struct Start {
    pub x: f64,
    pub y: f64,
    pub retracted: bool,
    /// Printing one object after another: the height to rise to before
    /// going over to this one's first layer.
    pub lift: Option<f64>,
    /// Filament loaded when the layer starts.
    pub tool: u8,
    /// What each nozzle holds by then.
    pub held: Held,
    /// The print's last layer.
    pub last: bool,
    /// Seconds the trip to the timelapse camera takes on this layer.
    pub picture: f64,
    /// Position of the layer in the print.
    pub at: usize,
    /// Top of the lines a hook raised over their layer so far (absolute, mm):
    /// travels stay above it. 0 without any.
    pub raised: f64,
}

/// Speed of `path` on layer `index`: the first `slow_down_layers` layers
/// climb evenly from the first layer's speeds to the normal ones.
fn speed_at(cfg: &Config, path: &Path, index: usize) -> f64 {
    let n = cfg.slow_down_layers.max(1);
    if index == 0 {
        return speed_for(cfg, path, true);
    }
    let normal = speed_for(cfg, path, false);
    if index >= n {
        return normal;
    }
    let slow = speed_for(cfg, path, true);
    // Never faster than the layer would print anyway (overhangs stay slow).
    normal.min(slow + (normal - slow) * index as f64 / n as f64)
}

/// Wall speed by how much of the line hangs (%). As in Orca, each setting is
/// reached where its quarter ends and the speed slides from one to the next.
fn hanging_speed(cfg: &Config, hang: u8, base: f64) -> f64 {
    let hang = f64::from(hang);
    let [a, b, c, d] = cfg
        .overhang_speeds
        .map(|s| if s > 0.0 { s.min(base) } else { base });
    let marks = [(10.0, base), (25.0, a), (50.0, b), (75.0, c), (87.0, d)];
    if hang <= marks[0].0 {
        return base;
    }
    if cfg.overhang_classic {
        // Steps: each band takes the speed of its upper mark.
        return marks.iter().find(|m| hang <= m.0).map_or(d, |m| m.1);
    }
    marks.windows(2).find(|w| hang <= w[1].0).map_or(d, |w| {
        w[0].1 + (w[1].1 - w[0].1) * (hang - w[0].0) / (w[1].0 - w[0].0)
    })
}

fn speed_for(cfg: &Config, path: &Path, first: bool) -> f64 {
    let wall = |base: f64| hanging_speed(cfg, path.overhang, base);
    if path.role == Role::Skirt && cfg.skirt_speed > 0.0 {
        return cfg.skirt_speed;
    }
    if let Some(sup) = cfg.support.as_ref().filter(|_| !first) {
        match path.role {
            Role::Support => return sup.speed,
            Role::SupportInterface => return sup.interface_speed,
            _ => {}
        }
    }
    if first {
        return match path.role {
            Role::OuterWall
            | Role::InnerWall
            | Role::OverhangWall
            | Role::Skirt
            | Role::Brim
            | Role::Support
            | Role::SupportInterface
            | Role::PrimeTower => wall(cfg.first_layer_speed),
            Role::Ironing => cfg.ironing.as_ref().map_or(cfg.top_speed, |i| i.speed),
            _ => cfg.first_layer_infill_speed,
        };
    }
    let small = |base: f64| match cfg.small_perimeter {
        Some(sp) if is_small_loop(path, sp.radius) => sp.speed.min(base),
        _ => base,
    };
    match path.role {
        Role::OuterWall => wall(small(cfg.outer_wall_speed)),
        // Nothing under it: a bridge along the wall.
        // Without supports every line over air is an arc or leans on one.
        Role::OverhangWall if cfg.supportless => {
            let base = if cfg.overhang_totally_speed > 0.0 {
                cfg.overhang_totally_speed
            } else {
                cfg.bridge_speed
            };
            base.min(if path.overhang == crate::overhang::WAVE {
                crate::supportless::WAVE_SPEED
            } else {
                crate::supportless::WALL_SPEED
            })
        }
        Role::OverhangWall if cfg.overhang_totally_speed > 0.0 => cfg.overhang_totally_speed,
        Role::OverhangWall => cfg.bridge_speed,
        Role::InnerWall => wall(small(cfg.inner_wall_speed)),
        Role::SparseInfill => cfg.sparse_speed,
        Role::SolidInfill | Role::BottomSurface => cfg.solid_speed,
        Role::TopSurface => cfg.top_speed,
        Role::Bridge => cfg.bridge_speed,
        Role::InternalBridge => cfg.internal_bridge_speed,
        Role::GapFill => cfg.gap_speed,
        Role::Skirt | Role::Brim => cfg.first_layer_speed,
        // Only without support settings, which never happens.
        Role::Support | Role::SupportInterface => cfg.sparse_speed,
        Role::Ironing => cfg.ironing.as_ref().map_or(cfg.top_speed, |i| i.speed),
        // Purge strips at the purge speed; the outline and the light part
        // (reached by travel inside the tower) at most at the tower speed.
        Role::PrimeTower => cfg.prime_tower.as_ref().map_or(cfg.sparse_speed, |t| {
            if path.travel_inside {
                t.max_speed.min(cfg.sparse_speed)
            } else {
                t.speed
            }
        }),
    }
}

/// Flow factor of a solid line `len` mm long from the compensation model.
fn small_area_factor(model: &[(f64, f64)], len: f64) -> f64 {
    let Some(&(last_len, last)) = model.last() else {
        return 1.0;
    };
    if len >= last_len {
        return last.clamp(0.0, 2.0);
    }
    let mut prev = (0.0, model[0].1);
    for &(l, f) in model {
        if len <= l {
            let span = (l - prev.0).max(1e-9);
            return (prev.1 + (f - prev.1) * (len - prev.0) / span).clamp(0.0, 2.0);
        }
        prev = (l, f);
    }
    last
}

/// A closed loop no longer than a circle of `radius` (Orca's small perimeter).
fn is_small_loop(path: &Path, radius: f64) -> bool {
    let (Some(a), Some(b)) = (path.points.first(), path.points.last()) else {
        return false;
    };
    if path.points.len() < 4 || geom::dist2(*a, *b) > (geom::SCALE as i64).pow(2) {
        return false;
    }
    path_length(path) <= 2.0 * std::f64::consts::PI * radius
}

fn path_length(path: &Path) -> f64 {
    path.points
        .windows(2)
        .map(|w| (geom::dist2(w[0], w[1]) as f64).sqrt() / geom::SCALE)
        .sum()
}

/// Cornering speed for a move, when the profile sets jerk.
fn jerk_for(cfg: &Config, kind: Kind, first: bool) -> Option<f64> {
    let j = cfg.jerk?;
    Some(match kind {
        Kind::Travel if first => j.first_layer,
        Kind::Travel => j.travel,
        Kind::Extrude(_) if first => j.first_layer,
        Kind::Extrude(Role::OuterWall) => j.outer,
        Kind::Extrude(Role::InnerWall) => j.inner,
        Kind::Extrude(Role::TopSurface) => j.top,
        Kind::Extrude(Role::SparseInfill | Role::SolidInfill | Role::BottomSurface) => j.infill,
        Kind::Extrude(_) => j.default,
        _ => return None,
    })
}

/// The firmware's command for a cornering speed.
fn jerk_line(cfg: &Config, jerk: f64) -> String {
    let v = trim(jerk, 2);
    match cfg.flavor.as_str() {
        "klipper" => format!("SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY={v}"),
        "reprapfirmware" => format!("M566 X{} Y{}", trim(jerk * 60.0, 0), trim(jerk * 60.0, 0)),
        _ => format!("M205 X{v} Y{v}"),
    }
}

fn accel_for(cfg: &Config, role: Role, first: bool) -> f64 {
    let a = if first {
        cfg.first_layer_accel
    } else {
        match role {
            Role::OuterWall => cfg.outer_wall_accel,
            Role::InnerWall => cfg.inner_wall_accel,
            Role::SparseInfill => cfg.sparse_accel,
            Role::SolidInfill | Role::BottomSurface => cfg.solid_accel,
            Role::TopSurface | Role::Ironing => cfg.top_accel,
            Role::Bridge | Role::InternalBridge | Role::OverhangWall => cfg.bridge_accel,
            Role::GapFill => cfg.solid_accel,
            Role::Skirt | Role::Brim => cfg.first_layer_accel,
            Role::Support | Role::SupportInterface => cfg.default_accel,
            Role::PrimeTower => cfg.inner_wall_accel,
        }
    };
    a.min(cfg.max_accel).max(100.0)
}

/// Builds the moves of one layer.
pub fn layer_moves(base: &Config, tools: &Tools, lp: &LayerPaths, start: Start) -> LayerMoves {
    let mut tool = start.tool;
    let mut held = start.held;
    let mut cfg = tools.cfgs.get(usize::from(tool)).unwrap_or(base);
    let mut per_tool = vec![0.0; tools.cfgs.len().max(usize::from(tool) + 1)];
    let mut purge_per_tool = vec![0.0; tools.cfgs.len().max(usize::from(tool) + 1)];
    let mut change_seconds = 0.0;
    let first = lp.index == 0;
    let h = lp.layer.height;
    // In vase mode the layer starts where the last one ended and its
    // outer wall climbs one layer height along its length.
    let spiral = spirals(base, lp.index) && start.lift.is_none();
    let z_top = lp.layer.print_z;
    let z = if spiral { z_top - h } else { z_top };
    let travel_speed = if first {
        cfg.first_layer_travel_speed
    } else {
        cfg.travel_speed
    };
    let travel_accel = if first {
        cfg.first_layer_accel
    } else {
        cfg.travel_accel
    }
    .min(cfg.max_accel);
    let mut moves = Vec::with_capacity(lp.paths.iter().map(|p| p.points.len() + 4).sum());
    let walls = base
        .avoid_walls
        .then(|| crate::combing::Walls::new(&lp.paths));
    let (mut x, mut y) = (start.x, start.y);
    let mut retracted = start.retracted;
    let mut filament = 0.0;
    let push_z = |moves: &mut Vec<Move>, x: f64, y: f64, nz: f64| {
        moves.push(Move {
            kind: Kind::Z,
            x,
            y,
            z: nz,
            e: 0.0,
            speed: base.z_speed,
            accel: travel_accel,
        });
    };

    let mut boost = Kind::Fan(None);
    // Layer change.
    if !spiral && cfg.retract_on_layer_change && !retracted && cfg.retract_length > 0.0 {
        moves.push(Move {
            kind: Kind::Retract,
            x,
            y,
            z: z - h,
            e: -cfg.retract_length,
            speed: cfg.retract_speed,
            accel: travel_accel,
        });
        retracted = true;
    }
    let swaps_up = start.lift.is_some()
        && lp
            .paths
            .iter()
            .find(|p| !p.points.is_empty())
            .is_some_and(|p| p.tool.is_some_and(|t| t != tool));
    if let Some(lz) = start.lift {
        // Up clear of what is printed, over to the next object, then down.
        if !retracted && cfg.retract_length > 0.0 {
            moves.push(Move {
                kind: Kind::Retract,
                x,
                y,
                z: lz,
                e: -cfg.retract_length,
                speed: cfg.retract_speed,
                accel: travel_accel,
            });
            retracted = true;
        }
        push_z(&mut moves, x, y, lz);
        if swaps_up {
            // The filament changes up there: the printer goes to its purge
            // place from here, and must not hit what stands higher.
        } else if let Some(p) = lp.paths.iter().find_map(|p| p.points.first()) {
            (x, y) = (to_mm(p.x), to_mm(p.y));
            moves.push(Move {
                kind: Kind::Travel,
                x,
                y,
                z: lz,
                e: 0.0,
                speed: travel_speed,
                accel: travel_accel,
            });
        }
    }
    if !swaps_up {
        push_z(&mut moves, x, y, z.max(start.raised));
    }

    let mut object: Option<usize> = None;
    let mut last: Option<&Path> = None;
    let mut last_speed = 0.0f64;
    let tweaks = tools.tweaks.get(start.at).map_or(&[][..], Vec::as_slice);
    let owners = tools.owners.get(start.at).map_or(&[][..], Vec::as_slice);
    // Where travels happen: the layer, or over the lines a hook raised.
    let level = z.max(start.raised);
    let mut clear = start.lift.filter(|_| swaps_up).unwrap_or(level);
    for (nth, path) in lp.paths.iter().enumerate() {
        let Some(&p0) = path.points.first() else {
            continue;
        };
        let tweak = tweaks.get(nth).copied().unwrap_or_default();
        if let Some(t) = path.tool.filter(|&t| t != tool) {
            if !retracted && cfg.retract_length > 0.0 {
                (x, y) =
                    retract_with_wipe(cfg, &mut moves, (last, last_speed), (x, y, z), travel_accel);
            }
            let was = held.load(tools, t);
            moves.push(Move {
                kind: Kind::ToolChange {
                    from: tool,
                    was,
                    to: t,
                },
                x,
                y,
                z: if swaps_up { z.max(clear) } else { z },
                e: 0.0,
                speed: 0.0,
                accel: 0.0,
            });
            let cost = tools.cost(tool, was, t);
            change_seconds += cost.seconds;
            if let Some(slot) = per_tool.get_mut(usize::from(t)) {
                *slot += cost.consumed_mm;
            }
            if let Some(slot) = purge_per_tool.get_mut(usize::from(t)) {
                *slot += cost.consumed_mm;
            }
            filament += cost.consumed_mm;
            tool = t;
            cfg = tools.cfgs.get(usize::from(t)).unwrap_or(base);
            // The change ends with the filament pulled back; no wipe over
            // lines of the old colour.
            retracted = cfg.retract_length > 0.0;
            last = None;
            // The writer closed the object label for the change, and set the
            // layer's fan again.
            object = None;
            boost = Kind::Fan(None);
        }
        let own = owners.get(nth).copied().unwrap_or(path.object);
        if object != Some(own) {
            // A part left out takes all its lines with it. Each one pulls the
            // filament back before it ends and pushes it when it starts, so
            // the next one finds it as it expects.
            if !owners.is_empty() && object.is_some() && !retracted && cfg.retract_length > 0.0 {
                (x, y) =
                    retract_with_wipe(cfg, &mut moves, (last, last_speed), (x, y, z), travel_accel);
                retracted = true;
            }
            object = Some(own);
            moves.push(Move {
                kind: Kind::Object(own),
                x,
                y,
                z,
                e: 0.0,
                speed: 0.0,
                accel: 0.0,
            });
        }
        let (sx, sy) = (to_mm(p0.x), to_mm(p0.y));
        let dist = (sx - x).hypot(sy - y);
        if dist > 1e-6 {
            let inside = path.travel_inside && cfg.reduce_infill_retraction;
            let retract = !inside && dist >= cfg.retract_min_travel;
            if retract && !retracted && cfg.retract_length > 0.0 {
                (x, y) =
                    retract_with_wipe(cfg, &mut moves, (last, last_speed), (x, y, z), travel_accel);
                retracted = true;
            }
            let hop = retracted && cfg.z_hop > 0.0;
            let over = clear > z + 1e-6;
            if over && !hop {
                push_z(&mut moves, x, y, clear);
            }
            // Around the walls in the way, when asked; a travel that
            // crosses none stays straight.
            let way = match &walls {
                Some(w) => {
                    let (limit, share) = base.max_detour;
                    w.route((x, y), (sx, sy), if share { limit * dist } else { limit })
                }
                _ => Vec::new(),
            };
            let (nx, ny) = way.first().copied().unwrap_or((sx, sy));
            let first_leg = (nx - x).hypot(ny - y);
            if hop && cfg.travel_slope > 0.0 {
                // Rise along the first part of the travel instead of
                // straight up; a short travel rises over its whole length.
                let rise = cfg.z_hop / cfg.travel_slope.to_radians().tan();
                if rise < first_leg {
                    let t = rise / first_leg;
                    moves.push(Move {
                        kind: Kind::Travel,
                        x: x + (nx - x) * t,
                        y: y + (ny - y) * t,
                        z: clear + cfg.z_hop,
                        e: 0.0,
                        speed: travel_speed,
                        accel: travel_accel,
                    });
                }
            } else if hop {
                push_z(&mut moves, x, y, clear + cfg.z_hop);
            }
            for &(wx, wy) in &way {
                moves.push(Move {
                    kind: Kind::Travel,
                    x: wx,
                    y: wy,
                    z: if hop { clear + cfg.z_hop } else { clear },
                    e: 0.0,
                    speed: travel_speed,
                    accel: travel_accel,
                });
            }
            moves.push(Move {
                kind: Kind::Travel,
                x: sx,
                y: sy,
                z: if hop { clear + cfg.z_hop } else { clear },
                e: 0.0,
                speed: travel_speed,
                accel: travel_accel,
            });
            if hop || over {
                push_z(&mut moves, sx, sy, z);
            }
            (x, y) = (sx, sy);
        } else if swaps_up && clear > level {
            push_z(&mut moves, x, y, z);
        }
        if swaps_up {
            clear = level;
        }
        // The outer wall's filament comes back a little inside the part, so
        // the blob of the restart stays off the surface; then onto the start.
        let inside_start = (retracted && cfg.wipe_before_outer && cfg.wall_ccw.is_none())
            .then(|| path.role == Role::OuterWall)
            .filter(|&o| o)
            .and_then(|_| inward_point(path, path.width));
        if let Some((ix, iy)) = inside_start {
            moves.push(Move {
                kind: Kind::Travel,
                x: ix,
                y: iy,
                z,
                e: 0.0,
                speed: travel_speed,
                accel: travel_accel,
            });
            (x, y) = (ix, iy);
        }
        if retracted {
            moves.push(Move {
                kind: Kind::Unretract,
                x,
                y,
                z,
                e: cfg.retract_length,
                speed: cfg.deretract_speed,
                accel: travel_accel,
            });
            retracted = false;
        }
        if inside_start.is_some() {
            (x, y) = (sx, sy);
            moves.push(Move {
                kind: Kind::Travel,
                x,
                y,
                z,
                e: 0.0,
                speed: travel_speed,
                accel: travel_accel,
            });
        }
        if let Some(&dz0) = path.scarf_z.first()
            && dz0.abs() > 1e-4
        {
            push_z(&mut moves, x, y, z + dz0);
        }
        // An object's own settings, a height range or a modifier.
        let cfg = tools
            .regions
            .get(usize::from(path.region))
            .filter(|_| path.region > 0)
            .unwrap_or(cfg);
        let flow = match path.role {
            Role::Bridge => cfg.bridge_flow,
            Role::InternalBridge => cfg.internal_bridge_flow,
            Role::TopSurface => cfg.top_flow,
            Role::BottomSurface => cfg.bottom_flow,
            Role::PrimeTower => cfg.prime_tower.as_ref().map_or(1.0, |t| t.extra_flow),
            _ => 1.0,
        };
        let e_per_mm = match (path.role, &cfg.ironing) {
            // A thin film: the flow share of a layer-high strip one
            // spacing wide.
            (Role::Ironing, Some(iron)) => {
                let r = cfg.filament_diameter / 2.0;
                iron.flow * iron.spacing * h * cfg.flow_ratio / (std::f64::consts::PI * r * r)
            }
            // A round strand as wide as the nozzle, whatever the layer.
            _ if (path.role == Role::Bridge && cfg.thick_bridges)
                || (path.role == Role::InternalBridge && cfg.thick_internal_bridges)
                || path.overhang == crate::overhang::WAVE =>
            {
                let r = cfg.filament_diameter / 2.0;
                (path.width / 2.0).powi(2) * cfg.flow_ratio / (r * r) * flow
            }
            _ => cfg.e_per_mm(path.width, h) * flow,
        };
        let speed = cfg.limit_flow(speed_at(cfg, path, lp.index), path.width, h);
        let accel = accel_for(cfg, path.role, first);
        let is_wall = matches!(
            path.role,
            Role::OuterWall | Role::InnerWall | Role::OverhangWall
        );
        let hangs = path.role == Role::Bridge || is_wall && path.overhang >= cfg.overhang_fan_from;
        let wanted = match tweak.fan {
            Some(percent) => Kind::FanExact((percent * 2.55).round() as u8),
            None => Kind::Fan(
                cfg.overhang_fan
                    .filter(|_| hangs && lp.index >= cfg.fan_off_layers)
                    .map(|percent| (percent * 2.55).round() as u8),
            ),
        };
        if wanted != boost {
            boost = wanted;
            moves.push(Move {
                kind: boost,
                x,
                y,
                z,
                e: 0.0,
                speed: 0.0,
                accel: 0.0,
            });
        }
        let climb = spiral && matches!(path.role, Role::OuterWall | Role::OverhangWall);
        let total: f64 = if climb {
            path.points
                .windows(2)
                .map(|w| ((geom::dist2(w[0], w[1]) as f64).sqrt()) / geom::SCALE)
                .sum()
        } else {
            0.0
        };
        let mut walked = 0.0;
        for (i, &p) in path.points.iter().enumerate().skip(1) {
            let (nx, ny) = (to_mm(p.x), to_mm(p.y));
            let len = (nx - x).hypot(ny - y);
            if len < 1e-4 {
                continue;
            }
            let (e_per_mm, speed) = match path.widths.get(i) {
                Some(&w) if w > 0.0 => (
                    crate::gapfill::e_per_mm(cfg, w, h),
                    cfg.limit_flow(speed_at(cfg, path, lp.index), w, h),
                ),
                _ => (e_per_mm, speed),
            };
            let mut scarf_mult = path.scarf_flow.get(i).copied().unwrap_or(1.0);
            if climb && total > 0.0 {
                // The spiral's first loop starts thin over the flat bottom and
                // its last loop thins out at the top.
                let t = ((walked + len / 2.0) / total).min(1.0);
                if lp.index == base.bottom_layers.max(1) {
                    scarf_mult *= base.spiral_start_flow + (1.0 - base.spiral_start_flow) * t;
                } else if start.last {
                    scarf_mult *= 1.0 - (1.0 - base.spiral_end_flow) * t;
                }
            }
            if !cfg.small_area_flow.is_empty()
                && matches!(
                    path.role,
                    Role::SolidInfill | Role::TopSurface | Role::BottomSurface
                )
            {
                scarf_mult *= small_area_factor(&cfg.small_area_flow, len);
            }
            // The flow changes at every step of a ramp: slow enough for the
            // pressure in the nozzle to follow.
            let speed = match cfg.scarf {
                Some(sc) if sc.speed > 0.0 && scarf_mult < 1.0 => speed.min(sc.speed),
                _ => speed,
            };
            scarf_mult *= tweak.flow;
            // However fast a hook asks, the hotend melts only so much.
            let speed = match tweak.speed {
                Some(asked) => {
                    let w = path.widths.get(i).copied().filter(|w| *w > 0.0);
                    let w = w.unwrap_or(path.width) * tweak.flow.max(0.01);
                    cfg.limit_flow(asked.min(travel_speed.max(speed)), w, h)
                }
                None if tweak.flow > 1.0 => speed / tweak.flow,
                None => speed,
            };
            let e = len * e_per_mm * scarf_mult;
            filament += e;
            if let Some(slot) = per_tool.get_mut(usize::from(tool)) {
                *slot += e;
            }
            if path.role == Role::PrimeTower
                && let Some(slot) = purge_per_tool.get_mut(usize::from(tool))
            {
                *slot += e;
            }
            walked += len;
            let mz = if let Some(&dz) = path.scarf_z.get(i) {
                clear = clear.max(z + dz);
                z + dz
            } else if climb && total > 0.0 {
                z + h * (walked / total).min(1.0)
            } else {
                z
            };
            moves.push(Move {
                kind: Kind::Extrude(path.role),
                x: nx,
                y: ny,
                z: mz,
                e,
                speed,
                accel,
            });
            (x, y) = (nx, ny);
            last_speed = speed;
        }
        // A wipe back along a raised line would run through it.
        last = Some(path).filter(|p| p.scarf_z.iter().all(|dz| *dz <= 0.0));
        // A closed wall: glide on over its start with the nozzle still
        // full, so the end of the loop melts into its beginning.
        let closed = path.points.len() > 3
            && matches!(path.role, Role::OuterWall | Role::InnerWall)
            && match (path.points.first(), path.points.last()) {
                (Some(&a), Some(&b)) => {
                    (geom::dist2(a, b) as f64).sqrt() / geom::SCALE <= path.width * 1.5
                }
                _ => false,
            };
        if cfg.wipe_on_loops
            && closed
            && !spiral
            && let Some((gx, gy)) = glide_point(path, path.width)
        {
            moves.push(Move {
                kind: Kind::Travel,
                x: gx,
                y: gy,
                z,
                e: 0.0,
                speed: last_speed.max(1.0),
                accel: travel_accel,
            });
            (x, y) = (gx, gy);
            // A wipe would retrace from here, off the line.
            last = None;
        }
    }
    // Leave the layer retracted (and wiped), ready for the next one.
    if !spiral && cfg.retract_on_layer_change && !retracted && cfg.retract_length > 0.0 {
        retract_with_wipe(cfg, &mut moves, (last, last_speed), (x, y, z), travel_accel);
    }

    let mut layer = LayerMoves {
        index: lp.index,
        print_z: z_top,
        height: h,
        moves,
        seconds: 0.0,
        fans: Vec::new(),
        tool: start.tool,
        nozzle_temp: tools
            .cfgs
            .get(usize::from(start.tool))
            .unwrap_or(base)
            .nozzle_temp,
        filament_mm: filament,
        per_tool,
        purge_per_tool,
    };
    layer.seconds = estimate(base, &layer.moves, start.x, start.y);
    cool((base, &tools.cfgs), &mut layer, start);
    if let Some((slope, seg)) = base.flow_slope {
        let area = std::f64::consts::PI * (base.filament_diameter / 2.0).powi(2);
        equalize_flow(&mut layer.moves, (start.x, start.y), (slope, seg), area);
        layer.seconds = estimate(base, &layer.moves, start.x, start.y);
    }
    layer.seconds += change_seconds;
    layer
}

/// Pressure in the nozzle cannot follow a sudden change of flow
/// (`max_volumetric_extrusion_rate_slope`): from one line to the next, also
/// across travels, the flow may change by at most `slope` mm³/s every second. Lines where the flow
/// changes are cut into pieces of at most `seg` mm so the speed ramps
/// smoothly; a line only ever gets slower.
fn equalize_flow(moves: &mut Vec<Move>, from: (f64, f64), (slope, seg): (f64, f64), area: f64) {
    // Cut where the flow jumps.
    let rate = |m: &Move, len: f64| m.e * area * m.speed / len;
    let mut out = Vec::with_capacity(moves.len());
    let (mut x, mut y) = from;
    let mut prev_rate: Option<f64> = None;
    for (i, m) in moves.iter().enumerate() {
        let len = (m.x - x).hypot(m.y - y);
        if matches!(m.kind, Kind::Extrude(_)) && m.e > 0.0 && len > 1e-6 {
            let q = rate(m, len);
            let next = moves[i + 1..]
                .iter()
                .find(|n| matches!(n.kind, Kind::Extrude(_)) && n.e > 0.0)
                .map(|n| rate(n, (n.x - m.x).hypot(n.y - m.y).max(1e-6)));
            let jumps = |o: Option<f64>| o.is_some_and(|o| (o - q).abs() > 0.05 * q.max(o));
            let pieces = if jumps(prev_rate) || jumps(next) {
                (len / seg).ceil().max(1.0) as usize
            } else {
                1
            };
            for k in 1..=pieces {
                let t = k as f64 / pieces as f64;
                out.push(Move {
                    x: x + (m.x - x) * t,
                    y: y + (m.y - y) * t,
                    z: m.z,
                    e: m.e / pieces as f64,
                    ..*m
                });
            }
            prev_rate = Some(q);
        } else {
            out.push(*m);
        }
        (x, y) = (m.x, m.y);
    }
    // Flow and volume of each printing piece. The pressure carries over
    // travels: the next line starts from the flow of the last one.
    let (mut x, mut y) = from;
    let mut parts: Vec<Option<(f64, f64)>> = Vec::with_capacity(out.len());
    for m in &out {
        let len = (m.x - x).hypot(m.y - y);
        parts.push(
            (matches!(m.kind, Kind::Extrude(_)) && m.e > 0.0 && len > 1e-6)
                .then(|| (rate(m, len), m.e * area)),
        );
        (x, y) = (m.x, m.y);
    }
    // The fastest flow reachable from the flow before, over a piece of
    // volume `v`: q = prev + slope * v / q.
    let reach = |prev: f64, v: f64| (prev + (prev * prev + 4.0 * slope * v).sqrt()) / 2.0;
    let mut caps: Vec<f64> = parts
        .iter()
        .map(|p| p.map_or(f64::INFINITY, |p| p.0))
        .collect();
    for order in [false, true] {
        let mut prev: Option<f64> = None;
        let idx: Vec<usize> = if order {
            (0..out.len()).rev().collect()
        } else {
            (0..out.len()).collect()
        };
        for k in idx {
            if let Some((_, v)) = parts[k] {
                if let Some(p) = prev {
                    caps[k] = caps[k].min(reach(p, v));
                }
                prev = Some(caps[k]);
            }
        }
    }
    for (m, (part, cap)) in out.iter_mut().zip(parts.iter().zip(&caps)) {
        if let Some((q, _)) = part
            && *cap < *q
        {
            m.speed *= cap / q;
        }
    }
    *moves = out;
}

/// A point `d` mm along the start of a closed loop, bent a little inward.
fn glide_point(path: &Path, d: f64) -> Option<(f64, f64)> {
    let (a, b) = (path.points.first()?, path.points.get(1)?);
    let (ax, ay, bx, by) = (to_mm(a.x), to_mm(a.y), to_mm(b.x), to_mm(b.y));
    let len = (bx - ax).hypot(by - ay);
    if len < 1e-6 {
        return None;
    }
    let (ux, uy) = ((bx - ax) / len, (by - ay) / len);
    let along = d.min(len);
    // Loops go counter-clockwise round the part and clockwise round holes,
    // so the plastic is always on the left.
    let side = 0.3 * d;
    Some((ax + ux * along - uy * side, ay + uy * along + ux * side))
}

/// A point `d` mm inside the part, beside the start of the wall.
fn inward_point(path: &Path, d: f64) -> Option<(f64, f64)> {
    let (a, b) = (path.points.first()?, path.points.get(1)?);
    let (ax, ay, bx, by) = (to_mm(a.x), to_mm(a.y), to_mm(b.x), to_mm(b.y));
    let len = (bx - ax).hypot(by - ay);
    if len < 1e-6 {
        return None;
    }
    let (ux, uy) = ((bx - ax) / len, (by - ay) / len);
    Some((ax - uy * d, ay + ux * d))
}

/// Where a wipe goes: back along the end of `path` for `wipe_distance`.
/// Each point comes with the length of the step that reaches it.
fn wipe_trail(cfg: &Config, path: Option<&Path>) -> Vec<(f64, f64, f64)> {
    let Some(path) = path.filter(|_| cfg.wipe && cfg.wipe_distance > 0.0) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut left = cfg.wipe_distance;
    let pts = &path.points;
    let Some(&end) = pts.last() else {
        return out;
    };
    let (mut x, mut y) = (to_mm(end.x), to_mm(end.y));
    for p in pts.iter().rev().skip(1) {
        let (nx, ny) = (to_mm(p.x), to_mm(p.y));
        let len = (nx - x).hypot(ny - y);
        if len < 1e-6 {
            continue;
        }
        if len >= left {
            let t = left / len;
            out.push((x + (nx - x) * t, y + (ny - y) * t, left));
            break;
        }
        out.push((nx, ny, len));
        left -= len;
        (x, y) = (nx, ny);
    }
    out
}

/// Retracts at `(x, y, z)`, wiping back over `last` when wipe is on, and
/// returns where the head ends up.
fn retract_with_wipe(
    cfg: &Config,
    moves: &mut Vec<Move>,
    (last, last_speed): (Option<&Path>, f64),
    (x, y, z): (f64, f64, f64),
    accel: f64,
) -> (f64, f64) {
    let wipe_speed = if cfg.role_wipe_speed && last_speed > 0.0 {
        last_speed
    } else {
        cfg.wipe_speed
    };
    let trail = wipe_trail(cfg, last);
    let total = cfg.retract_length;
    let before = if trail.is_empty() {
        total
    } else {
        total * cfg.retract_before_wipe
    };
    let retract = |moves: &mut Vec<Move>, x: f64, y: f64, e: f64| {
        moves.push(Move {
            kind: Kind::Retract,
            x,
            y,
            z,
            e: -e,
            speed: cfg.retract_speed,
            accel,
        });
    };
    if before > 1e-6 {
        retract(moves, x, y, before);
    }
    let mut done = before;
    let (mut hx, mut hy) = (x, y);
    for &(wx, wy, len) in &trail {
        let e = (total - before) * len / cfg.wipe_distance;
        done += e;
        moves.push(Move {
            kind: Kind::Wipe,
            x: wx,
            y: wy,
            z,
            e: -e,
            speed: wipe_speed,
            accel,
        });
        (hx, hy) = (wx, wy);
    }
    if total - done > 1e-6 {
        retract(moves, hx, hy, total - done);
    }
    (hx, hy)
}

/// Slows a quick layer so it has time to cool, and picks the fan speed:
/// each filament follows its own cooling settings.
///
/// Like the other slicers, a layer is judged by its time at the set speeds,
/// before acceleration, and the trip to the timelapse camera counts in it:
/// that is how the makers tuned their times. The camera is mostly off, so the
/// layer must also really take that long.
fn cool((base, cfgs): (&Config, &[Config]), layer: &mut LayerMoves, start: Start) {
    let (extrude_time, t) = nominal_seconds(&layer.moves, start.x, start.y);
    let quick = |cfg: &Config| cfg.slow_down && t > 0.0 && t < cfg.slow_down_layer_time;
    if cfgs.iter().any(quick) {
        let speeds: Vec<f64> = layer.moves.iter().map(|m| m.speed).collect();
        let lines = slowable(&layer.moves, start.x, start.y);
        let mut credit = start.picture;
        for _ in 0..4 {
            // The fastest lines give way first, so the walls and what is
            // inside end up at one even speed.
            let caps: Vec<f64> = cfgs
                .iter()
                .map(|cfg| {
                    let missing = cfg.slow_down_layer_time - credit - t;
                    if quick(cfg) && missing > 0.0 {
                        speed_cap(&lines, extrude_time + missing)
                    } else {
                        f64::MAX
                    }
                })
                .collect();
            let mut tool = usize::from(start.tool);
            for (m, &speed) in layer.moves.iter_mut().zip(&speeds) {
                match m.kind {
                    Kind::ToolChange { to, .. } => tool = usize::from(to),
                    Kind::Extrude(role) if can_slow(role) => {
                        if let (Some(cfg), Some(&cap)) = (cfgs.get(tool), caps.get(tool)) {
                            m.speed = speed.min(cap.max(cfg.slow_down_min_speed));
                        }
                    }
                    _ => {}
                }
            }
            layer.seconds = estimate(base, &layer.moves, start.x, start.y);
            let short = cfgs
                .iter()
                .filter(|c| quick(c))
                .map(|c| c.slow_down_layer_time - layer.seconds)
                .fold(0.0, f64::max);
            if credit <= 0.0 || short <= 0.02 {
                break;
            }
            credit = (credit - short).max(0.0);
        }
    }

    let fan = |cfg: &Config| {
        let percent = if layer.index < cfg.fan_off_layers {
            0.0
        } else if t < cfg.slow_down_layer_time {
            cfg.fan_max
        } else if t < cfg.fan_cooling_layer_time {
            let span = (cfg.fan_cooling_layer_time - cfg.slow_down_layer_time).max(1e-6);
            let k = (cfg.fan_cooling_layer_time - t) / span;
            cfg.fan_min + (cfg.fan_max - cfg.fan_min) * k
        } else {
            cfg.fan_min
        };
        (percent.clamp(0.0, 100.0) * 2.55).round() as u8
    };
    layer.fans = cfgs.iter().map(fan).collect();
}

/// Speed and length of every line that may be slowed, fastest first.
fn slowable(moves: &[Move], mut x: f64, mut y: f64) -> Vec<(f64, f64)> {
    let mut lines = Vec::with_capacity(moves.len());
    for m in moves {
        if let Kind::Travel | Kind::Extrude(_) | Kind::Wipe = m.kind {
            if matches!(m.kind, Kind::Extrude(role) if can_slow(role)) {
                lines.push((m.speed.max(1e-9), (m.x - x).hypot(m.y - y)));
            }
            (x, y) = (m.x, m.y);
        }
    }
    lines.sort_unstable_by(|a, b| b.0.total_cmp(&a.0));
    lines
}

/// The speed that, when no line is faster, makes `lines` (fastest first) take
/// `seconds`.
fn speed_cap(lines: &[(f64, f64)], seconds: f64) -> f64 {
    let mut slower: f64 = lines.iter().map(|&(v, len)| len / v).sum();
    let mut capped = 0.0;
    for (i, &(v, len)) in lines.iter().enumerate() {
        capped += len;
        slower -= len / v;
        let cap = capped / (seconds - slower).max(1e-9);
        if lines.get(i + 1).is_none_or(|next| cap >= next.0) {
            return cap.min(v);
        }
    }
    f64::MAX
}

/// Lines over air keep their speed when a quick layer is slowed: a bridge
/// sags when it is drawn too slowly.
fn can_slow(role: Role) -> bool {
    !matches!(
        role,
        Role::Bridge | Role::InternalBridge | Role::OverhangWall
    )
}

/// Time spent on the lines that may be slowed, and the whole layer's time, at
/// the set speeds.
fn nominal_seconds(moves: &[Move], x0: f64, y0: f64) -> (f64, f64) {
    let (mut x, mut y) = (x0, y0);
    let mut z: Option<f64> = None;
    let (mut extrude, mut total) = (0.0, 0.0);
    for m in moves {
        match m.kind {
            Kind::Travel | Kind::Extrude(_) | Kind::Wipe => {
                let t = (m.x - x).hypot(m.y - y) / m.speed.max(1e-9);
                if matches!(m.kind, Kind::Extrude(role) if can_slow(role)) {
                    extrude += t;
                }
                total += t;
                (x, y) = (m.x, m.y);
            }
            Kind::Retract | Kind::Unretract => total += m.e.abs() / m.speed.max(1e-3),
            Kind::Z => {
                if let Some(z) = z {
                    total += (m.z - z).abs() / m.speed.max(1e-3);
                }
                z = Some(m.z);
            }
            Kind::Object(_) | Kind::Fan(_) | Kind::FanExact(_) | Kind::ToolChange { .. } => {}
        }
    }
    (extrude, total)
}

/// Time of a list of moves, with acceleration and cornering like the
/// printer's firmware.
pub fn estimate(cfg: &Config, moves: &[Move], x0: f64, y0: f64) -> f64 {
    if let Some(axes) = &cfg.axes {
        return estimate_by_axis(cfg, axes, moves, (x0, y0));
    }
    let mut total = 0.0;
    let (mut x, mut y) = (x0, y0);
    let mut z: Option<f64> = None;
    let mut run: Vec<(f64, f64, f64, f64, f64)> = Vec::new(); // len, dx, dy, v, a
    let flush = |run: &mut Vec<(f64, f64, f64, f64, f64)>, total: &mut f64| {
        *total += plan_run(cfg, run);
        run.clear();
    };
    for m in moves {
        match m.kind {
            Kind::Travel | Kind::Extrude(_) | Kind::Wipe => {
                let (dx, dy) = (m.x - x, m.y - y);
                let len = dx.hypot(dy);
                if len > 1e-9 {
                    run.push((len, dx / len, dy / len, m.speed.max(1e-3), m.accel.max(1.0)));
                }
                (x, y) = (m.x, m.y);
            }
            Kind::Retract | Kind::Unretract => {
                flush(&mut run, &mut total);
                total += m.e.abs() / m.speed.max(1e-3);
            }
            Kind::Object(_) | Kind::Fan(_) | Kind::FanExact(_) => {}
            Kind::ToolChange { .. } => flush(&mut run, &mut total),
            Kind::Z => {
                flush(&mut run, &mut total);
                let dz = z.map_or(cfg.layer_height, |z| (m.z - z).abs());
                total += dz / m.speed.max(1e-3);
                z = Some(m.z);
            }
        }
    }
    flush(&mut run, &mut total);
    total
}

fn estimate_by_axis(
    cfg: &Config,
    axes: &crate::planner::Limits,
    moves: &[Move],
    (mut x, mut y): (f64, f64),
) -> f64 {
    let mut total = 0.0;
    let mut z: Option<f64> = None;
    let mut run = Vec::with_capacity(moves.len());
    for m in moves {
        let delta = match m.kind {
            Kind::Travel | Kind::Extrude(_) | Kind::Wipe => {
                [m.x - x, m.y - y, z.map_or(0.0, |z| m.z - z), m.e]
            }
            Kind::Retract | Kind::Unretract => [0.0, 0.0, 0.0, m.e],
            Kind::Z => [0.0, 0.0, z.map_or(cfg.layer_height, |z| m.z - z), 0.0],
            Kind::Object(_) | Kind::Fan(_) | Kind::FanExact(_) => continue,
            Kind::ToolChange { .. } => {
                total += axes.seconds(&run);
                run.clear();
                continue;
            }
        };
        let accel = match m.kind {
            Kind::Extrude(_) => m.accel,
            _ => m.accel.min(axes.travel_accel),
        };
        run.extend(axes.block(delta, m.speed, accel, jerk_for(cfg, m.kind, false)));
        if !matches!(m.kind, Kind::Retract | Kind::Unretract) {
            (x, y, z) = (m.x, m.y, Some(m.z));
        }
    }
    total + axes.seconds(&run)
}

/// Trapezoid planning over moves that flow into each other.
fn plan_run(cfg: &Config, run: &[(f64, f64, f64, f64, f64)]) -> f64 {
    let n = run.len();
    if n == 0 {
        return 0.0;
    }
    let scv2 = cfg.square_corner_velocity.powi(2);
    // Klipper's own when the profile leaves it alone: half.
    let accel_to_decel = cfg.accel_to_decel.unwrap_or(0.5);
    // Highest speed allowed at the start of each move.
    let mut entry = vec![0.0f64; n + 1];
    for i in 1..n {
        let (_, ax, ay, va, _) = run[i - 1];
        let (_, bx, by, vb, _) = run[i];
        let cos = -(ax * bx + ay * by);
        let v2 = if cos <= -0.999_999 {
            f64::MAX
        } else {
            let sin_half = (0.5 * (1.0 - cos.clamp(-1.0, 1.0))).sqrt();
            let r = sin_half / (1.0 - sin_half).max(1e-9);
            r * scv2 * (std::f64::consts::SQRT_2 - 1.0)
        };
        entry[i] = v2.min(va * va).min(vb * vb);
    }
    // Backward: must be able to brake to the next entry.
    for i in (0..n).rev() {
        let (len, _, _, _, a) = run[i];
        entry[i] = entry[i].min(entry[i + 1] + 2.0 * a * len);
    }
    // Forward: must be reachable from the previous entry.
    let mut t = 0.0;
    for i in 0..n {
        let (len, _, _, v, a) = run[i];
        let vi2 = entry[i];
        let vf2 = entry[i + 1].min(vi2 + 2.0 * a * len);
        entry[i + 1] = vf2;
        // Short moves only reach part of their speed (accel-to-decel).
        let cruise = v.min(((vi2 + vf2) / 2.0 + accel_to_decel * a * len).sqrt());
        t += trapezoid(
            len,
            vi2.sqrt(),
            vf2.sqrt(),
            cruise.max(vi2.sqrt()).max(vf2.sqrt()),
            a,
        );
    }
    t
}

fn trapezoid(len: f64, vi: f64, vf: f64, vmax: f64, a: f64) -> f64 {
    let vi = vi.min(vmax);
    let vf = vf.min(vmax);
    let da = (vmax * vmax - vi * vi) / (2.0 * a);
    let dd = (vmax * vmax - vf * vf) / (2.0 * a);
    if da + dd <= len {
        (vmax - vi) / a + (vmax - vf) / a + (len - da - dd) / vmax
    } else {
        let vp = ((2.0 * a * len + vi * vi + vf * vf) / 2.0).sqrt();
        (vp - vi).max(0.0) / a + (vp - vf).max(0.0) / a
    }
}

/// Last point of a layer's paths, where the next layer starts.
/// Smooth timelapse: the head moves off the part for the picture, to the
/// prime tower (where the purge hides any ooze) or the back right corner.
/// Without a retraction at layer changes it retracts here, and primes
/// again on the way back.
fn park_for_picture(cfg: &Config, (ox, oy): (f64, f64), out: &mut String) {
    let (x, y) = cfg
        .prime_tower
        .as_ref()
        .map_or((cfg.bed_max.0 - 5.0, cfg.bed_max.1 - 5.0), |t| {
            (t.x + t.width / 2.0, t.y + t.width / 2.0)
        });
    let retract = !cfg.retract_on_layer_change && cfg.retract_length > 0.0;
    if retract {
        let _ = writeln!(
            out,
            "G1 E-{} F{}",
            trim(cfg.retract_length, 5),
            feed_rate(cfg.retract_speed)
        );
    }
    let _ = writeln!(
        out,
        "G1 X{:.3} Y{:.3} F{} ; park for the timelapse picture",
        x + ox,
        y + oy,
        feed_rate(cfg.travel_speed)
    );
    if retract {
        // Primed again before the move back, where the tower takes the ooze.
        let _ = writeln!(
            out,
            "G1 E{} F{}",
            trim(cfg.retract_length, 5),
            feed_rate(cfg.deretract_speed)
        );
    }
}

/// Whether layer `index` climbs as part of the vase spiral.
pub fn spirals(cfg: &Config, index: usize) -> bool {
    cfg.spiral && index >= cfg.bottom_layers.max(1)
}

pub fn end_point(cfg: &Config, lp: &LayerPaths, fallback: (f64, f64)) -> (f64, f64) {
    let last = lp.paths.iter().rev().find(|p| !p.points.is_empty());
    let Some(path) = last else {
        return fallback;
    };
    // The layer ends with a wipe when it retracts for the layer change.
    if !spirals(cfg, lp.index)
        && cfg.retract_on_layer_change
        && cfg.retract_length > 0.0
        && let Some(&(x, y, _)) = wipe_trail(cfg, Some(path)).last()
    {
        return (x, y);
    }
    let p = path.points[path.points.len() - 1];
    (to_mm(p.x), to_mm(p.y))
}

/// The G-code of one filament change: (from, to), its place among the layer's
/// changes (from 0), the move where it happens.
pub type ChangeText<'a> = dyn Fn((u8, u8, u8), usize, &Move) -> String + 'a;

/// The printer's own G-code for one layer, already filled in.
#[derive(Debug, Default)]
pub struct Scripts {
    pub before: String,
    pub after: String,
    /// Takes the timelapse picture and may move the head to do it.
    pub picture: String,
    /// Where the head was, to come back from the picture.
    pub from: (f64, f64),
}

/// Writes the moves of one layer. Returns where the print's progress goes in
/// `out`: it is only known once every layer is written.
pub fn write_layer(
    cfg: &Config,
    layer: &LayerMoves,
    scripts: &Scripts,
    labels: &Labels,
    change: &ChangeText,
    out: &mut String,
) -> Option<usize> {
    let (ox, oy) = cfg.origin;
    let mut changes = 0;
    let mut progress = None;
    let mut label: Option<usize> = None;
    let _ = write!(
        out,
        ";LAYER_CHANGE\n;Z:{}\n;HEIGHT:{}\n",
        trim(layer.print_z, 3),
        trim(layer.height, 3)
    );
    if cfg.bambu {
        // The same for the printer's screen and Bambu Studio.
        let _ = write!(
            out,
            "; CHANGE_LAYER\n; Z_HEIGHT: {}\n; LAYER_HEIGHT: {}\n",
            trim(layer.print_z, 3),
            trim(layer.height, 3)
        );
    }
    push_block(out, &scripts.before);
    let mut role: Option<Role> = None;
    let mut feed = -1.0f64;
    let mut accel = -1.0f64;
    let mut z_written = false;
    let mut wiping = false;
    let mut z_now = f64::NAN;
    let fan_of = |tool: u8| layer.fans.get(usize::from(tool)).copied().unwrap_or(0);
    let mut fan = fan_of(layer.tool);
    let mut blowing = fan;
    // The header set the default cornering speed on Klipper.
    let mut jerk = if cfg.klipper {
        cfg.square_corner_velocity
    } else {
        -1.0
    };
    let note = |out: &mut String, text: &str| {
        if cfg.gcode_comments {
            let _ = write!(out, " ; {text}");
        }
    };
    let open = |out: &mut String, o: usize| {
        let name = &labels.names[o];
        if cfg.exclude_object {
            let _ = writeln!(out, "EXCLUDE_OBJECT_START NAME={name}");
        }
        if labels.bambu {
            let _ = writeln!(
                out,
                "; start printing object, unique label id: {}\nM624 {}",
                Labels::id(o),
                Labels::m624(o)
            );
        } else if cfg.label_objects {
            let _ = writeln!(out, "; printing object {name}");
        }
    };
    let close = |out: &mut String, o: usize| {
        let name = &labels.names[o];
        if cfg.exclude_object {
            let _ = writeln!(out, "EXCLUDE_OBJECT_END NAME={name}");
        }
        if labels.bambu {
            let _ = writeln!(
                out,
                "; stop printing object, unique label id: {}\nM625",
                Labels::id(o)
            );
        } else if cfg.label_objects {
            let _ = writeln!(out, "; stop printing object {name}");
        }
    };
    let arcs = if cfg.arc_fitting {
        crate::arcs::fit(&layer.moves, cfg.resolution)
    } else {
        Vec::new()
    };
    let mut skip_to = 0;
    for (index, m) in layer.moves.iter().enumerate() {
        if index < skip_to {
            continue;
        }
        if let Some(j) = jerk_for(cfg, m.kind, layer.index == 0)
            && (j - jerk).abs() > 0.01
        {
            jerk = j;
            let _ = writeln!(out, "{}", jerk_line(cfg, j));
        }
        if (m.accel - accel).abs() > 0.5
            && !matches!(
                m.kind,
                Kind::Z
                    | Kind::Object(_)
                    | Kind::Fan(_)
                    | Kind::FanExact(_)
                    | Kind::ToolChange { .. }
            )
        {
            accel = m.accel;
            if let Some(share) = cfg.accel_to_decel.filter(|_| cfg.klipper) {
                let _ = writeln!(
                    out,
                    "SET_VELOCITY_LIMIT ACCEL_TO_DECEL={}",
                    (accel * share).round()
                );
            }
            let _ = writeln!(out, "M204 S{}", accel.round());
        }
        if wiping && m.kind != Kind::Wipe {
            wiping = false;
            out.push_str(";WIPE_END\n");
        }
        let f = feed_rate(m.speed);
        let feed_part = |out: &mut String, feed: &mut f64| {
            if (f - *feed).abs() > 0.5 {
                *feed = f;
                let _ = write!(out, " F{f}");
            }
        };
        match m.kind {
            Kind::Z => {
                z_now = m.z;
                let _ = write!(out, "G1 Z{}", trim(m.z, 3));
                feed_part(out, &mut feed);
                note(
                    out,
                    if z_written {
                        "lift Z"
                    } else {
                        "move to next layer"
                    },
                );
                out.push('\n');
                if !z_written {
                    z_written = true;
                    push_block(out, &scripts.after);
                    if !scripts.picture.trim().is_empty() {
                        if cfg.timelapse_smooth {
                            park_for_picture(cfg, (ox, oy), out);
                        }
                        push_block(out, &scripts.picture);
                        // Back over the part first, then down to it.
                        let travel = feed_rate(cfg.travel_speed);
                        let _ = writeln!(
                            out,
                            "G90\nM83\nG1 X{:.3} Y{:.3} F{travel}\nG1 Z{} F{}",
                            scripts.from.0 + ox,
                            scripts.from.1 + oy,
                            trim(m.z, 3),
                            feed_rate(cfg.z_speed)
                        );
                        feed = -1.0;
                        accel = -1.0;
                    }
                    progress = Some(out.len());
                    let _ = writeln!(out, "M106 S{fan}");
                    if let Some(aux) = &cfg.aux_fan
                        && (layer.index == 0 || aux.at(layer.index) != aux.at(layer.index - 1))
                    {
                        let _ = writeln!(out, "M106 P2 S{}", aux.at(layer.index));
                    }
                    if layer.index == 1 {
                        let _ = writeln!(out, "M104 S{}", layer.nozzle_temp.round());
                        let _ = writeln!(out, "M140 S{}", cfg.bed_temp.round());
                    }
                }
            }
            Kind::Object(o) => {
                // Lines of no object (skirt, supports) close the open label.
                if let Some(prev) = label.take() {
                    close(out, prev);
                }
                if labels.bambu {
                    // The lines between the marks may be left out, with what
                    // they set: nothing carries over to the next object.
                    feed = -1.0;
                    accel = -1.0;
                    jerk = -1.0;
                    z_now = -1.0;
                    let _ = writeln!(out, "M106 S{blowing}");
                }
                if o < labels.names.len() {
                    open(out, o);
                    label = Some(o);
                }
            }
            Kind::FanExact(s) => {
                blowing = s;
                let _ = writeln!(out, "M106 S{s}");
            }
            Kind::Fan(boost) => {
                let s = boost.unwrap_or(0).max(fan);
                blowing = s;
                let _ = writeln!(out, "M106 S{s}");
            }
            Kind::ToolChange { from, was, to } => {
                // Never inside an object: skipping it would skip the change.
                if let Some(prev) = label.take() {
                    close(out, prev);
                }
                push_block(out, &change((from, was, to), changes, m));
                changes += 1;
                // The change code may move and set its own speeds and fan.
                feed = -1.0;
                accel = -1.0;
                jerk = -1.0;
                role = None;
                // Unknown height: the next travel writes its Z.
                z_now = -1.0;
                fan = fan_of(to);
                blowing = fan;
                let _ = writeln!(out, "M106 S{fan}");
            }
            Kind::Retract | Kind::Unretract => {
                let _ = write!(out, "G1 E{:.5}", m.e);
                feed_part(out, &mut feed);
                note(
                    out,
                    if m.kind == Kind::Retract {
                        "retract"
                    } else {
                        "unretract"
                    },
                );
                out.push('\n');
            }
            Kind::Wipe => {
                if !wiping {
                    wiping = true;
                    out.push_str(";WIPE_START\n");
                }
                let _ = write!(out, "G1 X{:.3} Y{:.3} E{:.5}", m.x + ox, m.y + oy, m.e);
                feed_part(out, &mut feed);
                note(out, "wipe and retract");
                out.push('\n');
            }
            Kind::Travel => {
                let _ = write!(out, "G1 X{:.3} Y{:.3}", m.x + ox, m.y + oy);
                if (m.z - z_now).abs() > 1e-6 {
                    z_now = m.z;
                    let _ = write!(out, " Z{}", trim(m.z, 3));
                }
                feed_part(out, &mut feed);
                note(out, "travel");
                out.push('\n');
            }
            Kind::Extrude(r) => {
                if role != Some(r) {
                    role = Some(r);
                    let width = trim(width_of(cfg, r, layer.index), 3);
                    let _ = writeln!(out, ";TYPE:{}", r.type_name());
                    let _ = writeln!(out, ";WIDTH:{width}");
                    if cfg.bambu {
                        let _ = writeln!(out, "; FEATURE: {}", r.type_name());
                        let _ = writeln!(out, "; LINE_WIDTH: {width}");
                    }
                }
                if let Some(arc) = arcs.get(index).copied().flatten() {
                    // The run shares speed, height and flow: one line for all.
                    let end = &layer.moves[arc.last];
                    let e: f64 = layer.moves[index..=arc.last].iter().map(|m| m.e).sum();
                    let _ = write!(
                        out,
                        "{} X{:.3} Y{:.3} I{:.3} J{:.3} E{:.5}",
                        if arc.ccw { "G3" } else { "G2" },
                        end.x + ox,
                        end.y + oy,
                        arc.i,
                        arc.j,
                        e
                    );
                    feed_part(out, &mut feed);
                    out.push('\n');
                    skip_to = arc.last + 1;
                    continue;
                }
                let _ = write!(out, "G1 X{:.3} Y{:.3}", m.x + ox, m.y + oy);
                if (m.z - z_now).abs() > 1e-6 {
                    // Vase mode climbs while it prints.
                    z_now = m.z;
                    let _ = write!(out, " Z{}", trim(m.z, 3));
                }
                let _ = write!(out, " E{:.5}", m.e);
                feed_part(out, &mut feed);
                out.push('\n');
            }
        }
    }
    if wiping {
        out.push_str(";WIPE_END\n");
    }
    if let Some(prev) = label {
        close(out, prev);
    }
    progress
}

fn width_of(cfg: &Config, role: Role, index: usize) -> f64 {
    let w = crate::regions::Widths::for_layer(cfg, index);
    match role {
        Role::OuterWall => w.outer,
        // Orca prints a wall over air with the inner wall width.
        Role::InnerWall | Role::OverhangWall => w.inner,
        Role::SparseInfill => w.sparse,
        Role::SolidInfill | Role::BottomSurface | Role::Bridge | Role::InternalBridge => w.solid,
        Role::GapFill | Role::PrimeTower => w.inner,
        Role::TopSurface => w.top,
        Role::Ironing => cfg.ironing.as_ref().map_or(w.top, |i| i.spacing),
        Role::Skirt | Role::Brim => w.outer,
        Role::Support | Role::SupportInterface => {
            if index == 0 {
                w.outer
            } else {
                cfg.support.as_ref().map_or(w.inner, |s| s.width)
            }
        }
    }
}

fn push_block(out: &mut String, text: &str) {
    let t = text.trim_end();
    if !t.is_empty() {
        out.push_str(t);
        out.push('\n');
    }
}

/// `0.200` → "0.2".
/// A speed in mm/s as an F value; never F0, which firmwares refuse.
pub fn feed_rate(mm_s: f64) -> f64 {
    (mm_s * 60.0).round().max(1.0)
}

pub fn trim(v: f64, decimals: usize) -> String {
    let s = format!("{v:.decimals$}");
    if s.contains('.') {
        s.trim_end_matches('0').trim_end_matches('.').to_owned()
    } else {
        s
    }
}

/// Seconds → "1h 2m 3s", the form Orca writes.
pub fn duration(seconds: f64) -> String {
    let s = seconds.max(0.0).round() as u64;
    let (d, h, m, sec) = (s / 86_400, s / 3_600 % 24, s / 60 % 60, s % 60);
    let mut out = String::new();
    if d > 0 {
        let _ = write!(out, "{d}d ");
    }
    if d > 0 || h > 0 {
        let _ = write!(out, "{h}h ");
    }
    if d > 0 || h > 0 || m > 0 {
        let _ = write!(out, "{m}m ");
    }
    let _ = write!(out, "{sec}s");
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::config;

    #[test]
    fn straight_moves_take_length_over_speed() {
        let cfg = config();
        let m = |x: f64| Move {
            kind: Kind::Travel,
            x,
            y: 0.0,
            z: 0.2,
            e: 0.0,
            speed: 100.0,
            accel: 1e9,
        };
        // 100 mm at 100 mm/s with near-instant acceleration: 1 s.
        let t = estimate(&cfg, &[m(50.0), m(100.0)], 0.0, 0.0);
        assert!((t - 1.0).abs() < 0.01, "{t}");
        // With 1000 mm/s² it takes longer: 0.1 s to reach speed each way.
        let slow = Move {
            accel: 1000.0,
            ..m(100.0)
        };
        let t = estimate(&cfg, &[slow], 0.0, 0.0);
        assert!((t - 1.1).abs() < 0.01, "{t}");
    }

    #[test]
    fn the_fastest_lines_give_way_first() {
        // 1 s at each speed; one more second is missing.
        let lines = [(300.0, 300.0), (200.0, 200.0), (50.0, 50.0)];
        let cap = speed_cap(&lines, 4.0);
        assert!((cap - 500.0 / 3.0).abs() < 1e-9, "{cap}");
        // Only the fastest has to change.
        let cap = speed_cap(&lines, 3.2);
        assert!((cap - 250.0).abs() < 1e-9, "{cap}");
        // Everything as slow as it takes.
        let cap = speed_cap(&lines, 55.0);
        assert!((cap - 10.0).abs() < 1e-9, "{cap}");
    }

    #[test]
    fn walls_slow_down_little_by_little_as_they_hang() {
        let cfg = Config {
            overhang_speeds: [0.0, 50.0, 30.0, 10.0],
            ..config()
        };
        let at = |hang| hanging_speed(&cfg, hang, 200.0);
        assert_eq!([0, 10, 25].map(at), [200.0; 3]);
        assert_eq!([50, 75, 95].map(at), [50.0, 30.0, 10.0]);
        assert!((at(65) - 38.0).abs() < 1e-9, "{}", at(65));
        // A slow wall never speeds up for hanging.
        assert_eq!(hanging_speed(&cfg, 50, 20.0), 20.0);
    }

    #[test]
    fn bridges_keep_their_speed_on_quick_layers() {
        for role in [Role::Bridge, Role::InternalBridge, Role::OverhangWall] {
            assert!(!can_slow(role));
        }
        assert!(can_slow(Role::OuterWall) && can_slow(Role::SparseInfill));
    }

    #[test]
    fn formats_like_orca() {
        assert_eq!(trim(0.2, 3), "0.2");
        assert_eq!(trim(10.0, 3), "10");
        assert_eq!(duration(3723.0), "1h 2m 3s");
        assert_eq!(duration(65.0), "1m 5s");
        assert_eq!(
            brixell_core::gcode::parse_duration(&duration(90061.0)),
            Some(90061)
        );
    }
}
