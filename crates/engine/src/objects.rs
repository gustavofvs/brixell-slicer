//! What an object adds to its plain mesh: extra parts, negative parts,
//! support blockers and enforcers, and settings of its own (for the whole
//! object, for a band of height, or inside a modifier volume).
//!
//! Like Orca, a modifier changes how the inside of the object is filled
//! (infill, skins, their speeds); the walls keep the object's settings.

use crate::config::{self, Config};
use crate::geom::{self, Shapes};
use crate::paint::{self, ColorLayers, SeamHints};
use crate::regions::{self, Island, LayerRegions};
use crate::slicer::{self, Layer};
use crate::support::Masks;
use brixell_core::engine::{PlacedObject, SliceJob, VolumeKind};
use rayon::prelude::*;
use serde_json::{Map, Value};

use std::borrow::Cow;
use std::sync::{Arc, Mutex};

/// Every object's outline per layer, its parts added and its negative
/// parts taken away, plus the plate's blockers and enforcers.
pub struct Cut {
    pub per_object: Vec<Arc<Vec<Shapes>>>,
    pub masks: Masks,
    /// Painted seam spots per layer, per object (empty when none).
    pub seams: Vec<Arc<Vec<SeamHints>>>,
    /// Painted colours per object: per layer, (slot from 1, area) pairs.
    pub colors: Vec<Arc<Option<ColorLayers>>>,
    /// What prints in the filament of an attached part, per object and layer.
    pub own: Vec<Arc<Option<ColorLayers>>>,
}

/// Slices the objects in parallel with their parts, negative parts and support volumes.
#[cfg(test)]
#[allow(dead_code)]
pub fn cut(job: &SliceJob, layers: &[Layer], tolerance: i32) -> Cut {
    cut_cached(job, layers, tolerance, None, 0).cut
}

fn cut_single(
    object: &PlacedObject,
    layers: &[Layer],
    tolerance: i32,
) -> crate::cache::CachedCutObject {
    let n = layers.len();
    let mut obj_block: Vec<Shapes> = vec![Vec::new(); n];
    let mut obj_enforce: Vec<Shapes> = vec![Vec::new(); n];
    let mut shape = slicer::slice_mesh(&object.mesh, layers, tolerance);
    let several = object.extras.volumes.iter().any(|v| filament_of(v) > 0);
    let mut own: ColorLayers = vec![Vec::new(); if several { n } else { 0 }];
    for v in &object.extras.volumes {
        let cut = slicer::slice_mesh(&v.mesh, layers, tolerance);
        if several && (v.kind == VolumeKind::Part || filament_of(v) > 0) {
            let slot = match filament_of(v) {
                0 => object.filament,
                s => s,
            };
            claim(&mut own, slot, &cut);
        }
        let target = match v.kind {
            VolumeKind::Part => {
                merge(&mut shape, &cut, Op::Union);
                continue;
            }
            VolumeKind::Negative => {
                merge(&mut shape, &cut, Op::Difference);
                continue;
            }
            VolumeKind::Modifier => continue,
            VolumeKind::SupportBlocker => &mut obj_block,
            VolumeKind::SupportEnforcer => &mut obj_enforce,
        };
        merge(target, &cut, Op::Union);
    }
    let (paint_mesh, paint) = paint::with_pieces(&object.mesh, &object.extras.paint);
    let (paint_mesh, paint) = (paint_mesh.as_ref(), paint.as_ref());
    // Painted support: the faces seen from above, a little wider.
    for (tris, target) in [
        (&paint.support_enforce, &mut obj_enforce),
        (&paint.support_block, &mut obj_block),
    ] {
        if !tris.is_empty() {
            merge(
                target,
                &paint::support_mask(paint_mesh, tris, layers, 0.5),
                Op::Union,
            );
        }
    }
    let seams =
        if paint.seam_enforce.is_empty() && paint.seam_block.is_empty() && paint.fuzzy.is_empty() {
            Vec::new()
        } else {
            paint::seam_hints(paint_mesh, paint, layers)
        };
    let own = several.then(|| within(own, &shape));
    let colors = (!paint.colors.is_empty())
        .then(|| paint::split_colors(paint_mesh, &paint.colors, object.filament, layers, &shape));
    let origin = object.mesh.bounds().map_or((0, 0), |b| {
        (
            geom::to_units(f64::from(b.min.x)),
            geom::to_units(f64::from(b.min.y)),
        )
    });
    crate::cache::CachedCutObject {
        origin,
        shape: Arc::new(shape),
        block: Arc::new(obj_block),
        enforce: Arc::new(obj_enforce),
        seams: Arc::new(seams),
        colors: Arc::new(colors),
        own: Arc::new(own),
    }
}

/// The filament an attached volume prints with, 0 for the object's.
pub fn filament_of(v: &brixell_core::engine::Volume) -> u8 {
    match v.kind {
        VolumeKind::Part | VolumeKind::Modifier => v.filament,
        _ => 0,
    }
}

/// Gives `area` to `slot`. Where volumes overlap the last one wins, as in Orca.
fn claim(own: &mut ColorLayers, slot: u8, area: &[Shapes]) {
    own.par_iter_mut().zip(area).for_each(|(layer, add)| {
        if add.is_empty() {
            return;
        }
        for (s, a) in layer.iter_mut() {
            *a = if *s == slot {
                geom::union(a, add)
            } else {
                geom::difference(a, add)
            };
        }
        if !layer.iter().any(|(s, _)| *s == slot) {
            layer.push((slot, add.clone()));
        }
    });
}

