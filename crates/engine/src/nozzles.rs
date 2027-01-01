//! Printers with two nozzles: which filament goes through which, and whether
//! that nozzle gets to every part it has to print.

use crate::config::{Config, ROLE_FILAMENT_KEYS};
use crate::toolpath::LayerPaths;
use brixell_core::engine::{PlacedObject, SliceError, SliceJob, VolumeKind};
use brixell_core::profiles::nozzle_refuses;
use serde_json::{Map, Value};

/// Parts may touch the very edge of what a nozzle reaches.
const SLACK: f64 = 0.01;

/// Filaments (slots from 0) that `o` prints with, its own first.
fn filaments_of(job: &SliceJob, cfg: &Config, o: &PlacedObject) -> Vec<usize> {
    let own = |values: &Map<String, Value>| -> Vec<usize> {
        ROLE_FILAMENT_KEYS
            .iter()
            .filter_map(|k| values.get(*k))
            .filter_map(|v| v.as_str().map_or_else(|| v.as_f64(), |s| s.parse().ok()))
            .filter(|n| *n >= 1.0)
            .map(|n| n as usize)
            .collect()
    };
    let mut slots = vec![usize::from(o.filament)];
    slots.extend(o.extras.paint.colors.iter().map(|c| usize::from(c.1)));
    slots.extend(crate::own_filaments(o).map(usize::from));
    let pieces = o.extras.paint.pieces.iter().filter(|p| p.kind > 10);
    slots.extend(pieces.map(|p| usize::from(p.kind - 10)));
    slots.extend(own(&o.extras.settings));
    slots.extend(o.extras.ranges.iter().flat_map(|r| own(&r.settings)));
    slots.extend(o.extras.volumes.iter().flat_map(|v| own(&v.settings)));
    let top = o.mesh.bounds().map_or(0.0, |b| f64::from(b.max.z));
    let above = job.plate.color_changes.iter().filter(|c| c.0 < top);
    slots.extend(above.map(|c| usize::from(c.1)));
    if cfg.support.is_some() || cfg.raft.is_some() {
        let both = [cfg.support_tool, cfg.support_interface_tool];
        slots.extend(both.iter().flatten().map(|t| usize::from(*t) + 1));
    }
    let last = job.filaments.len().saturating_sub(1);
    for s in &mut slots {
        *s = s.saturating_sub(1).min(last);
    }
    let first = slots[0];
    slots.sort_unstable();
    slots.dedup();
    slots.sort_by_key(|s| *s != first);
    slots
}

/// Tells each filament's settings about the other nozzles, after making sure
/// that every part can be printed with the nozzles it asks for.
pub fn share(job: &SliceJob, cfgs: &mut [Config]) -> Result<(), SliceError> {
    let (mut far, mut tall, mut refused) = (Vec::new(), Vec::new(), Vec::new());
    let mut used = Vec::new();
    for o in &job.objects {
        let slots = filaments_of(job, &cfgs[0], o);
        let parts = o.extras.volumes.iter();
        let solid = parts
            .filter(|v| v.kind == VolumeKind::Part)
            .map(|v| &v.mesh);
        let bounds: Vec<_> = std::iter::once(&o.mesh)
            .chain(solid)
            .filter_map(|m| m.bounds())
            .collect();
        let outside = |c: &Config| {
            bounds.iter().any(|b| {
                f64::from(b.min.x) < c.reach_min.0 - SLACK
                    || f64::from(b.min.y) < c.reach_min.1 - SLACK
                    || f64::from(b.max.x) > c.reach_max.0 + SLACK
                    || f64::from(b.max.y) > c.reach_max.1 + SLACK
            })
        };
        let over =
            |c: &Config| { bounds.iter() }.any(|b| f64::from(b.max.z) > c.max_height + SLACK);
        if slots.iter().any(|&s| outside(&cfgs[s])) {
            far.push(o.name.as_str());
        } else if slots.iter().any(|&s| over(&cfgs[s])) {
            tall.push(o.name.as_str());
        }
        used.extend(slots);
    }
    used.sort_unstable();
    used.dedup();
    for &s in &used {
        let kind = &cfgs[s].filament_type;
        let banned = nozzle_refuses(&job.machine, cfgs[s].nozzle_at);
        if banned.contains(kind) && !refused.contains(&kind.as_str()) {
            refused.push(kind);
        }
    }
    for (code, names) in [
        ("nozzleRefuses", refused),
        ("nozzleReach", far),
        ("nozzleHeight", tall),
    ] {
        if !names.is_empty() {
            return Err(SliceError::Plate(code, names.join("\n")));
        }
    }

    let nozzle_of: Vec<usize> = cfgs.iter().map(|c| c.nozzle_at).collect();
    let mut both = cfgs[used[0]].clone();
    for &s in &used {
        both.share_reach(&cfgs[s]);
    }
    for c in cfgs {
        c.nozzle_of.clone_from(&nozzle_of);
        (c.reach_min, c.reach_max) = (both.reach_min, both.reach_max);
    }
    Ok(())
}

/// The first filament each nozzle prints with, if it prints at all.
pub fn first_of(cfgs: &[Config], paths: &[LayerPaths]) -> Vec<Option<u8>> {
    let mut first = vec![None; cfgs[0].extruders];
    for t in paths
        .iter()
        .flat_map(|lp| lp.paths.iter().filter_map(|p| p.tool))
    {
        if let Some(slot) = first.get_mut(cfgs[usize::from(t)].nozzle_at) {
            slot.get_or_insert(t);
        }
        if first.iter().all(Option::is_some) {
            break;
        }
    }
    first
}
