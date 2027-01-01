//! Where a new colour gets its flow back after a filament change, instead of
//! a prime tower (`brixell_prime_in`).
//!
//! The Kobra purges the old colour by itself, off the plate. What is left for
//! the print is to fill the nozzle again and wipe it, and any plastic nobody
//! looks at does that:
//!
//! - `inside`: the new colour starts with the part's own hidden lines (infill,
//!   then inner walls). A tower stays only as high as layers without enough
//!   of them.
//! - `brix`: a hollow Brix grows beside the parts, up to the last change, and
//!   each new colour prints its share of him first. He weighs less than the
//!   tower and is worth keeping.

use crate::config::{Config, PrimeIn};
use crate::geom::{Point, to_mm};
use crate::skirt::NO_OBJECT;
use crate::toolpath::{LayerPaths, Path, Role};
use brixell_core::engine::{ObjectExtras, PlacedObject, SliceJob, Volume, VolumeKind};
use brixell_mesh::{Primitive, Transform};
use serde_json::{Map, Value};

/// His shortest height: smaller, his arms and face are thinner than a line.
const SHORTEST: f64 = 12.0;
/// Taller than this he weighs more than the tower he replaces, mm.
const TALLEST: f64 = 80.0;
/// Free bed around him, mm.
const ROOM: f64 = 5.0;
/// Share of the prime volume that hidden lines have to give. The tower also
/// wipes the nozzle, which the Kobra does before it comes back.
const ENOUGH: f64 = 0.5;

/// His head ends at this share of his height; the antenna above it is too
/// thin to prime anything.
const HEAD: f64 = 0.8;

/// Brix for this plate, or why there is none.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum NoFigure {
    NotAsked,
    NoRoom,
    TooTall,
}

impl NoFigure {
    /// What the G-code header says to the app.
    pub fn note(self) -> Option<&'static str> {
        match self {
            Self::NotAsked => None,
            Self::NoRoom => Some("no room"),
            Self::TooTall => Some("too tall"),
        }
    }
}

/// Raises the height up to which a filament is used.
fn reach(tops: &mut Vec<(u8, f64)>, slot: u8, z: f64) {
    match tops.iter_mut().find(|t| t.0 == slot) {
        Some(t) => t.1 = t.1.max(z),
        None => tops.push((slot, z)),
    }
}

/// Up to where the plate may still change filament, mm: above the second
/// highest colour only one is left.
fn last_change(job: &SliceJob, cfg: &Config) -> f64 {
    let mut tops: Vec<(u8, f64)> = Vec::new();
    for o in &job.objects {
        let Some(b) = o.mesh.bounds() else { continue };
        let top = f64::from(b.max.z);
        reach(&mut tops, o.filament, top);
        for &(tri, slot) in &o.extras.paint.colors {
            if let Some(t) = o.mesh.triangles.get(tri as usize) {
                let z = t.map(|i| o.mesh.vertices[i as usize].z);
                reach(&mut tops, slot, f64::from(z[0].max(z[1]).max(z[2])));
            }
        }
        for p in o.extras.paint.pieces.iter().filter(|p| p.kind > 10) {
            if let Some(t) = o.mesh.triangles.get(p.tri as usize) {
                let z = t.map(|i| o.mesh.vertices[i as usize].z);
                reach(&mut tops, p.kind - 10, f64::from(z[0].max(z[1]).max(z[2])));
            }
        }
        for v in &o.extras.volumes {
            let slot = crate::objects::filament_of(v);
            if let (true, Some(b)) = (slot > 0, v.mesh.bounds()) {
                reach(&mut tops, slot, f64::from(b.max.z));
            }
        }
        let volumes = o.extras.volumes.iter().map(|v| &v.settings);
        for own in std::iter::once(&o.extras.settings)
            .chain(o.extras.ranges.iter().map(|r| &r.settings))
            .chain(volumes)
        {
            for tool in crate::config::ROLE_FILAMENT_KEYS
                .iter()
                .filter_map(|k| own.get(*k))
                .filter_map(|v| v.as_str().map_or_else(|| v.as_f64(), |s| s.parse().ok()))
            {
                reach(&mut tops, tool as u8, top);
            }
        }
    }
    let highest = tops.iter().map(|t| t.1).fold(0.0, f64::max);
    if cfg.support.is_some() {
        for t in [cfg.support_tool, cfg.support_interface_tool]
            .into_iter()
            .flatten()
        {
            reach(&mut tops, t + 1, highest);
        }
    }
    tops.sort_by(|a, b| b.1.total_cmp(&a.1));
    let shared = tops.get(1).map_or(0.0, |t| t.1);
    job.plate
        .color_changes
        .iter()
        .map(|c| c.0.min(highest))
        .fold(shared, f64::max)
}