/// Keeps what is inside the object, its negative parts taken away.
fn within(own: ColorLayers, shape: &[Shapes]) -> ColorLayers {
    own.into_par_iter()
        .zip(shape)
        .map(|(layer, whole)| {
            layer
                .into_iter()
                .map(|(s, a)| (s, geom::intersect(&a, whole)))
                .filter(|(_, a)| !a.is_empty())
                .collect()
        })
        .collect()
}

/// The object's colours with the filaments of its attached parts over them.
/// What is left of the object keeps its paint, or its own filament.
fn with_own(
    painted: Option<&ColorLayers>,
    own: &ColorLayers,
    default: u8,
    shape: &[Shapes],
) -> ColorLayers {
    own.par_iter()
        .enumerate()
        .map(|(l, parts)| {
            let mut out = match painted {
                Some(p) => p[l].clone(),
                None => vec![(default, shape[l].clone())],
            };
            if parts.is_empty() {
                return out;
            }
            let taken: Shapes = parts.iter().flat_map(|(_, a)| a.clone()).collect();
            let taken = geom::union_all(&taken);
            for (_, a) in &mut out {
                // Slivers thinner than a line are not worth a colour change.
                *a = geom::open(&geom::difference(a, &taken), geom::to_units(0.1));
            }
            for (slot, area) in parts {
                match out.iter_mut().find(|(s, _)| s == slot) {
                    Some((_, a)) => *a = geom::union(a, area),
                    None => out.push((*slot, area.clone())),
                }
            }
            out.retain(|(_, a)| !a.is_empty());
            out
        })
        .collect()
}

/// Stage 1 cut output plus per-object cache keys and origins (µm).
pub struct CutOutput {
    pub cut: Cut,
    pub cut_keys: Vec<u64>,
    pub origins: Vec<(i32, i32)>,
}

/// Slices objects using Stage 1 per-object cache and within-plate deduplication.
pub fn cut_cached(
    job: &SliceJob,
    layers: &[Layer],
    tolerance: i32,
    cache: Option<&Mutex<crate::cache::SliceCache>>,
    layers_sig: u64,
) -> CutOutput {
    let n = layers.len();
    let keys_and_origins: Vec<(u64, (i32, i32))> = job
        .objects
        .par_iter()
        .map(|o| crate::cache::object_cut_key(o, layers_sig, tolerance))
        .collect();
    let cached_hits: Vec<Option<Arc<crate::cache::CachedCutObject>>> = match cache {
        Some(c) => {
            let mut guard = c.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            keys_and_origins
                .iter()
                .map(|&(k, _)| guard.get_cut(k))
                .collect()
        }
        None => vec![None; job.objects.len()],
    };

    // Deduplicate identical misses within the same plate (e.g. 3× Benchy slices Benchy once).
    let mut miss_reps: Vec<usize> = Vec::new();
    let mut seen_misses: std::collections::HashSet<u64> = std::collections::HashSet::new();
    for (&(key, _), hit) in keys_and_origins.iter().zip(&cached_hits) {
        if hit.is_none() && seen_misses.insert(key) {
            miss_reps.push(
                keys_and_origins
                    .iter()
                    .position(|&(k, _)| k == key)
                    .expect("key present"),
            );
        }
    }

    let newly_built: Vec<(u64, Arc<crate::cache::CachedCutObject>)> = miss_reps
        .into_par_iter()
        .map(|i| {
            let key = keys_and_origins[i].0;
            (
                key,
                Arc::new(cut_single(&job.objects[i], layers, tolerance)),
            )
        })
        .collect();

    let mut entry_by_key: std::collections::HashMap<u64, Arc<crate::cache::CachedCutObject>> =
        std::collections::HashMap::with_capacity(newly_built.len());
    for (k, entry) in &newly_built {
        entry_by_key.insert(*k, Arc::clone(entry));
    }

    if let Some(c) = cache
        && !newly_built.is_empty()
    {
        let mut guard = c.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        for (k, entry) in newly_built {
            guard.insert_cut(k, entry);
        }
    }

    let translated: Vec<crate::cache::TranslatedCut> = keys_and_origins
        .par_iter()
        .zip(cached_hits.into_par_iter())
        .map(|(&(key, origin), hit)| {
            let entry = hit.as_deref().unwrap_or_else(|| &entry_by_key[&key]);
            entry.translate_to(origin)
        })
        .collect();

    let mut block: Vec<Shapes> = vec![Vec::new(); n];
    let mut enforce: Vec<Shapes> = vec![Vec::new(); n];
    let mut per_object = Vec::with_capacity(translated.len());
    let mut seams = Vec::with_capacity(translated.len());
    let mut colors = Vec::with_capacity(translated.len());
    let mut own = Vec::with_capacity(translated.len());
    let mut cut_keys = Vec::with_capacity(translated.len());
    let mut origins = Vec::with_capacity(translated.len());

    for (data, &(key, origin)) in translated.into_iter().zip(&keys_and_origins) {
        if data.block.iter().any(|l| !l.is_empty()) {
            merge(&mut block, &data.block, Op::Union);
        }
        if data.enforce.iter().any(|l| !l.is_empty()) {
            merge(&mut enforce, &data.enforce, Op::Union);
        }
        per_object.push(data.shape);
        seams.push(data.seams);
        colors.push(data.colors);
        own.push(data.own);
        cut_keys.push(key);
        origins.push(origin);
    }

    CutOutput {
        cut: Cut {
            per_object,
            masks: Masks {
                block,
                enforce,
                only_enforced: false,
            },
            seams,
            colors,
            own,
        },
        cut_keys,
        origins,
    }
}

#[derive(Clone, Copy)]
enum Op {
    Union,
    Difference,
}

/// `into[i] = into[i] op other[i]` on every layer.
fn merge(into: &mut [Shapes], other: &[Shapes], op: Op) {
    into.par_iter_mut()
        .zip(other.par_iter())
        .for_each(|(a, b)| {
            if b.is_empty() {
                return;
            }
            *a = match (op, a.is_empty()) {
                (Op::Union, true) => b.clone(),
                (Op::Union, false) => geom::union(a, b),
                (Op::Difference, true) => Vec::new(),
                (Op::Difference, false) => geom::difference(a, b),
            };
        });
}

/// Process settings an object, a height range or a modifier may change
/// here: the ones that only shape how its own walls and fill print. The
/// rest (layer height, supports, temperatures…) belong to the whole plate.
pub const REGION_KEYS: &[&str] = &[
    "wall_loops",
    "top_shell_layers",
    "bottom_shell_layers",
    "top_shell_thickness",
    "bottom_shell_thickness",
    "sparse_infill_density",
    "sparse_infill_pattern",
    "infill_direction",
    "solid_infill_direction",
    "top_surface_pattern",
    "bottom_surface_pattern",
    "internal_solid_infill_pattern",
    "infill_wall_overlap",
    "infill_anchor",
    "infill_anchor_max",
    "minimum_sparse_infill_area",
    "ensure_vertical_shell_thickness",
    "bridge_angle",
    "bridge_density",
    "bridge_flow",
    "internal_bridge_angle",
    "internal_bridge_density",
    "internal_bridge_flow",
    "top_solid_infill_flow_ratio",
    "bottom_solid_infill_flow_ratio",
    "print_flow_ratio",
    "outer_wall_speed",
    "inner_wall_speed",
    "sparse_infill_speed",
    "internal_solid_infill_speed",
    "top_surface_speed",
    "gap_infill_speed",
    "bridge_speed",
    "internal_bridge_speed",
    "enable_overhang_speed",
    "overhang_1_4_speed",
    "overhang_2_4_speed",
    "overhang_3_4_speed",
    "overhang_4_4_speed",
    "outer_wall_acceleration",
    "inner_wall_acceleration",
    "sparse_infill_acceleration",
    "internal_solid_infill_acceleration",
    "top_surface_acceleration",
    "bridge_acceleration",
    "ironing_type",
    "ironing_flow",
    "ironing_spacing",
    "ironing_speed",
    "ironing_angle",
    "ironing_inset",
    "fuzzy_skin",
    "fuzzy_skin_thickness",
    "fuzzy_skin_point_distance",
    "fuzzy_skin_first_layer",
    "seam_position",
    "seam_gap",
    "precise_outer_wall",
    "seam_slope_type",
    "seam_slope_conditional",
    "seam_slope_entire_loop",
    "seam_slope_inner_walls",
    "seam_slope_min_length",
    "seam_slope_start_height",
    "seam_slope_steps",
    "wall_direction",
    "wall_sequence",
    "is_infill_first",
    "gap_fill_target",
    "line_width",
    "outer_wall_line_width",
    "inner_wall_line_width",
    "sparse_infill_line_width",
    "internal_solid_infill_line_width",
    "top_surface_line_width",
    "only_one_wall_first_layer",
    "xy_contour_compensation",
    "xy_hole_compensation",
    "min_bead_width",
    "min_feature_size",
    "wall_filament",
    "sparse_infill_filament",
    "solid_infill_filament",
];

/// What only the walls follow. A modifier fills the inside of the object and
/// the walls stay the object's, so there these say nothing: more walls would
/// just leave their room empty.
const WALL_KEYS: &[&str] = &[
    "wall_loops",
    "outer_wall_speed",
    "inner_wall_speed",
    "enable_overhang_speed",
    "overhang_1_4_speed",
    "overhang_2_4_speed",
    "overhang_3_4_speed",
    "overhang_4_4_speed",
    "outer_wall_acceleration",
    "inner_wall_acceleration",
    "fuzzy_skin",
    "fuzzy_skin_thickness",
    "fuzzy_skin_point_distance",
    "fuzzy_skin_first_layer",
    "seam_position",
    "seam_gap",
    "precise_outer_wall",
    "seam_slope_type",
    "seam_slope_conditional",
    "seam_slope_entire_loop",
    "seam_slope_inner_walls",
    "seam_slope_min_length",
    "seam_slope_start_height",
    "seam_slope_steps",
    "wall_direction",
    "wall_sequence",
    "is_infill_first",
    "outer_wall_line_width",
    "inner_wall_line_width",
    "only_one_wall_first_layer",
    "xy_contour_compensation",
    "xy_hole_compensation",
    "min_bead_width",
    "min_feature_size",
    "wall_filament",
];

fn same(a: &Value, b: &Value) -> bool {
    let text = |v: &Value| match v {
        Value::String(s) => s.trim().to_string(),
        Value::Array(items) if items.len() == 1 => items[0]
            .as_str()
            .map_or_else(|| items[0].to_string(), |s| s.trim().to_string()),
        other => other.to_string(),
    };
    let (x, y) = (text(a), text(b));
    match (
        x.trim_end_matches('%').parse::<f64>(),
        y.trim_end_matches('%').parse::<f64>(),
    ) {
        (Ok(p), Ok(q)) => (p - q).abs() < 1e-9 && x.ends_with('%') == y.ends_with('%'),
        _ => x == y,
    }
}