/// Whether too many changes (one in fifty) found too little to prime with.
pub fn too_thin(plan: &crate::colors::Plan) -> bool {
    plan.poor * 50 > plan.changes
}

/// The Brix that takes the place of the prime tower on this plate. `taller`:
/// his whole head reaches the last change, not just the antenna.
pub fn figure(job: &SliceJob, taller: bool) -> Result<PlacedObject, NoFigure> {
    let mut cfg = Config::from_job(job);
    if cfg.extruders > 1 {
        for f in &job.filaments {
            cfg.share_reach(&Config::from_job(&crate::objects::settings_only(job, f)));
        }
    }
    // In turns there is no tower to replace, and no layer whole.
    let in_turns = job.objects.len() > 1 && (cfg.by_object || cfg.color_blocks);
    if cfg.prime_in != PrimeIn::Brix
        || cfg.prime_tower.is_none()
        || job.plate.manual_changes
        || cfg.spiral
        || in_turns
    {
        return Err(NoFigure::NotAsked);
    }
    let last = last_change(job, &cfg);
    if last <= 0.0 {
        return Err(NoFigure::NotAsked);
    }
    let height = (last + cfg.layer_height) / if taller { HEAD } else { 1.0 };
    let height = height.max(SHORTEST);
    if height > TALLEST {
        return Err(NoFigure::TooTall);
    }
    let one = Primitive::Brix.mesh(1.0);
    let size = one.bounds().ok_or(NoFigure::NotAsked)?.size();
    let mesh = Primitive::Brix.mesh((height / f64::from(size.z)) as f32);
    let b = mesh.bounds().ok_or(NoFigure::NotAsked)?;
    let (w, d) = (f64::from(b.size().x), f64::from(b.size().y));
    let (x, y) = free_spot(job, &cfg, w, d).ok_or(NoFigure::NoRoom)?;
    let mut t = Transform::IDENTITY;
    t.m[0][3] = x as f32 - b.center().x;
    t.m[1][3] = y as f32 - b.center().y;
    let mesh = mesh.transformed(&t);

    // One wall, almost empty: he only has to stand and close at the top.
    let settings: Map<String, Value> = [
        ("wall_loops", "1"),
        ("top_shell_layers", "2"),
        ("top_shell_thickness", "0"),
        ("bottom_shell_layers", "1"),
        ("bottom_shell_thickness", "0"),
        ("ensure_vertical_shell_thickness", "none"),
        ("sparse_infill_pattern", "lightning"),
        ("sparse_infill_density", "10%"),
        ("ironing_type", "no ironing"),
        ("fuzzy_skin", "none"),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_owned(), Value::String(v.to_owned())))
    .collect();
    // He prints without support, whatever the plate asks for.
    let blocker = Volume {
        kind: VolumeKind::SupportBlocker,
        mesh: {
            let mut t = Transform::IDENTITY;
            (t.m[0][0], t.m[1][1], t.m[2][2]) =
                (w as f32 + 4.0, d as f32 + 4.0, height as f32 + 4.0);
            (t.m[0][3], t.m[1][3]) = (x as f32, y as f32);
            Primitive::Cube.mesh(1.0).transformed(&t)
        },
        settings: Map::new(),
        filament: 0,
    };
    Ok(PlacedObject {
        name: "Brix".into(),
        mesh,
        filament: job.objects.first().map_or(1, |o| o.filament),
        extras: ObjectExtras {
            settings,
            volumes: vec![blocker],
            ..Default::default()
        },
    })
}

/// Centre of a free `w` × `d` spot, the one closest to the parts.
fn free_spot(job: &SliceJob, cfg: &Config, w: f64, d: f64) -> Option<(f64, f64)> {
    let taken: Vec<[f64; 4]> = job
        .objects
        .iter()
        .flat_map(|o| {
            let parts = o.extras.volumes.iter();
            std::iter::once(&o.mesh).chain(
                parts
                    .filter(|v| v.kind == VolumeKind::Part)
                    .map(|v| &v.mesh),
            )
        })
        .filter_map(|m| m.bounds())
        .map(|b| [b.min.x, b.min.y, b.max.x, b.max.y].map(f64::from))
        .collect();
    let all = taken
        .iter()
        .fold([f64::MAX, f64::MAX, f64::MIN, f64::MIN], |a, b| {
            [
                a[0].min(b[0]),
                a[1].min(b[1]),
                a[2].max(b[2]),
                a[3].max(b[3]),
            ]
        });
    let (mx, my) = ((all[0] + all[2]) / 2.0, (all[1] + all[3]) / 2.0);
    let (hw, hd) = (w / 2.0 + ROOM, d / 2.0 + ROOM);
    let steps = |lo: f64, hi: f64| {
        let n = if hi < lo {
            0
        } else {
            ((hi - lo) / 2.0) as usize + 1
        };
        (0..n).map(move |k| lo + 2.0 * k as f64)
    };
    let mut best: Option<(f64, (f64, f64))> = None;
    for y in steps(cfg.reach_min.1 + hd, cfg.reach_max.1 - hd) {
        for x in steps(cfg.reach_min.0 + hw, cfg.reach_max.0 - hw) {
            let far = (x - mx).hypot(y - my);
            if best.is_some_and(|b| b.0 <= far) {
                continue;
            }
            let hits = taken
                .iter()
                .any(|t| x + hw > t[0] && x - hw < t[2] && y + hd > t[1] && y - hd < t[3]);
            if !hits {
                best = Some((far, (x, y)));
            }
        }
    }
    best.map(|b| b.1)
}

fn length(points: &[Point]) -> f64 {
    let step = |w: &[Point]| to_mm(w[1].x - w[0].x).hypot(to_mm(w[1].y - w[0].y));
    points.windows(2).map(step).sum()
}

fn volume(p: &Path, height: f64) -> f64 {
    length(&p.points) * Config::line_area(p.width, height)
}

/// Gives each change of the layer its share of the figure's lines, printed
/// right after it. Without a change the loaded colour prints them.
pub fn share_figure(lp: &mut LayerPaths, figure: usize, changes: &[u8], loaded: u8) {
    let (mut his, rest): (Vec<Path>, Vec<Path>) = std::mem::take(&mut lp.paths)
        .into_iter()
        .partition(|p| p.object == figure);
    lp.paths = rest;
    if his.is_empty() {
        return;
    }
    // What shows last, when the nozzle is clean.
    his.sort_by_key(|p| match p.role {
        Role::SparseInfill | Role::SolidInfill => 0,
        Role::OuterWall | Role::OverhangWall => 2,
        _ => 1,
    });
    let h = lp.layer.height;
    let shares = if changes.is_empty() {
        vec![(loaded, his)]
    } else {
        let each = his.iter().map(|p| volume(p, h)).sum::<f64>() / changes.len() as f64;
        let mut shares: Vec<(u8, Vec<Path>)> = changes.iter().map(|&t| (t, Vec::new())).collect();
        let (mut at, mut left) = (0, each);
        for mut p in his {
            loop {
                let v = volume(&p, h);
                let whole = !p.widths.is_empty() || !p.scarf_z.is_empty();
                if at + 1 == shares.len() || v <= left + 1e-6 {
                    left -= v;
                    shares[at].1.push(p);
                    break;
                }
                if !whole && left > v * 0.02 {
                    let (a, b) = split(p, left / v);
                    shares[at].1.push(a);
                    p = b;
                }
                at += 1;
                left = each;
            }
        }
        shares
    };
    for (tool, mut his) in shares {
        for p in &mut his {
            p.tool = Some(tool);
            p.travel_inside = false;
        }
        // Before the colour's own lines, after the skirt.
        let first = lp.paths.iter().position(|p| p.tool == Some(tool));
        let skirt = lp
            .paths
            .iter()
            .take_while(|p| p.object == NO_OBJECT)
            .count();
        let at = first.unwrap_or(skirt);
        if let Some(next) = lp.paths.get_mut(at) {
            next.travel_inside = false;
        }
        lp.paths.splice(at..at, his);
    }
}