/// `over` without the values the plate's process already has; an error
/// names the first one this engine cannot follow per object.
fn changes(
    process: &Map<String, Value>,
    over: &Map<String, Value>,
) -> Result<Map<String, Value>, String> {
    let mut out = Map::new();
    for (k, v) in over {
        // A feature filament counts even when it matches the plate's value:
        // there the object's own filament wins.
        let feature = config::ROLE_FILAMENT_KEYS.contains(&k.as_str());
        if !feature && process.get(k).is_some_and(|p| same(p, v)) {
            continue;
        }
        if !REGION_KEYS.contains(&k.as_str()) {
            return Err(k.clone());
        }
        out.insert(k.clone(), v.clone());
    }
    Ok(out)
}

/// The job's settings with one filament and its nozzle, without copying the
/// meshes.
pub fn settings_only(job: &SliceJob, filament: &Map<String, Value>) -> SliceJob {
    let (mut machine, mut process) = (job.machine.clone(), job.process.clone());
    let mut filament = filament.clone();
    brixell_core::vendor::use_nozzle(&mut machine, &mut process, &mut filament);
    SliceJob {
        objects: Vec::new(),
        machine,
        process,
        filaments: vec![filament],
        work_dir: job.work_dir.clone(),
        plate: job.plate.clone(),
    }
}

/// Settings with `over` on top of the plate's, with the object's filament.
fn config_with(job: &SliceJob, filament: u8, over: &Map<String, Value>) -> Result<Config, String> {
    let slot = usize::from(filament.saturating_sub(1)).min(job.filaments.len() - 1);
    let mut one = settings_only(job, &job.filaments[slot]);
    for (k, v) in over {
        one.process.insert(k.clone(), v.clone());
    }
    if let Some(setting) = config::not_followed(&one) {
        return Err(setting);
    }
    let mut cfg = Config::from_job(&one);
    // A feature's filament counts only where these settings set it (as in
    // Orca, the object's own filament wins over the plate's value).
    for (k, key) in config::ROLE_FILAMENT_KEYS.iter().enumerate() {
        cfg.role_tools[k] = over
            .get(*key)
            .and_then(|v| match v {
                Value::Number(n) => n.as_f64(),
                Value::String(s) => s.trim().parse().ok(),
                _ => None,
            })
            .filter(|n| *n >= 1.0)
            .map(|n| {
                (n as u8)
                    .saturating_sub(1)
                    .min((job.filaments.len() - 1) as u8)
            });
    }
    let patterns = [
        cfg.sparse_pattern,
        cfg.top_pattern,
        cfg.bottom_pattern,
        cfg.solid_pattern,
    ];
    if patterns.contains(&config::Pattern::Unsupported) {
        return Err("an infill pattern this engine does not draw yet".into());
    }
    Ok(cfg)
}

/// Where each object takes its settings from.
struct Plan {
    /// Region of the whole object (0: the plate's settings).
    base: u16,
    /// (from z, to z, region) bands.
    ranges: Vec<(f64, f64, u16)>,
    /// (index into the object's volumes, region) of each modifier.
    modifiers: Vec<(usize, u16)>,
    /// Painted colours or seams: its islands are built on their own.
    painted: bool,
}

impl Plan {
    fn plain(&self) -> bool {
        self.base == 0 && self.ranges.is_empty() && self.modifiers.is_empty() && !self.painted
    }
}

/// Settings of every region; index 0 is the plate's and stays unused.
pub struct RegionConfigs {
    pub cfgs: Arc<Vec<Config>>,
}

/// Walls and fill areas of every layer with each object's own settings.
/// Islands of objects with settings of their own carry their region.
#[cfg(test)]
#[allow(dead_code)]
pub fn build(
    cfg: &Config,
    job: &SliceJob,
    layers: &[Layer],
    cut: &Cut,
    merged: &[Shapes],
) -> Result<(Arc<Vec<LayerRegions>>, RegionConfigs), String> {
    build_cached(cfg, job, layers, cut, merged, None, &[], &[], 0).map(|(r, c, _)| (r, c))
}

/// [`build`] backed by Stage 2 per-object and plate-level `Arc` caches.
#[allow(clippy::too_many_arguments)]
pub fn build_cached(
    cfg: &Config,
    job: &SliceJob,
    layers: &[Layer],
    cut: &Cut,
    merged: &[Shapes],
    cache: Option<&Mutex<crate::cache::SliceCache>>,
    cut_keys: &[u64],
    origins: &[(i32, i32)],
    layers_sig: u64,
) -> Result<(Arc<Vec<LayerRegions>>, RegionConfigs, u64), String> {
    let mut cfgs: Vec<Config> = vec![cfg.clone()];
    let mut keys: Vec<(u8, Map<String, Value>)> = vec![(0, Map::new())];
    let mut region = |filament: u8, over: Map<String, Value>| -> Result<u16, String> {
        if over.is_empty() {
            return Ok(0);
        }
        if let Some(i) = keys.iter().position(|(f, m)| *f == filament && *m == over) {
            return Ok(i as u16);
        }
        cfgs.push(config_with(job, filament, &over)?);
        keys.push((filament, over));
        Ok((keys.len() - 1) as u16)
    };
    let mut plans = Vec::with_capacity(job.objects.len());
    for (i, o) in job.objects.iter().enumerate() {
        let mut plan = plan_object(job, o, &mut region).map_err(|k| format!("{}: {k}", o.name))?;
        plan.painted = cut.colors[i].is_some() || cut.own[i].is_some() || !cut.seams[i].is_empty();
        plans.push(plan);
    }

    let n = layers.len();
    let plain: Vec<usize> = (0..plans.len()).filter(|&i| plans[i].plain()).collect();
    let extras_sig = crate::cache::object_extras_signature(&job.objects);
    let regions_sig =
        crate::cache::regions_plate_key(cut_keys, origins, cfg, layers_sig, extras_sig);

    // Plate-level fast hit for non-plain plates (modifiers, painted, ranges).
    if plain.len() != plans.len()
        && let Some(c) = cache
    {
        let hit = c
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get_regions_plate(regions_sig);
        if let Some((r, rc)) = hit {
            return Ok((r, RegionConfigs { cfgs: rc }, regions_sig));
        }
    }

    // Fast path for a single plain object with no modifiers/paint: zero cloning on cold insert.
    if plain.len() == 1 && plans.len() == 1 {
        let obj_origin = origins.first().copied().unwrap_or((0, 0));
        let obj_key = cut_keys
            .first()
            .map(|&ck| crate::cache::regions_obj_key(ck, cfg, layers_sig));
        if let (Some(c), Some(k)) = (cache, obj_key) {
            let hit = c
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .get_regions_obj(k, obj_origin, 0);
            if let Some(r) = hit {
                return Ok((
                    r,
                    RegionConfigs {
                        cfgs: Arc::new(cfgs),
                    },
                    regions_sig,
                ));
            }
        }
        let r = Arc::new(regions::build(cfg, layers, merged));
        if let (Some(c), Some(k)) = (cache, obj_key) {
            c.lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .insert_regions_obj(k, obj_origin, Arc::clone(&r));
        }
        return Ok((
            r,
            RegionConfigs {
                cfgs: Arc::new(cfgs),
            },
            regions_sig,
        ));
    }

    let mut out: Vec<LayerRegions> = if plain.is_empty() {
        vec![LayerRegions::default(); n]
    } else if plain.len() == 1 {
        let obj = plain[0];
        let obj_origin = origins.get(obj).copied().unwrap_or((0, 0));
        let obj_key = cut_keys
            .get(obj)
            .map(|&ck| crate::cache::regions_obj_key(ck, cfg, layers_sig));
        let cached = match (cache, obj_key) {
            (Some(c), Some(k)) => c
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .get_regions_obj(k, obj_origin, obj),
            _ => None,
        };
        if let Some(r) = cached {
            r.as_ref().clone()
        } else {
            let built = Arc::new(regions::build(cfg, layers, &cut.per_object[obj]));
            if let (Some(c), Some(k)) = (cache, obj_key) {
                c.lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .insert_regions_obj(k, obj_origin, Arc::clone(&built));
            }
            let mut r = built.as_ref().clone();
            if obj != 0 {
                for isl in r.iter_mut().flat_map(|l| l.islands.iter_mut()) {
                    isl.object = obj;
                }
            }
            r
        }
    } else {
        let filament: Vec<u8> = job.objects.iter().map(|o| o.filament).collect();
        build_plain_disjoint(
            cfg,
            layers,
            (&cut.per_object, &filament),
            &plain,
            (cut_keys, origins),
            cache.map(|c| (c, layers_sig)),
        )
    };

    for (i, plan) in plans.iter().enumerate() {
        if plan.plain() {
            continue;
        }
        let shape = &cut.per_object[i];
        let seams = &cut.seams[i];
        let hint = |isl: &mut Island, l: usize| {
            if let Some(h) = seams.get(l) {
                isl.seam_enforce.clone_from(&h.enforce);
                isl.seam_block.clone_from(&h.block);
                isl.fuzzy.clone_from(&h.fuzzy);
            }
        };
        // One set of walls and fill per painted colour.
        let default = job.objects[i].filament.max(1);
        let painted = cut.colors[i].as_ref().as_ref().map(|colors| {
            if cfg.paint_max_width > 0.0 {
                Cow::Owned(crate::paint::limit_depth(
                    colors,
                    default,
                    cfg.paint_max_width,
                    cfg.paint_interlock_depth,
                ))
            } else {
                Cow::Borrowed(colors)
            }
        });
        let colored = match cut.own[i].as_ref() {
            Some(own) => Some(Cow::Owned(with_own(
                painted.as_deref(),
                own,
                default,
                shape,
            ))),
            None => painted,
        };
        let parts: Option<Vec<(u8, Vec<Shapes>)>> = colored.as_deref().map(|colors| {
            let mut slots: Vec<u8> = colors.iter().flatten().map(|(s, _)| *s).collect();
            slots.sort_unstable();
            slots.dedup();
            slots
                .par_iter()
                .map(|&slot| {
                    let part = colors
                        .iter()
                        .map(|layer| {
                            layer
                                .iter()
                                .find(|(s, _)| *s == slot)
                                .map(|(_, a)| a.clone())
                                .unwrap_or_default()
                        })
                        .collect();
                    (slot, part)
                })
                .collect()
        });
        let build = |id: u16| match &parts {
            Some(parts) => regions::build_colors(&cfgs[usize::from(id)], layers, shape, parts),
            None => regions::build(&cfgs[usize::from(id)], layers, shape),
        };
        let mut wanted: Vec<u16> = vec![plan.base];
        wanted.extend(plan.ranges.iter().map(|r| r.2));
        wanted.extend(plan.modifiers.iter().map(|m| m.1));
        wanted.sort_unstable();
        wanted.dedup();
        let built: Vec<(u16, Vec<LayerRegions>)> =
            wanted.par_iter().map(|&id| (id, build(id))).collect();
        let of = |id: u16| &built.iter().find(|(k, _)| *k == id).expect("built").1;
        let zones: Vec<(u16, Vec<Shapes>)> = plan
            .modifiers
            .iter()
            .map(|&(v, id)| {
                let tol = geom::to_units(cfg.resolution).max(1);
                (
                    id,
                    slicer::slice_mesh(&job.objects[i].extras.volumes[v].mesh, layers, tol),
                )
            })
            .collect();
        let layered: Vec<Vec<Island>> = (0..n)
            .into_par_iter()
            .map(|l| {
                let z = layers[l].slice_z;
                let active = plan
                    .ranges
                    .iter()
                    .find(|r| z >= r.0 && z < r.1)
                    .map_or(plan.base, |r| r.2);
                let mut islands: Vec<Island> = of(active)[l]
                    .islands
                    .iter()
                    .cloned()
                    .map(|mut isl| {
                        isl.object = i;
                        isl.region = active;
                        hint(&mut isl, l);
                        isl
                    })
                    .collect();
                for (id, zone) in &zones {
                    let zone = &zone[l];
                    if zone.is_empty() || islands.is_empty() {
                        continue;
                    }
                    let fill: Shapes = islands.iter().flat_map(|s| s.fill_area.clone()).collect();
                    let inside = geom::intersect(&geom::union_all(&fill), zone);
                    if inside.is_empty() {
                        continue;
                    }
                    for isl in &mut islands {
                        carve(isl, &inside);
                    }
                    for m in &of(*id)[l].islands {
                        let part = clip(m, &inside, i, *id);
                        if !part.fill_area.is_empty() {
                            islands.push(part);
                        }
                    }
                }
                islands
            })
            .collect();
        for (layer, islands) in out.iter_mut().zip(layered) {
            layer.islands.extend(islands);
        }
    }
    let out = Arc::new(out);
    let cfgs = Arc::new(cfgs);
    if plain.len() != plans.len()
        && let Some(c) = cache
    {
        c.lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert_regions_plate(regions_sig, Arc::clone(&out), Arc::clone(&cfgs));
    }
    Ok((out, RegionConfigs { cfgs }, regions_sig))
}