/// A line cut in two at `share` of its length.
fn split(p: Path, share: f64) -> (Path, Path) {
    let cut = length(&p.points) * share;
    let mut so_far = 0.0;
    for k in 1..p.points.len() {
        let (a, b) = (p.points[k - 1], p.points[k]);
        let l = length(&[a, b]);
        if so_far + l >= cut && l > 0.0 {
            let t = (cut - so_far) / l;
            let mut m = a;
            m.x += (f64::from(b.x - a.x) * t).round() as i32;
            m.y += (f64::from(b.y - a.y) * t).round() as i32;
            let (mut head, mut tail) = (p.clone(), p);
            head.points.truncate(k);
            head.points.push(m);
            tail.points.drain(..k);
            tail.points.insert(0, m);
            return (head, tail);
        }
        so_far += l;
    }
    let mut tail = p.clone();
    tail.points.drain(..p.points.len().saturating_sub(1));
    (p, tail)
}

/// Starts each new colour with lines nobody sees, enough of them to prime.
/// Returns the colours that had too few and still need a tower.
pub fn start_hidden(
    lp: &mut LayerPaths,
    changes: &[u8],
    prime: f64,
    figure: Option<usize>,
) -> Vec<u8> {
    let need = prime * ENOUGH;
    let h = lp.layer.height;
    let hidden = |p: &Path| {
        p.object != NO_OBJECT && matches!(p.role, Role::SparseInfill | Role::SolidInfill)
    };
    let mut poor = Vec::new();
    for &tool in changes {
        let Some(start) = lp.paths.iter().position(|p| p.tool == Some(tool)) else {
            continue;
        };
        let own = |p: &&Path| p.tool == Some(tool);
        let to = start + lp.paths[start..].iter().take_while(own).count();
        // Its share of the figure comes first already, and so do the inner
        // walls before anything that shows.
        let his = |p: &&Path| Some(p.object) == figure;
        let from = start + lp.paths[start..to].iter().take_while(his).count();
        let mut got: f64 = lp.paths[start..from].iter().map(|p| volume(p, h)).sum();
        got += lp.paths[from..to]
            .iter()
            .take_while(|p| hidden(p) || p.role == Role::InnerWall)
            .filter(|p| p.role == Role::InnerWall)
            .map(|p| volume(p, h))
            .sum::<f64>();
        let mut first = Vec::new();
        let mut rest: Vec<Path> = Vec::with_capacity(to - from);
        let mut moved = false;
        for mut p in lp.paths.drain(from..to) {
            if got < need && hidden(&p) {
                got += volume(&p, h);
                p.travel_inside = false;
                first.push(p);
                moved = true;
            } else {
                // The line before it is another one now.
                p.travel_inside &= !moved;
                rest.push(p);
                moved = false;
            }
        }
        if let (false, Some(p)) = (first.is_empty(), rest.first_mut()) {
            p.travel_inside = false;
        }
        first.append(&mut rest);
        lp.paths.splice(from..from, first);
        if got < need {
            poor.push(tool);
        }
    }
    poor
}