fn plan_object(
    job: &SliceJob,
    o: &PlacedObject,
    region: &mut impl FnMut(u8, Map<String, Value>) -> Result<u16, String>,
) -> Result<Plan, String> {
    let own = changes(&job.process, &o.extras.settings)?;
    let base = region(o.filament, own.clone())?;
    let with = |extra: &Map<String, Value>| -> Result<Map<String, Value>, String> {
        let mut m = own.clone();
        for (k, v) in changes(&job.process, extra)? {
            m.insert(k, v);
        }
        // A value back to the plate's is no change at all.
        m.retain(|k, v| {
            config::ROLE_FILAMENT_KEYS.contains(&k.as_str())
                || !job.process.get(k).is_some_and(|p| same(p, v))
        });
        Ok(m)
    };
    let mut ranges = Vec::new();
    for r in &o.extras.ranges {
        if r.to_z > r.from_z {
            ranges.push((r.from_z, r.to_z, region(o.filament, with(&r.settings)?)?));
        }
    }
    let mut modifiers = Vec::new();
    for (k, v) in o.extras.volumes.iter().enumerate() {
        if v.kind == VolumeKind::Modifier {
            let mut fill = v.settings.clone();
            fill.retain(|k, _| !WALL_KEYS.contains(&k.as_str()));
            let id = region(o.filament, with(&fill)?)?;
            if id != base {
                modifiers.push((k, id));
            }
        }
    }
    Ok(Plan {
        base,
        ranges,
        modifiers,
        painted: false,
    })
}

/// Takes `zone` out of an island's fill areas (a modifier fills it).
fn carve(isl: &mut Island, zone: &Shapes) {
    for s in [
        &mut isl.sparse,
        &mut isl.sparse_thick,
        &mut isl.solid,
        &mut isl.top,
        &mut isl.bottom,
        &mut isl.bridge,
        &mut isl.internal_bridge,
        &mut isl.extra_bridge,
        &mut isl.extra_internal_bridge,
        &mut isl.overhang_fill,
    ] {
        if !s.is_empty() {
            *s = geom::difference(s, zone);
        }
    }
}

/// The fill of a modifier's island inside `zone`, as an island of its own
/// with no walls.
fn clip(isl: &Island, zone: &Shapes, object: usize, region: u16) -> Island {
    let cut = |s: &Shapes| {
        if s.is_empty() {
            Vec::new()
        } else {
            geom::intersect(s, zone)
        }
    };
    Island {
        fill_area: cut(&isl.fill_area),
        sparse: cut(&isl.sparse),
        sparse_thick: cut(&isl.sparse_thick),
        sparse_depth: isl.sparse_depth,
        solid: cut(&isl.solid),
        top: cut(&isl.top),
        bottom: cut(&isl.bottom),
        bridge: cut(&isl.bridge),
        internal_bridge: cut(&isl.internal_bridge),
        extra_bridge: cut(&isl.extra_bridge),
        extra_internal_bridge: cut(&isl.extra_internal_bridge),
        extra_angles: isl.extra_angles,
        overhang_fill: cut(&isl.overhang_fill),
        overhang_anchor: isl.overhang_anchor.clone(),
        object,
        region,
        tool: isl.tool,
        ..Default::default()
    }
}

/// Builds regions for multiple plain objects by splitting them into XY-disjoint
/// connected components and deduplicating identical singleton instances.
fn build_plain_disjoint(
    cfg: &Config,
    layers: &[Layer],
    (per_object, filament): (&[Arc<Vec<Shapes>>], &[u8]),
    plain: &[usize],
    (cut_keys, origins): (&[u64], &[(i32, i32)]),
    cache: Option<(&Mutex<crate::cache::SliceCache>, u64)>,
) -> Vec<LayerRegions> {
    let n = layers.len();
    let bounds: Vec<Option<(geom::Point, geom::Point)>> = plain
        .iter()
        .map(|&obj| object_xy_bounds(&per_object[obj]))
        .collect();

    // Partition plain objects into XY-overlapping connected components.
    let m = plain.len();
    let mut visited = vec![false; m];
    let mut singletons: Vec<(usize, (geom::Point, geom::Point))> = Vec::new();
    let mut groups: Vec<Vec<usize>> = Vec::new();

    for start in 0..m {
        if visited[start] {
            continue;
        }
        visited[start] = true;
        let Some(sb) = bounds[start] else {
            continue;
        };
        let mut queue = vec![start];
        let mut comp = vec![start];
        while let Some(u) = queue.pop() {
            let ub = bounds[u].expect("non-empty");
            for v in 0..m {
                if !visited[v]
                    && let Some(vb) = bounds[v]
                    && !geom::boxes_disjoint_bounds(ub, vb)
                {
                    visited[v] = true;
                    queue.push(v);
                    comp.push(v);
                }
            }
        }
        if comp.len() == 1 {
            singletons.push((plain[start], sb));
        } else {
            groups.push(comp.into_iter().map(|k| plain[k]).collect());
        }
    }

    struct SingletonGroup {
        rep: usize,
        cut_key: u64,
        origin: (i32, i32),
        dups: Vec<(usize, i32, i32)>,
    }

    // Group identical singletons by Stage 1 cut key (already normalized and immune to float drift).
    let mut unique_singletons: Vec<SingletonGroup> = Vec::new();
    let mut by_hash: std::collections::HashMap<u64, usize> = std::collections::HashMap::new();
    for (obj, (lo, _hi)) in singletons {
        let h = cut_keys
            .get(obj)
            .copied()
            .unwrap_or_else(|| canonical_cut_hash(&per_object[obj], lo.x, lo.y));
        // The cache places regions by the mesh's corner, as `cut_cached` does.
        // The slices' own corner can sit inside it (a widest point between two
        // layers), and mixing the two would shift the walls.
        let (ox, oy) = origins.get(obj).copied().unwrap_or((lo.x, lo.y));
        if let Some(&idx) = by_hash.get(&h) {
            let group = &mut unique_singletons[idx];
            group
                .dups
                .push((obj, ox - group.origin.0, oy - group.origin.1));
        } else {
            by_hash.insert(h, unique_singletons.len());
            unique_singletons.push(SingletonGroup {
                rep: obj,
                cut_key: h,
                origin: (ox, oy),
                dups: Vec::new(),
            });
        }
    }

    struct BuiltSingleton {
        rep: usize,
        regions: Arc<Vec<LayerRegions>>,
        dups: Vec<(usize, i32, i32)>,
    }

    let built_singletons: Vec<BuiltSingleton> = unique_singletons
        .into_par_iter()
        .map(|g| {
            let r = if let Some((c, layers_sig)) = cache {
                let k = crate::cache::regions_obj_key(g.cut_key, cfg, layers_sig);
                let hit = c
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .get_regions_obj(k, g.origin, g.rep);
                if let Some(cached) = hit {
                    cached
                } else {
                    let built = Arc::new(regions::build(cfg, layers, &per_object[g.rep]));
                    c.lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner)
                        .insert_regions_obj(k, g.origin, Arc::clone(&built));
                    built
                }
            } else {
                Arc::new(regions::build(cfg, layers, &per_object[g.rep]))
            };
            BuiltSingleton {
                rep: g.rep,
                regions: r,
                dups: g.dups,
            }
        })
        .collect();

    let built_groups: Vec<Vec<LayerRegions>> = groups
        .into_par_iter()
        .map(|ids| {
            // Touching parts of one filament print as one; parts of another
            // filament keep walls of their own, where they meet too. Where
            // two filaments overlap, the first one listed keeps the space.
            let mut by_filament: Vec<(u8, Vec<usize>)> = Vec::new();
            for &id in &ids {
                let f = filament.get(id).copied().unwrap_or(1);
                match by_filament.iter_mut().find(|(g, _)| *g == f) {
                    Some((_, list)) => list.push(id),
                    None => by_filament.push((f, vec![id])),
                }
            }
            let mut taken: Vec<Shapes> = vec![Vec::new(); n];
            let mut out = vec![LayerRegions::default(); n];
            let mut sides: Vec<(u8, Vec<Shapes>)> = Vec::with_capacity(by_filament.len());
            for (k, (f, members)) in by_filament.iter().enumerate() {
                let mut slices: Vec<Shapes> = vec![Vec::new(); n];
                for &id in members {
                    merge(&mut slices, &per_object[id], Op::Union);
                }
                if k > 0 {
                    merge(&mut slices, &taken, Op::Difference);
                }
                merge(&mut taken, &slices, Op::Union);
                sides.push((*f, slices));
            }
            let sized = if sides.len() > 1 {
                regions::size_together(cfg, &taken, &sides)
            } else {
                None
            };
            for (k, (_, members)) in by_filament.iter().enumerate() {
                let slices = &sides[k].1;
                let mut r = match &sized {
                    Some(s) => regions::build_sized(cfg, layers, slices, &s[k]),
                    None => regions::build(cfg, layers, slices),
                };
                let subset: Vec<Vec<Shapes>> = members
                    .iter()
                    .map(|&id| per_object[id].as_ref().clone())
                    .collect();
                assign_objects(&mut r, &subset, members);
                for (layer, add) in out.iter_mut().zip(r) {
                    layer.islands.extend(add.islands);
                }
            }
            out
        })
        .collect();

    let mut out = vec![LayerRegions::default(); n];
    for built in built_singletons {
        for (dup_obj, dx, dy) in built.dups {
            let translated = regions::translate_regions(&built.regions, dx, dy, dup_obj);
            for (dst, src) in out.iter_mut().zip(translated) {
                dst.islands.extend(src.islands);
            }
        }
        let own = if built.rep == 0 {
            built.regions.as_ref().clone()
        } else {
            regions::translate_regions(&built.regions, 0, 0, built.rep)
        };
        for (dst, src) in out.iter_mut().zip(own) {
            dst.islands.extend(src.islands);
        }
    }
    for group_regions in built_groups {
        for (dst, src) in out.iter_mut().zip(group_regions) {
            dst.islands.extend(src.islands);
        }
    }
    out
}

pub(crate) fn object_xy_bounds(layers: &[Shapes]) -> Option<(geom::Point, geom::Point)> {
    let mut acc: Option<(geom::Point, geom::Point)> = None;
    for shapes in layers {
        if let Some((lo, hi)) = geom::bounds(shapes) {
            acc = Some(match acc {
                None => (lo, hi),
                Some((alo, ahi)) => (
                    geom::Point::new(alo.x.min(lo.x), alo.y.min(lo.y)),
                    geom::Point::new(ahi.x.max(hi.x), ahi.y.max(hi.y)),
                ),
            });
        }
    }
    acc
}

pub(crate) fn canonical_cut_hash(layers: &[Shapes], ox: i32, oy: i32) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    layers.len().hash(&mut h);
    for shapes in layers {
        shapes.len().hash(&mut h);
        for shape in shapes {
            shape.len().hash(&mut h);
            for contour in shape {
                contour.len().hash(&mut h);
                for p in contour {
                    (p.x - ox).hash(&mut h);
                    (p.y - oy).hash(&mut h);
                }
            }
        }
    }
    h.finish()
}

/// Tells each island which object it came from, for exclude-object labels.
/// `shapes[k]` is the outline of object `ids[k]`.
pub fn assign_objects(regions: &mut [LayerRegions], shapes: &[Vec<Shapes>], ids: &[usize]) {
    regions.par_iter_mut().enumerate().for_each(|(i, layer)| {
        let indexes: Vec<crate::overhang::ShapeIndex> = shapes
            .iter()
            .map(|o| crate::overhang::ShapeIndex::new(&o[i]))
            .collect();
        for island in &mut layer.islands {
            let probe = island
                .walls
                .first()
                .and_then(|w| w.first())
                .and_then(|s| s.first())
                .and_then(|c| c.first())
                .copied();
            if let Some(p) = probe {
                let k = indexes.iter().position(|ix| ix.contains(p)).unwrap_or(0);
                island.object = ids.get(k).copied().unwrap_or(k);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::slicer::plan_layers;
    use crate::testing::{config, cube};

    #[test]
    fn three_displaced_identical_cubes_dedup_regions() {
        let cfg = config();
        let layers = plan_layers(&cfg, 10.0);
        let tol = geom::to_units(cfg.resolution).max(1);
        let c0 = Arc::new(slicer::slice_mesh(
            &cube(20.0, 20.0, 10.0, 10.0),
            &layers,
            tol,
        ));
        let c1 = Arc::new(slicer::slice_mesh(
            &cube(60.0, 20.0, 10.0, 10.0),
            &layers,
            tol,
        ));
        let c2 = Arc::new(slicer::slice_mesh(
            &cube(100.0, 20.0, 10.0, 10.0),
            &layers,
            tol,
        ));
        let regions = build_plain_disjoint(
            &cfg,
            &layers,
            (&[c0, c1, c2], &[1, 1, 1]),
            &[0, 1, 2],
            (&[], &[]),
            None,
        );
        let mid = &regions[25];
        assert_eq!(mid.islands.len(), 3);
        let mut objs: Vec<usize> = mid.islands.iter().map(|i| i.object).collect();
        objs.sort_unstable();
        assert_eq!(objs, vec![0, 1, 2]);
        let areas: Vec<f64> = mid
            .islands
            .iter()
            .map(|i| geom::area_mm2(&i.sparse))
            .collect();
        assert!((areas[0] - areas[1]).abs() < 0.01);
        assert!((areas[1] - areas[2]).abs() < 0.01);
    }
}
