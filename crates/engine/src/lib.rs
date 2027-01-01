//! The Brixell slicing engine: from placed meshes to G-code, in Rust.
//!
//! The steps, each run on every CPU core:
//! 1. `slicer`: cut the meshes into layers of filled shapes.
//! 2. `regions`: walls, then top/bottom skins and sparse infill.
//! 3. `toolpath`: put the lines in printing order.
//! 4. `gcode`: moves, time estimate, cooling and the G-code text.
//!
//! The ideas are the ones that work in OrcaSlicer and its family (cut at
//! mid-layer, offset walls, skins from the neighbour layers); the code is our
//! own. It sits behind [`SlicerEngine`], so the app swaps it for Orca profile
//! by profile once it matches Orca on time, grams and quality.

mod adjust;
mod anchor;
mod arachne;
mod arcs;
mod backdrop;
mod cache;
mod colors;
mod combing;
mod config;
mod curves;
mod gapfill;
mod gcode;
mod geom;
mod guides;
pub mod hold;
mod hook;
mod infill;
mod interlock;
mod noise;
mod nozzles;
mod objects;
mod order;
mod overhang;
mod paint;
pub mod picture;
mod planner;
mod prime;
mod progress;
mod regions;
mod sequence;
mod share;
mod skeleton;
mod skip;
mod skirt;
mod slicer;
mod support;
mod supportless;
mod template;
mod thumbnail;
pub use objects::REGION_KEYS;
pub use thumbnail::{file_picture, picture};
mod toolpath;
mod tour;
mod tree;
mod vars;

/// Filaments (slots from 1) given to the parts and modifiers attached to an object.
fn own_filaments(o: &brixell_core::engine::PlacedObject) -> impl Iterator<Item = u8> + '_ {
    let volumes = o.extras.volumes.iter();
    volumes.map(objects::filament_of).filter(|s| *s > 0)
}

/// Feature filaments (slot from 0) set in an object's own settings, its
/// height ranges or its modifiers.
fn own_feature_tools(
    o: &brixell_core::engine::PlacedObject,
    last: u8,
) -> impl Iterator<Item = u8> + '_ {
    std::iter::once(&o.extras.settings)
        .chain(o.extras.ranges.iter().map(|r| &r.settings))
        .chain(o.extras.volumes.iter().map(|v| &v.settings))
        .flat_map(|m| {
            config::ROLE_FILAMENT_KEYS
                .into_iter()
                .filter_map(move |k| m.get(k))
        })
        .filter_map(|v| match v {
            serde_json::Value::Number(n) => n.as_f64(),
            serde_json::Value::String(s) => s.trim().parse().ok(),
            _ => None,
        })
        .filter(|n| *n >= 1.0)
        .map(move |n| (n as u8).saturating_sub(1).min(last))
}

#[cfg(test)]
mod testing;

use brixell_core::engine::{
    CancelToken, EngineInfo, PlacedObject, SliceError, SliceJob, SliceOutput, SlicerEngine,
};
use config::Config;
use rayon::prelude::*;
use serde_json::Value;
use std::borrow::Cow;
use std::fmt::Write as _;
use std::sync::{Arc, Mutex};
use std::time::Instant;

pub const ENGINE_ID: &str = "brixell";

#[derive(Clone, Default)]
pub struct BrixellEngine {
    cache: Arc<Mutex<cache::SliceCache>>,
}

impl std::fmt::Debug for BrixellEngine {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BrixellEngine").finish_non_exhaustive()
    }
}

/// Numbers about a slice, for the benchmark against Orca.
#[derive(Debug, Clone, Default)]
pub struct Stats {
    pub layers: usize,
    pub print_seconds: f64,
    pub filament_mm: f64,
    pub grams: f64,
    /// Time the engine itself took, per step, in milliseconds.
    pub timings_ms: Vec<(&'static str, f64)>,
}

impl BrixellEngine {
    pub fn new() -> Self {
        Self::default()
    }

    /// Releases every cached stage output held by this engine instance.
    pub fn clear_cache(&self) {
        self.cache
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clear();
    }

    /// Slices `job` into G-code text without touching the disk.
    pub fn slice_to_string(
        &self,
        job: &SliceJob,
        cancel: &CancelToken,
    ) -> Result<(String, Stats), SliceError> {
        let with = |brix| {
            let mut job = job.clone();
            job.objects.push(brix);
            job
        };
        let figure = match prime::figure(job, false) {
            Ok(brix) => with(brix),
            Err(why) => {
                let done = self.slice_plate(job, cancel, Err(why), false)?;
                return done.ok_or_else(|| SliceError::Engine("no G-code".into()));
            }
        };
        let last = Ok(job.objects.len());
        let taller = prime::figure(job, true).ok();
        if let Some(done) = self.slice_plate(&figure, cancel, last, taller.is_some())? {
            return Ok(done);
        }
        let figure = taller.map_or(figure, with);
        let done = self.slice_plate(&figure, cancel, last, false)?;
        done.ok_or_else(|| SliceError::Engine("no G-code".into()))
    }

    /// `figure`: the object that stands in for the prime tower. With
    /// `picky`, `None` when he is too thin for too many changes.
    fn slice_plate(
        &self,
        job: &SliceJob,
        cancel: &CancelToken,
        figure: Result<usize, prime::NoFigure>,
        picky: bool,
    ) -> Result<Option<(String, Stats)>, SliceError> {
        job.validate()?;
        // Each object's filament, as an ACE slot from 0.
        let object_tool: Vec<u8> = job
            .objects
            .iter()
            .map(|o| o.filament.saturating_sub(1))
            .collect();
        // Filament changes set on the preview: (height, slot from 0), going up.
        let mut color_changes: Vec<(f64, u8)> = job
            .plate
            .color_changes
            .iter()
            .map(|&(z, slot)| (z, slot.saturating_sub(1)))
            .collect();
        color_changes.sort_by(|a, b| a.0.total_cmp(&b.0));
        let several = object_tool.iter().any(|&t| t != object_tool[0])
            || color_changes.iter().any(|&(_, t)| t != object_tool[0])
            || job
                .objects
                .iter()
                .flat_map(|o| o.extras.paint.colors.iter())
                .any(|&(_, s)| s.saturating_sub(1) != object_tool[0])
            || job
                .objects
                .iter()
                .flat_map(own_filaments)
                .any(|s| s.saturating_sub(1) != object_tool[0]);
        // The settings with each filament; the shape settings are the same.
        let cfgs: Vec<Config> = job
            .filaments
            .iter()
            .map(|f| Config::from_job(&objects::settings_only(job, f)))
            .collect();
        let manual = job.plate.manual_changes;
        let mut cfgs = cfgs;
        if cfgs[0].extruders > 1 {
            nozzles::share(job, &mut cfgs)?;
        }
        if manual {
            // The person purges while swapping the spool, off the plate.
            for c in &mut cfgs {
                c.prime_tower = None;
            }
        }
        let progress = cancel.progress();
        // Where the ears go comes from the objects, which the settings leave out.
        let ears: Vec<_> = job
            .objects
            .iter()
            .map(|o| o.extras.brim_ears.clone())
            .collect();
        for c in &mut cfgs {
            c.progress = progress.clone();
            c.brim_ears = ears.clone();
        }
        let mut cfg = cfgs[usize::from(object_tool[0])].clone();
        // A filament number past the loaded ones means the last one.
        let last_tool = u8::try_from(job.filaments.len().saturating_sub(1)).unwrap_or(u8::MAX);
        for t in [&mut cfg.support_tool, &mut cfg.support_interface_tool] {
            *t = t.map(|t| t.min(last_tool));
        }
        if let Some(pt) = &mut cfg.prime_tower {
            pt.tool = pt.tool.map(|t| t.min(last_tool));
        }
        // One set of supports for the plate: right for the filament that
        // reaches the least over air.
        if let Some(sup) = &mut cfg.support {
            let least = |a: f64, &t: &u8| {
                let own = cfgs[usize::from(t)].support.as_ref();
                own.map_or(a, |s| a.min(s.stretch))
            };
            sup.stretch = object_tool.iter().fold(sup.stretch, least);
        }
        // Supports or features with a filament of their own also need the
        // colour pass.
        let several = several
            || ((cfg.support.is_some() || cfg.raft.is_some())
                && [cfg.support_tool, cfg.support_interface_tool]
                    .iter()
                    .flatten()
                    .any(|&t| t != object_tool[0]))
            || job
                .objects
                .iter()
                .zip(&object_tool)
                .any(|(o, &own)| own_feature_tools(o, last_tool).any(|t| t != own));
        let mut stats = Stats::default();
        let mut clock = Instant::now();
        let mut lap = |stats: &mut Stats, name: &'static str| {
            stats
                .timings_ms
                .push((name, clock.elapsed().as_secs_f64() * 1000.0));
            clock = Instant::now();
        };
        let check = || {
            if cancel.is_cancelled() {
                Err(SliceError::Cancelled)
            } else {
                Ok(())
            }
        };

        // Extra parts can reach above the object they belong to.
        let top = job
            .objects
            .iter()
            .flat_map(|o| {
                std::iter::once(&o.mesh).chain(
                    o.extras
                        .volumes
                        .iter()
                        .filter(|v| v.kind == brixell_core::engine::VolumeKind::Part)
                        .map(|v| &v.mesh),
                )
            })
            .filter_map(|m| m.bounds())
            .map(|b| f64::from(b.max.z))
            .fold(0.0, f64::max);
        if top <= 0.0 {
            return Err(SliceError::Engine("the objects have no height".into()));
        }
        if top > cfg.max_height + 0.01 {
            return Err(SliceError::Engine(format!(
                "the objects are {top:.1} mm tall, more than the printer's {:.0} mm",
                cfg.max_height
            )));
        }
        if cfg.density > 0.0 && cfg.sparse_pattern == config::Pattern::Unsupported {
            // The app slices with Orca instead when the engine says no.
            return Err(SliceError::Engine(format!(
                "the {} infill pattern is not drawn by this engine yet",
                cfg.sparse_pattern_name
            )));
        }
        // Painted colours print with their slots.
        let painted_tools: Vec<u8> = job
            .objects
            .iter()
            .flat_map(|o| o.extras.paint.colors.iter().map(|&(_, s)| s))
            .chain(job.objects.iter().flat_map(own_filaments))
            .collect();
        if let Some(&s) = painted_tools
            .iter()
            .find(|&&s| s == 0 || usize::from(s) > job.filaments.len())
        {
            return Err(SliceError::Engine(format!(
                "a part prints with filament {s}, which is not loaded"
            )));
        }
        // Every object shares the plate's layers: where parts ask for
        // different heights, the finest wins, so none prints coarser. A part
        // with no heights of its own asks for the preset's.
        let varies = |o: &brixell_core::engine::PlacedObject| !o.extras.layer_heights.is_empty();
        let plain_top = job
            .objects
            .iter()
            .filter(|o| !varies(o))
            .filter_map(|o| o.mesh.bounds())
            .map(|b| f64::from(b.max.z))
            .fold(0.0, f64::max);
        let plain = [(0.0, cfg.layer_height), (plain_top, cfg.layer_height)];
        let mut profiles: Vec<&[(f64, f64)]> = job
            .objects
            .iter()
            .filter(|o| varies(o))
            .map(|o| o.extras.layer_heights.as_slice())
            .collect();
        if !profiles.is_empty() && plain_top > 0.0 {
            profiles.push(&plain);
        }
        profiles.dedup();
        let profile = slicer::finest(&profiles);
        let refuse = |code: &'static str, parts: &[usize]| {
            let names: Vec<&str> = parts
                .iter()
                .map(|&i| job.objects[i].name.as_str())
                .collect();
            SliceError::Plate(code, names.join("\n"))
        };
        if let Some(setting) = config::not_followed(job) {
            return Err(SliceError::Engine(format!(
                "this engine does not follow {setting} yet"
            )));
        }
        let skins = [
            ("top_surface_pattern", cfg.top_pattern),
            ("bottom_surface_pattern", cfg.bottom_pattern),
            ("internal_solid_infill_pattern", cfg.solid_pattern),
        ];
        if let Some((key, _)) = skins
            .iter()
            .find(|(_, p)| *p == config::Pattern::Unsupported)
        {
            return Err(SliceError::Engine(format!(
                "the {key} setting asks for a pattern this engine does not draw yet"
            )));
        }
        let layers = slicer::plan_variable_layers(&cfg, top, &profile);
        let tolerance = geom::to_units(cfg.resolution).max(1);
        let layers_sig = cache::layers_signature(&layers);

        self.cache
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .begin();

        // 1. Cut every object with its parts (Stage 1 cache + within-plate dedup), then merge.
        let objects::CutOutput {
            mut cut,
            mut cut_keys,
            origins,
        } = objects::cut_cached(job, &layers, tolerance, Some(&self.cache), layers_sig);
        if adjust::needed(&cfg) {
            // Holes closed, polyholes, cones under steep overhangs.
            cut.per_object = cut
                .per_object
                .iter()
                .map(|o| Arc::new(adjust::adjust(&cfg, &layers, o)))
                .collect();
        }
        if let Some(beams) = &cfg.interlock {
            let filament: Vec<u8> = job.objects.iter().map(|o| o.filament).collect();
            let locked = interlock::apply(beams, &layers, &mut cut.per_object, &filament);
            // Beams depend on the neighbours too, so the cache must not take
            // such a part for the same part standing alone or moved.
            let plate = cache::plate_cut_key(&cut_keys, &origins);
            for k in locked {
                cut_keys[k] = cut_keys[k].rotate_left(17) ^ plate;
            }
        }
        let mut slices: Vec<geom::Shapes> = vec![Vec::new(); layers.len()];
        for shape in &cut.per_object {
            slices = slices
                .into_par_iter()
                .zip(shape.par_iter())
                .map(|(mut a, b)| {
                    if a.is_empty() {
                        b.clone()
                    } else if b.is_empty() {
                        a
                    } else if geom::boxes_disjoint(&a, b) {
                        a.extend(b.iter().cloned());
                        a
                    } else {
                        geom::union(&a, b)
                    }
                })
                .collect();
        }
        lap(&mut stats, "slice");
        progress.reach(progress::CUT);
        check()?;

        // 2. Walls and fill areas, with each object's own settings (Stage 2 cache).
        let (regions, region_cfgs, regions_sig) = objects::build_cached(
            &cfg,
            job,
            &layers,
            &cut,
            &slices,
            Some(&self.cache),
            &cut_keys,
            &origins,
            layers_sig,
        )
        .map_err(|e| {
            SliceError::Engine(format!("this engine does not follow the setting {e} yet"))
        })?;
        lap(&mut stats, "regions");
        progress.reach(progress::REGIONS);
        check()?;

        // 3. Supports (Stage 3 cache), then printing order (Stage 4 cache).
        // Without supports, pillars go only under what starts in mid air.
        if cfg.pillars {
            let spots = supportless::pillar_spots(&slices);
            for (all, add) in cut.masks.enforce.iter_mut().zip(spots) {
                if !add.is_empty() {
                    *all = geom::union(all, &add);
                }
            }
        }
        // Enforcers ask for support even when it is off.
        if cfg.support.is_none() && cut.masks.enforce.iter().any(|e| !e.is_empty()) {
            cfg.support = Some(cfg.support_rules.clone());
            cut.masks.only_enforced = true;
        }
        let supports_sig = cache::supports_key(&cfg, &cut_keys, &origins, layers_sig, &cut.masks);
        let supports = {
            let hit = self
                .cache
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .get_supports(supports_sig);
            if let Some(cached) = hit {
                cached
            } else {
                let built = Arc::new(support::with_raft(
                    &cfg,
                    &slices,
                    support::generate_masked(&cfg, &layers, &slices, &cut.masks),
                ));
                self.cache
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .insert_supports(supports_sig, Arc::clone(&built));
                built
            }
        };
        lap(&mut stats, "supports");
        progress.reach(progress::SUPPORTS);
        check()?;

        let tp_key = cache::toolpaths_key(
            &cfg,
            &region_cfgs.cfgs,
            regions_sig,
            supports_sig,
            &object_tool,
            &color_changes,
            layers_sig,
        );
        // The colour order differs when the spools are swapped by hand.
        let tp_key = if manual { !tp_key } else { tp_key };
        let cached_tp = self
            .cache
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get_toolpaths(tp_key);
        let (paths, plan) = if let Some(hit) = cached_tp {
            hit
        } else {
            let mut paths = toolpath::plan_with(
                &cfg,
                &region_cfgs.cfgs,
                &layers,
                &regions,
                &slices,
                &supports,
            );
            toolpath::smooth_spiral(&cfg, &mut paths);
            let mut came_of = None;
            // A part too thin for the nozzle leaves no line at all: say so
            // instead of printing the plate without it.
            let mut drawn = vec![false; job.objects.len()];
            for p in paths.iter().flat_map(|lp| &lp.paths) {
                if let Some(d) = drawn.get_mut(p.object).filter(|_| !p.points.is_empty()) {
                    *d = true;
                }
            }
            // Parts of one filament that touch are printed as one, and the
            // lines carry the name of one of them.
            let joined = |i: usize| {
                (0..drawn.len()).any(|k| drawn[k] && touching(&job.objects[i], &job.objects[k]))
            };
            let missing: Vec<usize> = (0..drawn.len())
                .filter(|&i| !drawn[i] && !joined(i))
                .collect();
            if !missing.is_empty() {
                return Err(refuse("nothingPrinted", &missing));
            }
            if figure.is_err() && job.objects.len() > 1 && (cfg.by_object || cfg.color_blocks) {
                if cfg.by_object {
                    paths = sequence::by_object(&cfg, paths, job.objects.len())
                        .map_err(|(code, parts)| refuse(code, &parts))?;
                    // A tower would have to grow with every object at once.
                    cfg.prime_tower = None;
                } else {
                    let blocks = if !several {
                        Err("one color")
                    } else if cfg.raft.is_some() {
                        Err("raft")
                    } else if cfg.timelapse_smooth {
                        Err("timelapse")
                    } else if !color_changes.is_empty() {
                        Err("height changes")
                    } else {
                        sequence::color_blocks(&cfg, &paths, &object_tool, &colors::costs(&cfg))
                    };
                    came_of = Some(match blocks {
                        Ok(blocks) => {
                            paths = blocks;
                            cfg.prime_tower = None;
                            "used"
                        }
                        Err(why) => why,
                    });
                }
            } else if cfg.color_blocks {
                came_of = Some(if several { "single" } else { "one color" });
            }
            let mut plan = if several {
                colors::assign(&cfg, &mut paths, &object_tool, &color_changes, figure.ok())
            } else {
                colors::Plan {
                    first_tool: object_tool[0],
                    ..Default::default()
                }
            };
            plan.blocks = came_of;
            let paths = Arc::new(paths);
            self.cache
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .insert_toolpaths(tp_key, Arc::clone(&paths), plan.clone());
            (paths, plan)
        };
        if picky && prime::too_thin(&plan) {
            return Ok(None);
        }
        let support = cfg.support.clone();
        cfg = cfgs[usize::from(plan.first_tool)].clone();
        cfg.support = support.clone();
        let costs = if several && !manual {
            let mut used = object_tool.clone();
            used.extend(color_changes.iter().map(|&(_, t)| t));
            used.extend(painted_tools.iter().map(|s| s.saturating_sub(1)));
            used.sort_unstable();
            used.dedup();
            change_costs(&cfg, job, &cfgs, &used, &plan, &paths)?
        } else {
            Vec::new()
        };
        for c in &mut cfgs {
            c.support = support.clone();
        }
        let tools = gcode::Tools {
            cfgs,
            costs,
            regions: region_cfgs.cfgs.as_ref().clone(),
            tweaks: Vec::new(),
            owners: Vec::new(),
        };
        lap(&mut stats, "toolpaths");
        progress.reach(progress::PATHS);
        check()?;

        // New ways of printing change the lines here. Without one this step
        // costs nothing, and the cached lines above stay as planned.
        let (paths, tweaks) = if job.plate.hooks.is_empty() {
            (paths, Vec::new())
        } else {
            let changed = hook::run(&cfg, job, &slices, &paths, cancel)?;
            lap(&mut stats, "hooks");
            check()?;
            changed
        };
        let owners = if skip::possible(&cfg, job.objects.len()) {
            skip::owners(&paths, job.objects.len())
        } else {
            Vec::new()
        };
        let tools = gcode::Tools {
            tweaks,
            owners,
            ..tools
        };

        // 4. Moves, time and text.
        let mut starts = Vec::with_capacity(paths.len());
        let mut at = (cfg.bed_min.0, cfg.bed_min.1);
        let mut tool = plan.first_tool;
        let mut held = gcode::Held::default();
        held.load(&tools, tool);
        // Every layer but the first starts retracted when the layer change
        // retracts (the layer before ends with it).
        let ends_retracted = cfg.retract_on_layer_change && cfg.retract_length > 0.0;
        let mut printed_z = 0.0f64;
        // How high a raised line of an earlier layer reaches.
        let mut raised = 0.0f64;
        for (i, lp) in paths.iter().enumerate() {
            // Going over to another object that stands lower than what is
            // printed (one at a time, or in blocks): rise over everything
            // before going there.
            let other = i > 0
                && lp.layer.print_z <= printed_z + 1e-6
                && !lp.paths.iter().any(|p| {
                    p.object != skirt::NO_OBJECT
                        && paths[i - 1].paths.iter().any(|q| q.object == p.object)
                });
            let lift = other.then(|| printed_z + cfg.z_hop.max(1.0));
            printed_z = printed_z.max(lp.layer.print_z);
            starts.push(gcode::Start {
                x: at.0,
                y: at.1,
                lift,
                // A vase layer ends mid-spiral, not retracted.
                retracted: i > 0 && ends_retracted && !gcode::spirals(&cfg, paths[i - 1].index),
                tool,
                held,
                last: i + 1 == paths.len(),
                picture: 0.0,
                at: i,
                raised,
            });
            if !tools.tweaks.is_empty() {
                raised = raised.max(hook::top(lp));
            }
            at = gcode::end_point(&cfg, lp, at);
            for t in lp.paths.iter().filter_map(|p| p.tool) {
                if t != tool {
                    tool = t;
                    held.load(&tools, t);
                }
            }
        }
        // Without supports, parts that start in mid air cannot print.
        let floating = if (cfg.supportless || cfg.support.is_none()) && !cfg.spiral {
            supportless::floating_starts(&layers, &slices)
        } else {
            Vec::new()
        };
        let reach = if cfg.supportless {
            wave_reach(&slices, &paths)
        } else {
            0.0
        };
        let note = match figure {
            Ok(_) => Some("printed"),
            Err(why) => why.note(),
        };
        let (text, layers, seconds) = write_gcode(
            &cfg,
            job,
            (&slices, (&floating, reach), note, figure.ok()),
            &paths,
            &starts,
            &tools,
            &plan,
        )?;
        lap(&mut stats, "gcode");
        progress.reach(progress::TEXT);

        stats.layers = layers.len();
        stats.print_seconds = seconds;
        stats.filament_mm = layers.iter().map(|m| m.filament_mm).sum();
        stats.grams = per_tool_mm(&tools, &layers)
            .iter()
            .zip(&tools.cfgs)
            .map(|(&mm, c)| grams(c, mm))
            .sum();
        Ok(Some((text, stats)))
    }
}

/// How far (mm) the waves printed without supports get from what holds them.
fn wave_reach(slices: &[geom::Shapes], paths: &[toolpath::LayerPaths]) -> f64 {
    paths
        .par_iter()
        .filter(|lp| lp.index > 0 && lp.index < slices.len())
        .map(|lp| {
            let waves = || {
                lp.paths
                    .iter()
                    .filter(|p| p.overhang == overhang::WAVE)
                    .flat_map(|p| p.points.iter().copied())
            };
            // Some hundred points tell as much as all of them.
            let step = waves().count() / 300 + 1;
            if waves().next().is_none() {
                return 0.0;
            }
            supportless::reach(
                &slices[lp.index],
                &slices[lp.index - 1],
                waves().step_by(step),
            )
        })
        .reduce(|| 0.0, f64::max)
}

/// Filament per slot over the whole print, purges included.
fn per_tool_mm(tools: &gcode::Tools, layers: &[gcode::LayerMoves]) -> Vec<f64> {
    let mut out = vec![0.0; tools.cfgs.len()];
    for l in layers {
        for (o, v) in out.iter_mut().zip(&l.per_tool) {
            *o += v;
        }
    }
    out
}

/// Filament spent only on the changes, per slot, over the whole print.
fn purge_per_tool_mm(tools: &gcode::Tools, layers: &[gcode::LayerMoves]) -> Vec<f64> {
    let mut out = vec![0.0; tools.cfgs.len()];
    for l in layers {
        for (o, v) in out.iter_mut().zip(&l.purge_per_tool) {
            *o += v;
        }
    }
    out
}

/// Purge volume (mm³) from one filament to another: the plate's flush
/// matrix when it has one, else what the Anycubic profiles use.
const DEFAULT_FLUSH: f64 = 280.0;

/// Time and purged filament of every change between the plate's colours.
fn change_costs(
    cfg: &Config,
    job: &SliceJob,
    cfgs: &[Config],
    used: &[u8],
    plan: &colors::Plan,
    paths: &[toolpath::LayerPaths],
) -> Result<Vec<gcode::ChangeCost>, SliceError> {
    let n = cfgs.len();
    let facts = vars::Facts {
        used,
        first_tool: plan.first_tool,
        first_of: nozzles::first_of(cfgs, paths),
        first_layer: Default::default(),
        parts: Default::default(),
        tower: plan.tower,
        max_z: 0.2,
        layers: 2,
    };
    let vars = vars::Vars::new(job, cfgs, &facts);
    // What the printer takes to pull one filament back and push the next.
    let takes = |keys: &[&str]| -> f64 {
        keys.iter()
            .filter(|_| cfg.bambu)
            .filter_map(|k| job.machine.get(*k))
            .filter_map(|v| v.as_str().and_then(|s| s.trim().parse::<f64>().ok()))
            .sum()
    };
    let swap = takes(&["machine_load_filament_time", "machine_unload_filament_time"]);
    let switch = takes(&["machine_switch_extruder_time"]);
    let m = (cfg.flush_volumes.len() as f64).sqrt() as usize;
    let nozzle = |t: u8| cfgs[usize::from(t)].nozzle_at;
    let mut costs = vec![gcode::ChangeCost::default(); n * n * n];
    for (&from, &to) in used.iter().flat_map(|f| used.iter().map(move |t| (f, t))) {
        if from == to {
            continue;
        }
        let stays = nozzle(from) == nozzle(to);
        // The nozzle still has the old colour in it, or on the other nozzle
        // whatever it printed last, `to` itself included.
        let could = used.iter().copied().filter(|&w| {
            if stays {
                w == from
            } else {
                nozzle(w) == nozzle(to)
            }
        });
        for was in could {
            let (f, w, t) = (usize::from(from), usize::from(was), usize::from(to));
            let volume = if was == to {
                0.0
            } else if w < m && t < m {
                cfg.flush_volumes[w * m + t]
            } else {
                DEFAULT_FLUSH
            } * cfg.flush_multiplier;
            let r = cfgs[t].filament_diameter / 2.0;
            // Part of it already happens while the printer feels for the new
            // filament.
            let purge = (volume / (std::f64::consts::PI * r * r) - cfg.grab_length).max(0.0);
            let text = vars
                .change(
                    &cfg.change_filament_gcode,
                    &vars::Change {
                        from,
                        to,
                        purge,
                        at: (cfg.bed_max.0 / 2.0, 0.0, 0.2),
                        count: 1,
                    },
                    vars::Moment::new(to, Some((1, 0.2, 0.2))),
                )
                .map_err(SliceError::Engine)?;
            let consumed = colors::change_filament_mm(&text).unwrap_or(purge);
            costs[(f * n + w) * n + t] = gcode::ChangeCost {
                seconds: colors::change_seconds(&text, 0.2)
                    + if stays { 0.0 } else { switch }
                    + if was == to { 0.0 } else { swap },
                flush_mm: purge,
                consumed_mm: consumed,
            };
        }
    }
    Ok(costs)
}

/// What Bambu Lab's printers and apps look for at the top of the file.
fn bambu_header(cfgs: &[Config], used: &[u8], (printing, total): (f64, f64)) -> String {
    let each = |f: fn(&Config) -> f64| {
        let all: Vec<String> = cfgs.iter().map(|c| gcode::trim(f(c), 3)).collect();
        all.join(",")
    };
    let slots: Vec<String> = used.iter().map(|t| (t + 1).to_string()).collect();
    format!(
        "; model printing time: {}; total estimated time: {}\n\
         ; filament_density: {}\n\
         ; filament_diameter: {}\n\
         ; filament: {}\n",
        gcode::duration(printing),
        gcode::duration(total),
        each(|c| c.density_g_cm3),
        each(|c| c.filament_diameter),
        slots.join(","),
    )
}

/// Whether two parts, with what is added to them, may touch.
fn touching(a: &PlacedObject, b: &PlacedObject) -> bool {
    use brixell_core::engine::VolumeKind;
    const NEAR: f32 = 0.05;
    let reaches = |lo: brixell_mesh::Vec3, hi: brixell_mesh::Vec3| {
        lo.x <= hi.x + NEAR && lo.y <= hi.y + NEAR && lo.z <= hi.z + NEAR
    };
    let boxes = |o: &PlacedObject| -> Vec<_> {
        let added = o.extras.volumes.iter();
        std::iter::once(&o.mesh)
            .chain(
                added
                    .filter(|v| v.kind == VolumeKind::Part)
                    .map(|v| &v.mesh),
            )
            .filter_map(brixell_mesh::Mesh::bounds)
            .collect()
    };
    let theirs = boxes(b);
    boxes(a).iter().any(|m| {
        theirs
            .iter()
            .any(|t| reaches(m.min, t.max) && reaches(t.min, m.max))
    })
}

fn grams(cfg: &Config, filament_mm: f64) -> f64 {
    let r = cfg.filament_diameter / 2.0;
    filament_mm * std::f64::consts::PI * r * r * cfg.density_g_cm3 / 1000.0
}

/// The parts by layer, what floats and how far, the picture, and the priming figure's place.
type Extras<'a> = (
    &'a [geom::Shapes],
    (&'a [f64], f64),
    Option<&'a str>,
    Option<usize>,
);

fn write_gcode(
    cfg: &Config,
    job: &SliceJob,
    (slices, (floating, reach), figure, helper): Extras,
    paths: &[toolpath::LayerPaths],
    starts: &[gcode::Start],
    tools: &gcode::Tools,
    plan: &colors::Plan,
) -> Result<(String, Vec<gcode::LayerMoves>, f64), SliceError> {
    let parts = slices
        .first()
        .and_then(|s| geom::bounds(s))
        .map(|(lo, hi)| {
            (
                (geom::to_mm(lo.x), geom::to_mm(lo.y)),
                (geom::to_mm(hi.x), geom::to_mm(hi.y)),
            )
        })
        .unwrap_or_default();
    // The tower prints on the first layer too.
    let first_layer = plan.tower.map_or(parts, |(lo, hi)| {
        (
            (parts.0.0.min(lo.0), parts.0.1.min(lo.1)),
            (parts.1.0.max(hi.0), parts.1.1.max(hi.1)),
        )
    });
    let max_z = paths.iter().map(|l| l.layer.print_z).fold(0.0, f64::max);

    // Every layer's place in the print: the highest one so far and the
    // filament changes before it.
    let mut used = vec![plan.first_tool];
    let mut places = Vec::with_capacity(paths.len());
    let (mut top, mut changes, mut loaded) = (0.0f64, 0usize, plan.first_tool);
    for lp in paths {
        top = top.max(lp.layer.print_z);
        places.push((top, changes));
        for t in lp.paths.iter().filter_map(|p| p.tool) {
            if t != loaded {
                changes += 1;
                loaded = t;
                used.push(t);
            }
        }
    }
    used.sort_unstable();
    used.dedup();
    let vars = vars::Vars::new(
        job,
        &tools.cfgs,
        &vars::Facts {
            used: &used,
            first_tool: plan.first_tool,
            first_of: nozzles::first_of(&tools.cfgs, paths),
            first_layer,
            parts,
            tower: plan.tower,
            max_z,
            layers: paths.len(),
        },
    );
    let moment = |i: usize| {
        vars::Moment::new(
            starts[i].tool,
            Some((i, paths[i].layer.print_z, places[i].0)),
        )
    };
    let fill = |text: &str, now: &vars::Moment| vars.fill(text, now).map_err(SliceError::Engine);

    let labels = skip::Labels::new(cfg, job);
    let at_start = vars::Moment::new(plan.first_tool, None);
    let at_end = vars::Moment::new(loaded, None);
    let start = fill(&cfg.start_gcode, &at_start)?;
    let end = fill(&cfg.end_gcode, &at_end)?;
    let filament_start = fill(
        &cfg.filament_start_gcode,
        &vars::Moment::new(plan.first_tool, Some((0, cfg.first_layer_height, 0.0))),
    )?;
    let last = paths.len().saturating_sub(1);
    let filament_end = fill(
        &tools.cfgs[usize::from(loaded)].filament_end_gcode,
        &vars::Moment::new(loaded, Some((last, max_z, max_z))),
    )?;
    // Check the layer templates once before writing in parallel.
    if !paths.is_empty() {
        let now = moment(0);
        for text in [
            &cfg.before_layer_gcode,
            &cfg.layer_gcode,
            &cfg.timelapse_gcode,
        ] {
            fill(text, &now)?;
        }
    }

    let manual = job.plate.manual_changes;
    let pause = pause_gcode(job);
    let change = |(from, was, to): (u8, u8, u8), i: usize, nth: usize, m: &gcode::Move| -> String {
        let (old, new) = (&tools.cfgs[usize::from(from)], &tools.cfgs[usize::from(to)]);
        let now = |tool: u8| vars::Moment::new(tool, moment(i).layer);
        let temp = |c: &Config| {
            if paths[i].index == 0 {
                c.first_layer_nozzle_temp
            } else {
                c.nozzle_temp
            }
        };
        let mut s = String::new();
        let block = fill(&old.filament_end_gcode, &now(from)).unwrap_or_default();
        push_block(&mut s, &block);
        if manual {
            let (cold, hot) = (temp(old), temp(new));
            s.push_str(&brixell_core::gcode::swap_marker(from, to, SWAP_TIME));
            s.push('\n');
            // The new filament has to melt while it is loaded, and the print
            // goes on only at its own temperature.
            if hot > cold + 0.5 {
                let _ = writeln!(s, "M104 S{}", hot.round());
            }
            push_block(&mut s, pause);
            // Always: some printers let the nozzle cool while they wait.
            let _ = writeln!(s, "M109 S{}", hot.round());
            let block = fill(&new.filament_start_gcode, &now(to)).unwrap_or_default();
            push_block(&mut s, &block);
            return s;
        }
        // Checked when the costs were worked out, so it fills in.
        // Pass nominal flush_mm (not net consumed_mm) so the ACE macro purges the requested volume.
        let what = vars::Change {
            from,
            to,
            purge: tools.cost(from, was, to).flush_mm,
            at: (m.x, m.y, m.z),
            count: places[i].1 + nth + 1,
        };
        let text = vars
            .change(&cfg.change_filament_gcode, &what, now(to))
            .unwrap_or_default();
        // A printer with no macro, or one that forgets it, still has to be told.
        let text = if colors::changes_tool(&text) {
            text
        } else {
            format!("{text}\nT{to}")
        };
        // The macro leaves an empty line for every `{local ...}`.
        for line in text.lines().filter(|l| !l.trim().is_empty()) {
            s.push_str(line);
            s.push('\n');
        }
        // Bambu Lab's script flushes hotter than it prints.
        if cfg.bambu || (temp(new) - temp(old)).abs() > 0.5 {
            let _ = writeln!(s, "M104 S{}", temp(new).round());
        }
        if let Some(aux) = &new.aux_fan {
            let _ = writeln!(s, "M106 P2 S{}", aux.at(paths[i].index));
        }
        let block = fill(&new.filament_start_gcode, &now(to)).unwrap_or_default();
        push_block(&mut s, &block);
        s
    };
    let middle = (
        (parts.0.0 + parts.1.0) / 2.0 + cfg.origin.0,
        (parts.0.1 + parts.1.1) / 2.0 + cfg.origin.1,
    );
    // The moves of a layer only live until its text is written: all of them at
    // once take more memory than the rest of a slice.
    let (layers, bodies): (Vec<gcode::LayerMoves>, Vec<(String, Option<usize>)>) = paths
        .par_iter()
        .zip(starts)
        .enumerate()
        .map(|(i, (lp, &start))| {
            cfg.progress.step(
                (progress::TEXT - progress::PATHS) / paths.len() as f64,
                progress::TEXT,
            );
            let now = moment(i);
            let text = |t: &str| fill(t, &now).unwrap_or_default();
            // Nothing to photograph before the first layer, and a spiral
            // never leaves the part.
            let picture = lp.index > 0 && !gcode::spirals(cfg, lp.index);
            let scripts = gcode::Scripts {
                before: text(&cfg.before_layer_gcode),
                after: text(&cfg.layer_gcode),
                picture: if picture {
                    text(&cfg.timelapse_gcode)
                } else {
                    String::new()
                },
                from: (start.x, start.y),
            };
            let start = gcode::Start {
                picture: colors::trip_seconds(&scripts.picture, middle),
                ..start
            };
            let mut l = gcode::layer_moves(cfg, tools, lp, start);
            let mut s = String::with_capacity(l.moves.len() * 40 + 256);
            let progress = gcode::write_layer(
                cfg,
                &l,
                &scripts,
                &labels,
                &|pair, nth, m: &gcode::Move| change(pair, i, nth, m),
                &mut s,
            );
            s.shrink_to_fit();
            l.moves = Vec::new();
            (l, (s, progress))
        })
        .unzip();
    let printing: f64 = layers.iter().map(|l| l.seconds).sum();
    let prepare = cfg.prepare_seconds + colors::change_seconds(&start, 0.0);
    let total = prepare + printing;
    let per_tool = per_tool_mm(tools, &layers);
    let per_tool_g: Vec<f64> = per_tool
        .iter()
        .zip(&tools.cfgs)
        .map(|(&mm, c)| grams(c, mm))
        .collect();
    let grams_total: f64 = per_tool_g.iter().sum();
    let purge_grams: f64 = purge_per_tool_mm(tools, &layers)
        .iter()
        .zip(&tools.cfgs)
        .map(|(&mm, c)| grams(c, mm))
        .sum();

    let mut out = String::with_capacity(bodies.iter().map(|(s, _)| s.len()).sum::<usize>() + 4096);
    let time = gcode::duration(total);
    let _ = write!(
        out,
        "; HEADER_BLOCK_START\n\
         ; generated by Brixell Slicer {version} (Brixell engine)\n\
         ; total layer number: {n}\n\
         ; max_z_height: {max_z:.2}\n\
         {origin}\
         ; estimated printing time (normal mode) = {time}\n\
         {bambu}\
         {floating}\
         {reach}\
         {blocks}\
         {figure}\
         {parts}\
         ; HEADER_BLOCK_END\n\n",
        version = env!("CARGO_PKG_VERSION"),
        blocks = plan
            .blocks
            .map_or_else(String::new, |b| format!("; color blocks = {b}\n")),
        figure = figure.map_or_else(String::new, |f| format!("; prime figure = {f}\n")),
        floating = if floating.is_empty() {
            String::new()
        } else {
            let z: Vec<String> = floating.iter().map(|z| format!("{z:.2}")).collect();
            let what = if cfg.pillars {
                "pillars"
            } else {
                "floating starts"
            };
            format!("; supportless {what} = {}\n", z.join(","))
        },
        reach = if reach > 0.0 {
            format!("; supportless reach = {reach:.1}\n")
        } else {
            String::new()
        },
        n = layers.len(),
        parts = if tools.owners.is_empty() {
            String::new()
        } else {
            let touch = |a: usize, b: usize| touching(&job.objects[a], &job.objects[b]);
            skip::list(job, &labels.names, paths, helper, &touch)
        },
        // Tells the preview where the app's zero is on this printer.
        origin = if cfg.origin == (0.0, 0.0) {
            String::new()
        } else {
            format!(
                "; BRIXELL_ORIGIN {} {}\n",
                gcode::trim(cfg.origin.0, 3),
                gcode::trim(cfg.origin.1, 3)
            )
        },
        bambu = if cfg.bambu {
            bambu_header(&tools.cfgs, &used, (printing, total)) + &labels.bambu_ids()
        } else {
            String::new()
        },
    );
    out.push_str(&thumbnail::block(job, &cfg.thumbnails));
    if cfg.bambu {
        out.push_str(&vars::config_block(job));
        out.push_str("\n; EXECUTABLE_BLOCK_START\n");
    }
    if cfg.emit_m73 {
        let _ = writeln!(out, "M73 P0 R{}", (total / 60.0).ceil());
    }
    if cfg.exclude_object {
        out.push_str(&skip::defines(job, cfg, &labels.names));
    }
    if let Some(limits) = &cfg.machine_limits {
        out.push_str(limits);
    }
    let heat = format!(
        "M140 S{bed}\nM104 S{noz}\nM190 S{bed}\nM109 S{noz}\n",
        bed = cfg.first_layer_bed_temp.round(),
        noz = cfg.first_layer_nozzle_temp.round(),
    );
    // Klipper's start macros heat by themselves and get told again after, in
    // case one does not. On Marlin a start code that says nothing about heat
    // expects a hot nozzle; Bambu Lab's always sets it.
    let heats_itself = vars::sets(&start, &["M104", "M109"]);
    out.push_str("G90\nG21\nM83\n");
    if !cfg.klipper && !cfg.bambu && !heats_itself {
        out.push_str(&heat);
    }
    if cfg.bambu {
        if cfg.aux_fan.is_some() {
            out.push_str("M106 P2 S0\n");
        }
        out.push_str("; FEATURE: Custom\n");
    }
    out.push_str(start.trim_end());
    out.push('\n');
    if cfg.bambu {
        out.push_str("; MACHINE_START_GCODE_END\n");
    } else {
        if cfg.chamber_temp > 0.0 && !vars::sets(&start, &["M141", "M191"]) {
            let _ = writeln!(out, "M191 S{}", cfg.chamber_temp.round());
        }
        if cfg.klipper || heats_itself {
            out.push_str(&heat);
        }
    }
    out.push_str("G90\nM83\nG92 E0\n");
    push_block(&mut out, &filament_start);
    if cfg.bambu {
        let _ = writeln!(out, ";VT{} H-1", plan.first_tool);
    } else if (plan.changes > 0 || plan.first_tool > 0) && !manual {
        let _ = writeln!(out, "T{}", plan.first_tool);
    }
    if let Some((during, _)) = cfg.exhaust_fan {
        let _ = writeln!(out, "M106 P3 S{}", (during * 2.55).floor());
    }
    // Bambu Lab printers measure it by themselves.
    if let Some(k) = cfg.pressure_advance.filter(|_| !cfg.bambu) {
        let _ = writeln!(out, "M900 K{} ; pressure advance", gcode::trim(k, 4));
    }
    if cfg.klipper {
        let _ = writeln!(
            out,
            "SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY={}",
            gcode::trim(cfg.square_corner_velocity, 2)
        );
    }
    out.push_str("M106 S0\n");
    let mut elapsed = prepare;
    for (l, (body, progress)) in layers.iter().zip(bodies) {
        let (before, after) = body.split_at(progress.filter(|_| cfg.emit_m73).unwrap_or(0));
        // Only now is it known when each layer starts.
        let timed = |text: &str| text.replace(SWAP_TIME, &elapsed.round().to_string());
        let (before, after) = if manual {
            (Cow::Owned(timed(before)), Cow::Owned(timed(after)))
        } else {
            (Cow::Borrowed(before), Cow::Borrowed(after))
        };
        out.push_str(&before);
        if cfg.emit_m73 && progress.is_some() {
            // For the printer's screen: time left at the start of each layer.
            let done = if total > 0.0 {
                elapsed / total * 100.0
            } else {
                0.0
            };
            let left = ((total - elapsed) / 60.0).ceil() as u32;
            let _ = writeln!(out, "M73 P{} R{left}", done.floor() as u32);
        }
        out.push_str(&after);
        elapsed += l.seconds;
    }
    // Lift away from the print before the printer's end code.
    let lift = (max_z + 2.0).min(cfg.max_height);
    // The last layer already retracted if layer changes retract.
    if cfg.retract_length > 0.0 && !cfg.retract_on_layer_change {
        let _ = writeln!(
            out,
            "G1 E-{} F{}",
            gcode::trim(cfg.retract_length, 3),
            gcode::feed_rate(cfg.retract_speed)
        );
    }
    let _ = writeln!(
        out,
        "G1 Z{} F{}",
        gcode::trim(lift, 3),
        gcode::feed_rate(cfg.z_speed)
    );
    let travels = |l: &str| {
        let code = l.split(';').next().unwrap_or("");
        code.starts_with('G') && (code.contains(" X") || code.contains(" Y"))
    };
    if !end.lines().any(travels) {
        // Nothing else takes the hot nozzle away: left there, it oozes a
        // string onto the top of the part.
        let far = |lo: f64, hi: f64, (from, to): (f64, f64)| {
            if lo - from > to - hi { from } else { to }
        };
        let ((x0, y0), (x1, y1)) = parts;
        let inset = |v: f64, max: f64| v.clamp(5.0, (max - 5.0).max(5.0));
        let x = inset(far(x0, x1, (cfg.bed_min.0, cfg.bed_max.0)), cfg.bed_max.0);
        let y = inset(far(y0, y1, (cfg.bed_min.1, cfg.bed_max.1)), cfg.bed_max.1);
        if cfg.retract_length > 0.0 {
            let _ = writeln!(out, "G1 E-2 F{}", gcode::feed_rate(cfg.retract_speed));
        }
        let _ = writeln!(
            out,
            "G1 X{:.3} Y{:.3} F{} ; away from the print",
            x + cfg.origin.0,
            y + cfg.origin.1,
            gcode::feed_rate(cfg.travel_speed)
        );
    }
    out.push_str("M106 S0\n");
    if cfg.aux_fan.is_some() {
        out.push_str("M106 P2 S0\n");
    }
    if cfg.bambu {
        out.push_str(
            "M981 S0 P20000 ; close spaghetti detector\n; FEATURE: Custom\n; MACHINE_END_GCODE_START\n",
        );
    }
    push_block(&mut out, &filament_end);
    if cfg.emit_m73 && !cfg.bambu {
        out.push_str("M73 P100 R0\n");
    }
    out.push_str(end.trim_end());
    out.push('\n');
    if cfg.bambu {
        if cfg.emit_m73 {
            out.push_str("M73 P100 R0\n");
        }
        out.push_str("; EXECUTABLE_BLOCK_END\n");
    }
    if let Some((_, after)) = cfg.exhaust_fan {
        let _ = writeln!(out, "M106 P3 S{}", (after * 2.55).floor());
    }
    // One value per filament whenever several colours are used or the print
    // starts past slot 1, so slot indexes stay aligned for cost and ACE mapping.
    let shown: Vec<usize> = if plan.changes > 0 || plan.first_tool > 0 {
        (0..tools.cfgs.len()).collect()
    } else {
        vec![0]
    };
    let list = |f: &dyn Fn(usize) -> f64| {
        shown
            .iter()
            .map(|&i| format!("{:.2}", f(i)))
            .collect::<Vec<_>>()
            .join(", ")
    };
    let cost: f64 = shown
        .iter()
        .map(|&i| {
            let price = job
                .filaments
                .get(i)
                .and_then(|f| f.get("filament_cost"))
                .and_then(|v| match v {
                    Value::Array(items) => items.first().cloned(),
                    other => Some(other.clone()),
                })
                .and_then(|v| match v {
                    Value::String(s) => s.trim().parse().ok(),
                    Value::Number(n) => n.as_f64(),
                    _ => None,
                })
                .unwrap_or(0.0);
            price * per_tool_g[i] / 1000.0
        })
        .sum();
    let _ = write!(
        out,
        "\n; filament used [mm] = {}\n\
         ; filament used [cm3] = {}\n\
         ; filament used [g] = {}\n\
         ; total filament used [g] = {grams_total:.2}\n",
        list(&|i| per_tool[i]),
        list(&|i| per_tool_g[i] / tools.cfgs[i].density_g_cm3),
        list(&|i| per_tool_g[i]),
    );
    if purge_grams > 0.0 {
        let _ = writeln!(out, "; total purge used [g] = {purge_grams:.2}");
    }
    let _ = write!(
        out,
        "; filament cost = {cost:.2}\n\
         ; total filament change = {}\n\
         ; total layers count = {}\n\
         ; estimated printing time (normal mode) = {time}\n",
        plan.changes,
        layers.len(),
    );
    if cfg.line_numbers {
        out = numbered(&out);
    }
    Ok((out, layers, total))
}

/// Stands for the time of a swap by hand until every layer before it is timed.
const SWAP_TIME: &str = "@SWAP_TIME@";

/// What the printer runs to stop for a swap by hand (`machine_pause_gcode`).
fn pause_gcode(job: &SliceJob) -> &str {
    let text = match job.machine.get("machine_pause_gcode") {
        Some(Value::Array(items)) => items.first().and_then(Value::as_str),
        Some(v) => v.as_str(),
        None => None,
    };
    text.map(str::trim)
        .filter(|t| !t.is_empty())
        .unwrap_or("M600")
}

/// `N1 ` before every command, the way Orca numbers lines.
fn numbered(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + text.len() / 4);
    let mut n = 0u64;
    for line in text.lines() {
        let t = line.trim_start();
        if !t.is_empty() && !t.starts_with(';') {
            n += 1;
            let _ = write!(out, "N{n} ");
        }
        out.push_str(line);
        out.push('\n');
    }
    out
}

fn push_block(out: &mut String, text: &str) {
    let t = text.trim_end();
    if !t.is_empty() {
        out.push_str(t);
        out.push('\n');
    }
}

impl SlicerEngine for BrixellEngine {
    fn info(&self) -> EngineInfo {
        EngineInfo {
            id: ENGINE_ID.into(),
            name: "Brixell".into(),
            version: Some(env!("CARGO_PKG_VERSION").into()),
        }
    }

    fn slice(&self, job: &SliceJob, cancel: &CancelToken) -> Result<SliceOutput, SliceError> {
        let (text, _) = self.slice_to_string(job, cancel)?;
        std::fs::create_dir_all(&job.work_dir)?;
        let gcode_path = job.work_dir.join("plate_1.gcode");
        std::fs::write(&gcode_path, &text)?;
        Ok(SliceOutput {
            summary: brixell_core::gcode::summarize(&text),
            gcode_path,
            engine: self.info(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use brixell_core::engine::PlacedObject;
    use testing::{cube, job};

    fn one_cube(dir: &std::path::Path) -> SliceJob {
        job(
            vec![PlacedObject {
                name: "cubo".into(),
                mesh: cube(120.0, 120.0, 20.0, 20.0),
                filament: 1,
                extras: Default::default(),
            }],
            dir.to_owned(),
        )
    }

    #[test]
    fn slices_a_cube_to_gcode() {
        let dir = tempfile::tempdir().unwrap();
        let out = BrixellEngine::new()
            .slice(&one_cube(dir.path()), &CancelToken::default())
            .unwrap();
        assert_eq!(out.engine.id, "brixell");
        let text = std::fs::read_to_string(&out.gcode_path).unwrap();
        assert!(text.starts_with("; HEADER_BLOCK_START"));
        assert!(text.contains("G9111 bedTemp=60 extruderTemp=215"));
        assert!(text.contains(";TYPE:Outer wall"));
        assert!(text.contains(";TYPE:Sparse infill"));
        assert!(text.contains(";TYPE:Top surface"));
        assert!(!text.contains("{") && !text.contains("[layer"));
        assert!(text.contains("EXCLUDE_OBJECT_DEFINE NAME=cubo_id_0 CENTER=130,130"));
        assert!(text.contains("EXCLUDE_OBJECT_START NAME=cubo_id_0"));
        assert_eq!(out.summary.layer_count, 100);
        assert!((out.summary.max_z - 20.0).abs() < 1e-6);
        // A 20 mm cube with 15 % infill weighs a few grams and takes minutes.
        let g = out.summary.total_grams();
        assert!(g > 2.0 && g < 8.0, "{g} g");
        assert!(out.summary.print_seconds > 5 * 60 && out.summary.print_seconds < 40 * 60);
        // The preview can read it back.
        let paths = brixell_core::gcode::toolpaths(&text);
        assert_eq!(paths.len(), 100);
        assert!(paths.iter().all(|l| !l.segments.is_empty()));
    }

    #[test]
    fn gcode_output_options() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        let set = |j: &mut SliceJob, k: &str, v: &str| {
            j.process.insert(k.into(), Value::String(v.into()));
        };
        set(&mut j, "gcode_comments", "1");
        set(&mut j, "gcode_label_objects", "1");
        set(&mut j, "gcode_add_line_number", "1");
        set(&mut j, "outer_wall_jerk", "3");
        set(&mut j, "wipe", "1");
        set(&mut j, "role_based_wipe_speed", "0");
        set(&mut j, "wipe_speed", "50%");
        let (text, _) = run(&j);
        assert!(text.contains(" ; travel\n") && text.contains(" ; retract\n"));
        assert!(text.contains("; printing object cubo_id_0"));
        assert!(text.contains("; stop printing object cubo_id_0"));
        // Every command numbered, comments left alone.
        assert!(text.lines().filter(|l| l.starts_with("G1 ")).count() == 0);
        assert!(text.contains("N1 ") && text.contains("SQUARE_CORNER_VELOCITY=3"));
        // Wipes at half the travel speed.
        let travel = Config::from_job(&j).travel_speed;
        let wipe_feed = format!(" F{}", gcode::feed_rate(travel * 0.5));
        let mut in_wipe = false;
        let mut seen = false;
        for l in text.lines() {
            in_wipe = (in_wipe || l.ends_with(";WIPE_START")) && !l.ends_with(";WIPE_END");
            seen |= in_wipe && l.contains(&wipe_feed);
        }
        assert!(seen, "no wipe at {wipe_feed}");
        set(&mut j, "gcode_label_objects", "0");
        set(&mut j, "gcode_comments", "0");
        let (plain, _) = run(&j);
        assert!(!plain.contains("; printing object") && !plain.contains(" ; travel"));
    }

    #[test]
    fn one_wall_on_top_only_where_the_top_is_wide_enough() {
        let dir = tempfile::tempdir().unwrap();
        let small = job(
            vec![PlacedObject {
                name: "pino".into(),
                mesh: cube(120.0, 120.0, 3.0, 5.0),
                filament: 1,
                extras: Default::default(),
            }],
            dir.path().to_owned(),
        );
        let walls_on_top = |min: &str| {
            let mut j = small.clone();
            j.process
                .insert("only_one_wall_top".into(), Value::String("1".into()));
            j.process
                .insert("min_width_top_surface".into(), Value::String(min.into()));
            let (text, _) = run(&j);
            let last = text.split(";LAYER_CHANGE").last().unwrap().to_owned();
            last.matches(";TYPE:Inner wall").count()
        };
        // A 3 mm pin is narrower than 1000% of the nozzle: it keeps its walls.
        assert_eq!(walls_on_top("0%"), 0);
        assert!(walls_on_top("1000%") > 0);
    }

    #[test]
    fn extrusion_stays_inside_the_cube() {
        let dir = tempfile::tempdir().unwrap();
        let (text, _) = BrixellEngine::new()
            .slice_to_string(&one_cube(dir.path()), &CancelToken::default())
            .unwrap();
        for layer in brixell_core::gcode::toolpaths(&text) {
            for xy in layer.segments.chunks(2) {
                assert!((119.9..=140.1).contains(&xy[0]) && (119.9..=140.1).contains(&xy[1]));
            }
        }
    }

    #[test]
    fn prints_several_colours() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        j.objects.push(PlacedObject {
            name: "outro".into(),
            mesh: cube(160.0, 120.0, 20.0, 10.0),
            filament: 2,
            extras: Default::default(),
        });
        j.filaments.push(j.filaments[0].clone());
        let (text, stats) = BrixellEngine::new()
            .slice_to_string(&j, &CancelToken::default())
            .unwrap();
        // Up to 10 mm both colours print on every layer: one change each.
        let changes = text.lines().filter(|l| *l == "T0" || *l == "T1").count();
        assert_eq!(changes, 1 + 50, "first T0, then one change per layer");
        assert!(text.contains("; total filament change = 50"));
        assert!(text.contains(";TYPE:Prime tower"));
        assert!(!text.contains("{") && !text.contains("[next_extruder"));
        let summary = brixell_core::gcode::summarize(&text);
        assert_eq!(summary.grams_per_filament.len(), 2);
        assert!(summary.grams_per_filament.iter().all(|&g| g > 1.0));
        assert!((summary.total_grams() - stats.grams).abs() < 0.05);
        // What the changes cost has the tower in it.
        let mut bare = j.clone();
        bare.process
            .insert("enable_prime_tower".into(), Value::String("0".into()));
        let (bare, less) = BrixellEngine::new()
            .slice_to_string(&bare, &CancelToken::default())
            .unwrap();
        let bare = brixell_core::gcode::summarize(&bare);
        let tower = stats.grams - less.grams;
        assert!(tower > 1.0 && (summary.purge_grams - bare.purge_grams - tower).abs() < 0.05);
        // The ACE purge takes over a minute per change on the Kobra.
        assert!(stats.print_seconds > 50.0 * 60.0, "{}", stats.print_seconds);
        // The preview sees both slots.
        let paths = brixell_core::gcode::toolpaths(&text);
        assert!(paths.iter().any(|l| l.tools.contains(&1)));
    }

    #[test]
    fn each_colour_keeps_its_own_heat_and_fan() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        j.objects.push(PlacedObject {
            name: "outro".into(),
            mesh: cube(160.0, 120.0, 20.0, 10.0),
            filament: 2,
            extras: Default::default(),
        });
        let mut hot = j.filaments[0].clone();
        for (key, value) in [
            ("nozzle_temperature_initial_layer", "245"),
            ("nozzle_temperature", "240"),
            ("fan_min_speed", "20"),
            ("fan_max_speed", "20"),
        ] {
            hot.insert(key.into(), Value::String(value.into()));
        }
        j.filaments.push(hot);
        let (text, _) = BrixellEngine::new()
            .slice_to_string(&j, &CancelToken::default())
            .unwrap();
        // What the printer runs with at every line printed, per filament.
        let (mut layer, mut tool, mut temp, mut fan, mut over_air) = (0, 0, 0, 0, false);
        let mut seen = std::collections::BTreeSet::new();
        for line in text.lines() {
            let number = |p: &str| line.strip_prefix(p).and_then(|v| v.parse::<i32>().ok());
            if line == ";LAYER_CHANGE" {
                layer += 1;
            } else if let Some(t) = number("T") {
                tool = t;
            } else if let Some(t) = number("M104 S") {
                temp = t;
            } else if let Some(s) = number("M106 S") {
                fan = s;
            } else if let Some(role) = line.strip_prefix(";TYPE:") {
                over_air = role.contains("ridge") || role.contains("verhang");
            } else if layer > 0 && line.starts_with("G1 X") && line.contains(" E") && !over_air {
                seen.insert((
                    tool,
                    layer.min(2),
                    temp,
                    (layer > 1 && tool == 1).then_some(fan),
                ));
            }
        }
        let hot: Vec<_> = seen.iter().filter(|s| s.0 == 1).collect();
        assert_eq!(
            hot,
            [&(1, 1, 245, None), &(1, 2, 240, Some(51))],
            "{seen:?}"
        );
        let cool: Vec<_> = seen.iter().filter(|s| s.0 == 0).map(|s| s.2).collect();
        assert!(cool.iter().all(|&t| (1..=230).contains(&t)), "{seen:?}");
    }

    #[test]
    fn irons_only_the_top_of_the_part() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        j.process
            .insert("ironing_type".into(), Value::String("topmost".into()));
        let (text, _) = BrixellEngine::new()
            .slice_to_string(&j, &CancelToken::default())
            .unwrap();
        let layers: Vec<&str> = text.split(";LAYER_CHANGE").skip(1).collect();
        let ironed: Vec<usize> = layers
            .iter()
            .enumerate()
            .filter(|(_, l)| l.contains(";TYPE:Ironing"))
            .map(|(i, _)| i)
            .collect();
        assert_eq!(ironed, vec![layers.len() - 1]);
    }

    #[test]
    fn draws_every_pattern_it_knows_and_refuses_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        for (key, value) in [
            ("sparse_infill_pattern", "gyroid"),
            ("sparse_infill_pattern", "honeycomb"),
            ("sparse_infill_pattern", "cubic"),
            ("sparse_infill_pattern", "concentric"),
            ("sparse_infill_pattern", "crosshatch"),
            ("sparse_infill_pattern", "3dhoneycomb"),
            ("sparse_infill_pattern", "adaptivecubic"),
            ("sparse_infill_pattern", "lightning"),
            ("top_surface_pattern", "concentric"),
            ("bottom_surface_pattern", "alignedrectilinear"),
            ("fuzzy_skin", "allwalls"),
        ] {
            let mut j = one_cube(dir.path());
            j.process.insert(key.into(), Value::String(value.into()));
            let (text, _) = BrixellEngine::new()
                .slice_to_string(&j, &CancelToken::default())
                .unwrap_or_else(|e| panic!("{key}={value}: {e}"));
            assert!(text.contains(";TYPE:Sparse infill"), "{key}={value}");
        }
        for (key, value) in [
            ("sparse_infill_pattern", "quartercubic"),
            ("top_surface_pattern", "hilbertcurve"),
        ] {
            let mut j = one_cube(dir.path());
            j.process.insert(key.into(), Value::String(value.into()));
            let r = BrixellEngine::new().slice_to_string(&j, &CancelToken::default());
            assert!(matches!(r, Err(SliceError::Engine(_))), "{key}={value}");
        }
    }

    #[test]
    fn vase_mode_climbs_without_retracting() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        j.process
            .insert("spiral_mode".into(), Value::String("1".into()));
        let (text, _) = BrixellEngine::new()
            .slice_to_string(&j, &CancelToken::default())
            .unwrap();
        let layers: Vec<&str> = text.split(";LAYER_CHANGE").skip(1).collect();
        let upper = &layers[layers.len() / 2];
        // The wall prints while Z rises, and nothing inside it.
        assert!(
            upper
                .lines()
                .any(|l| l.starts_with("G1 X") && l.contains(" Z") && l.contains(" E"))
        );
        assert!(!upper.contains("Sparse infill"));
        assert!(!upper.contains("Inner wall"));
        assert!(
            !upper.lines().any(|l| l.starts_with("G1 E-")),
            "no retraction mid-vase"
        );
        assert!(!text.contains(";TYPE:Top surface"));
    }

    #[test]
    fn a_smooth_vase_starts_each_loop_on_the_one_below() {
        let dir = tempfile::tempdir().unwrap();
        // A wide, low cone: each loop is well inside the one below.
        let mut cone = brixell_mesh::Primitive::Cone.mesh(30.0);
        cone.vertices.iter_mut().for_each(|v| {
            v.x += 110.0;
            v.y += 110.0;
            v.z *= 0.4;
        });
        let mut j = one_part(cone, dir.path(), false);
        j.process
            .insert("enable_support".into(), Value::String("0".into()));
        j.process
            .insert("spiral_mode".into(), Value::String("1".into()));
        // How far out or in the nozzle jumps where a loop in the middle
        // meets the one below.
        let step = |j: &SliceJob| {
            let (text, _) = run(j);
            let loops: Vec<Vec<(f64, f64, f64)>> = text
                .split(";LAYER_CHANGE")
                .map(|l| blocks(l, "Outer wall").concat())
                .filter(|l| l.len() > 3)
                .collect();
            let k = loops.len() / 2;
            let n = loops[k].len() as f64;
            let c = loops[k]
                .iter()
                .fold((0.0, 0.0), |a, p| (a.0 + p.0 / n, a.1 + p.1 / n));
            let r = |p: &(f64, f64, f64)| (p.0 - c.0).hypot(p.1 - c.1);
            let end = loops[k - 1].last().unwrap();
            (text, (r(&loops[k][0]) - r(end)).abs())
        };
        let (plain, plain_step) = step(&j);
        j.process
            .insert("spiral_mode_smooth".into(), Value::String("1".into()));
        let (smooth, smooth_step) = step(&j);
        assert_ne!(plain, smooth);
        assert!(
            smooth_step < plain_step / 2.0,
            "{smooth_step} vs {plain_step}"
        );
    }

    #[test]
    fn a_smooth_timelapse_moves_off_the_part_for_each_picture() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        j.machine
            .insert("time_lapse_gcode".into(), Value::String("M240".into()));
        let parks = |j: &SliceJob| run(j).0.matches("park for the timelapse picture").count();
        assert_eq!(parks(&j), 0);
        j.process
            .insert("timelapse_type".into(), Value::String("1".into()));
        let (text, _) = run(&j);
        let pictures = text.lines().filter(|l| l.trim() == "M240").count();
        assert!(pictures > 5);
        // Every picture but none of the plain layer changes.
        assert_eq!(parks(&j), pictures);
    }

    #[test]
    fn the_flow_ramps_between_slow_and_fast_lines() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        // A slow outer wall next to fast inner lines.
        j.process
            .insert("outer_wall_speed".into(), Value::String("30".into()));
        let feeds = |j: &SliceJob| {
            let (text, stats) = run(j);
            let lines = text
                .lines()
                .filter(|l| l.starts_with("G1 X") && l.contains(" E"))
                .count();
            (lines, stats.print_seconds)
        };
        let (lines, seconds) = feeds(&j);
        j.process.insert(
            "max_volumetric_extrusion_rate_slope".into(),
            Value::String("20".into()),
        );
        let (ramped, ramped_seconds) = feeds(&j);
        assert!(ramped > lines, "{ramped} vs {lines} lines");
        assert!(ramped_seconds > seconds, "{ramped_seconds} vs {seconds}");
    }

    #[test]
    fn walls_slow_down_over_the_curled_edge_below() {
        let dir = tempfile::tempdir().unwrap();
        // A wide block on a narrow one: the first layer of the wide block
        // hangs out, and the walls above it pass over its curled edge.
        let part = joined(vec![
            slab(100.0, 100.0, 0.0, 110.0, 110.0, 4.0),
            slab(97.0, 97.0, 4.0, 113.0, 113.0, 8.0),
        ]);
        let mut j = one_part(part, dir.path(), false);
        j.process
            .insert("enable_support".into(), Value::String("0".into()));
        // Cooling gives every quick layer the same time, whatever its lines do.
        j.filaments[0].insert(
            "slow_down_for_layer_cooling".into(),
            Value::String("0".into()),
        );
        let (_, plain) = run(&j);
        j.process.insert(
            "slowdown_for_curled_perimeters".into(),
            Value::String("1".into()),
        );
        let (_, slowed) = run(&j);
        assert!(
            slowed.print_seconds > plain.print_seconds + 0.3,
            "{} vs {}",
            slowed.print_seconds,
            plain.print_seconds
        );
    }

    #[test]
    fn parts_of_two_filaments_interlock_where_they_touch() {
        let dir = tempfile::tempdir().unwrap();
        let block = |name: &str, x0: f32, filament: u8| PlacedObject {
            name: name.into(),
            mesh: slab(x0, 100.0, 0.0, x0 + 12.0, 112.0, 3.0),
            filament,
            extras: Default::default(),
        };
        let mut j = job(
            vec![block("a", 100.0, 1), block("b", 112.0, 2)],
            dir.path().to_owned(),
        );
        let pla = j.filaments[0].clone();
        j.filaments = vec![pla.clone(), pla];
        let plain = run(&j).0;
        // Touching, the two parts still print each in its filament.
        assert!(brixell_core::gcode::summarize(&plain).filament_changes > 0);
        j.process
            .insert("interlocking_beam".into(), Value::String("1".into()));
        let locked = run(&j).0;
        assert_ne!(plain, locked);
        // Every setting of the beams changes them.
        for (key, value) in [
            ("interlocking_beam_width", "1.2"),
            ("interlocking_orientation", "60"),
            ("interlocking_beam_layer_count", "4"),
            ("interlocking_depth", "3"),
            ("interlocking_boundary_avoidance", "1"),
        ] {
            let mut k = j.clone();
            k.process.insert(key.into(), Value::String(value.into()));
            assert_ne!(run(&k).0, locked, "{key} changes nothing");
        }
        // Same filament on both: nothing to lock.
        j.objects[1].filament = 1;
        let same = run(&j).0;
        j.process
            .insert("interlocking_beam".into(), Value::String("0".into()));
        assert_eq!(same, run(&j).0);
    }

    #[test]
    fn a_part_loses_its_beams_when_the_neighbour_moves_away() {
        let dir = tempfile::tempdir().unwrap();
        let block = |x0: f32, filament: u8| PlacedObject {
            name: format!("{filament}"),
            mesh: slab(x0, 100.0, 0.0, x0 + 12.0, 112.0, 3.0),
            filament,
            extras: Default::default(),
        };
        let mut j = job(
            vec![block(100.0, 1), block(112.0, 2)],
            dir.path().to_owned(),
        );
        let pla = j.filaments[0].clone();
        j.filaments = vec![pla.clone(), pla];
        j.process
            .insert("interlocking_beam".into(), Value::String("1".into()));
        // Settings of its own on one part leave the other alone in the cache.
        j.objects[1]
            .extras
            .settings
            .insert("wall_loops".into(), Value::String("4".into()));
        let engine = BrixellEngine::new();
        let slice = |j: &SliceJob| {
            engine
                .slice_to_string(j, &CancelToken::default())
                .unwrap()
                .0
        };
        slice(&j);
        j.objects[1].mesh = block(150.0, 2).mesh;
        assert!(slice(&j) == run(&j).0, "the cached part kept its beams");
    }

    #[test]
    fn vase_flow_ramps_in_and_out() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        j.process
            .insert("spiral_mode".into(), Value::String("1".into()));
        let ends = |j: &SliceJob| {
            let text = run(j).0;
            let e: Vec<f64> = text
                .lines()
                .filter(|l| l.starts_with("G1 X") && l.contains(" Z"))
                .filter_map(|l| {
                    l.split_whitespace()
                        .find_map(|w| w.strip_prefix('E'))
                        .and_then(|v| v.parse().ok())
                })
                .collect();
            (e[0], e[e.len() - 1])
        };
        let (first, last) = ends(&j);
        for (k, v) in [
            ("spiral_starting_flow_ratio", "1"),
            ("spiral_finishing_flow_ratio", "1"),
        ] {
            j.process.insert(k.into(), Value::String(v.into()));
        }
        let (first_full, last_full) = ends(&j);
        assert!(first < first_full * 0.5, "{first} vs {first_full}");
        assert!(last < last_full * 0.5, "{last} vs {last_full}");
    }

    #[test]
    fn arc_fitting_writes_curves_as_arcs_with_the_same_plastic() {
        let dir = tempfile::tempdir().unwrap();
        let mut mesh = brixell_mesh::Primitive::Cylinder.mesh(30.0);
        for v in &mut mesh.vertices {
            v.x += 120.0;
            v.y += 120.0;
        }
        mesh.vertices.iter_mut().for_each(|v| v.z = v.z.min(3.0));
        let mut j = job(
            vec![PlacedObject {
                name: "cilindro".into(),
                mesh,
                filament: 1,
                extras: Default::default(),
            }],
            dir.path().to_owned(),
        );
        let plastic = |text: &str| -> f64 {
            text.lines()
                .filter(|l| l.starts_with("G1 X") || l.starts_with("G2 ") || l.starts_with("G3 "))
                .filter_map(|l| {
                    l.split_whitespace()
                        .find_map(|w| w.strip_prefix('E'))
                        .and_then(|v| v.parse::<f64>().ok())
                })
                .sum()
        };
        let lines = run(&j).0;
        j.process
            .insert("enable_arc_fitting".into(), Value::String("1".into()));
        let arcs = run(&j).0;
        let count = arcs
            .lines()
            .filter(|l| l.starts_with("G2 ") || l.starts_with("G3 "))
            .count();
        assert!(count > 10, "{count}");
        assert!(arcs.lines().count() < lines.lines().count());
        let (a, b) = (plastic(&lines), plastic(&arcs));
        assert!((a - b).abs() < a * 0.001, "{a} vs {b}");
        // The preview reads them back as round paths.
        let back = brixell_core::gcode::toolpaths(&arcs);
        assert!(back.iter().any(|l| !l.segments.is_empty()));
    }

    #[test]
    fn an_extra_bridge_layer_crosses_the_first() {
        let dir = tempfile::tempdir().unwrap();
        // Two pillars and a slab across them: a 20 mm bridge.
        let mut mesh = cube(100.0, 120.0, 5.0, 6.0);
        let other = cube(125.0, 120.0, 5.0, 6.0);
        let mut slab = cube(100.0, 120.0, 30.0, 3.0);
        slab.vertices.iter_mut().for_each(|v| {
            v.y = 120.0 + (v.y - 120.0) / 6.0;
            v.z += 6.0;
        });
        for m in [other, slab] {
            let base = mesh.vertices.len() as u32;
            mesh.vertices.extend(m.vertices);
            mesh.triangles
                .extend(m.triangles.iter().map(|t| t.map(|i| i + base)));
        }
        let mut j = job(
            vec![PlacedObject {
                name: "ponte".into(),
                mesh,
                filament: 1,
                extras: Default::default(),
            }],
            dir.path().to_owned(),
        );
        let bridge_layers = |j: &SliceJob| {
            run(j)
                .0
                .split(";LAYER_CHANGE")
                .filter(|l| l.contains(";TYPE:Bridge"))
                .count()
        };
        let one = bridge_layers(&j);
        j.process.insert(
            "enable_extra_bridge_layer".into(),
            Value::String("external_bridge_only".into()),
        );
        let two = bridge_layers(&j);
        assert!(one >= 1, "{one}");
        assert_eq!(two, one + 1);
    }

    #[test]
    fn a_shelf_held_on_one_side_grows_from_its_wall() {
        let dir = tempfile::tempdir().unwrap();
        // A post and a shelf sticking 10 mm out of one side of it.
        let mut mesh = cube(120.0, 120.0, 10.0, 8.0);
        let mut shelf = cube(120.0, 120.0, 20.0, 2.0);
        shelf.vertices.iter_mut().for_each(|v| {
            v.y = 120.0 + (v.y - 120.0) / 2.0;
            v.z += 6.0;
        });
        let base = mesh.vertices.len() as u32;
        mesh.vertices.extend(shelf.vertices);
        mesh.triangles
            .extend(shelf.triangles.iter().map(|t| t.map(|i| i + base)));
        let mut j = job(
            vec![PlacedObject {
                name: "prateleira".into(),
                mesh,
                filament: 1,
                extras: Default::default(),
            }],
            dir.path().to_owned(),
        );
        let count = |j: &SliceJob, kind: &str| {
            run(j)
                .0
                .split(";TYPE:")
                .filter(|b| b.starts_with(kind))
                .map(|b| {
                    b.lines()
                        .filter(|l| l.starts_with("G1 X") && l.contains(" E"))
                        .count()
                })
                .sum::<usize>()
        };
        j.process.insert(
            "extra_perimeters_on_overhangs".into(),
            Value::String("1".into()),
        );
        let curves = count(&j, "Overhang wall");
        let strands = count(&j, "Bridge");
        j.process.insert(
            "extra_perimeters_on_overhangs".into(),
            Value::String("0".into()),
        );
        let curves_off = count(&j, "Overhang wall");
        let strands_off = count(&j, "Bridge");
        assert!(curves > curves_off + 10, "{curves} vs {curves_off}");
        assert!(strands < strands_off, "{strands} vs {strands_off}");
    }

    /// A box from (x0, y0, z0) to (x1, y1, z1), mm.
    fn slab(x0: f32, y0: f32, z0: f32, x1: f32, y1: f32, z1: f32) -> brixell_mesh::Mesh {
        // `cube` spans [x, x + s] here: a unit cube from the origin.
        let mut m = cube(0.0, 0.0, 1.0, 1.0);
        m.vertices.iter_mut().for_each(|v| {
            v.x = x0 + v.x * (x1 - x0);
            v.y = y0 + v.y * (y1 - y0);
            v.z = z0 + v.z * (z1 - z0);
        });
        m
    }

    fn joined(parts: Vec<brixell_mesh::Mesh>) -> brixell_mesh::Mesh {
        let mut out = brixell_mesh::Mesh::default();
        for part in parts {
            let base = out.vertices.len() as u32;
            out.vertices.extend(part.vertices);
            out.triangles
                .extend(part.triangles.iter().map(|t| t.map(|i| i + base)));
        }
        out
    }

    fn one_part(mesh: brixell_mesh::Mesh, dir: &std::path::Path, supportless: bool) -> SliceJob {
        let mut j = job(
            vec![PlacedObject {
                name: "peça".into(),
                mesh,
                filament: 1,
                extras: Default::default(),
            }],
            dir.to_owned(),
        );
        j.process
            .insert("enable_support".into(), Value::String("1".into()));
        j.process.insert(
            "brixell_supportless".into(),
            Value::String(if supportless { "1" } else { "0" }.into()),
        );
        j
    }

    /// Extruding moves of one kind, as (x, y, feed) per move, per block.
    fn blocks(text: &str, kind: &str) -> Vec<Vec<(f64, f64, f64)>> {
        let num = |l: &str, k: char| {
            l.split_whitespace()
                .find_map(|w| w.strip_prefix(k).and_then(|v| v.parse::<f64>().ok()))
        };
        let mut feed = 0.0;
        let mut out = Vec::new();
        let mut current: Option<Vec<(f64, f64, f64)>> = None;
        for l in text.lines() {
            if let Some(t) = l.strip_prefix(";TYPE:") {
                out.extend(current.take());
                current = t.starts_with(kind).then(Vec::new);
            }
            if l.starts_with("G1") {
                if let Some(f) = num(l, 'F') {
                    feed = f;
                }
                if let (Some(c), Some(x), Some(y), true) =
                    (current.as_mut(), num(l, 'X'), num(l, 'Y'), l.contains(" E"))
                {
                    c.push((x, y, feed));
                }
            }
        }
        out.extend(current);
        out.retain(|b| !b.is_empty());
        out
    }

    #[test]
    fn without_supports_a_shelf_grows_as_waves_before_its_walls() {
        let dir = tempfile::tempdir().unwrap();
        // A post with a shelf 12 mm out of one side.
        let mesh = joined(vec![
            slab(110.0, 110.0, 0.0, 120.0, 120.0, 8.0),
            slab(110.0, 110.0, 6.0, 132.0, 120.0, 8.0),
        ]);
        let (with_support, _) = run(&one_part(mesh.clone(), dir.path(), false));
        assert!(with_support.contains(";TYPE:Support"));
        let (text, _) = run(&one_part(mesh, dir.path(), true));
        assert!(!text.contains(";TYPE:Support"), "supports were left on");
        assert!(!text.contains("supportless floating starts"));
        // The first layer of the shelf: arcs come before its walls.
        let layer = text
            .split(";LAYER_CHANGE")
            .find(|l| l.contains(";TYPE:Overhang wall"))
            .expect("arcs");
        let arcs = layer.find(";TYPE:Overhang wall").unwrap();
        let walls = layer.find(";TYPE:Outer wall").unwrap();
        assert!(arcs < walls, "walls before the arcs");
        // Slow, and growing away from the post ring by ring (the later
        // blocks are walls over air).
        let arcs = blocks(layer, "Overhang wall");
        let moves = &arcs[0];
        assert!(
            moves
                .iter()
                .all(|m| m.2 <= 60.0 * supportless::WAVE_SPEED + 1e-6)
        );
        let reach: Vec<f64> = moves.iter().map(|m| m.0).collect();
        let mut far = 0.0f64;
        for x in reach {
            assert!(x > far - 1.0, "an arc at x={x} after one at {far}");
            far = far.max(x);
        }
        assert!(far - moves[0].0 > 10.0, "the arcs stop at x={far}");
    }

    #[test]
    fn without_supports_long_bridges_grow_waves_and_short_ones_stay() {
        let dir = tempfile::tempdir().unwrap();
        let span = |gap: f32| {
            joined(vec![
                slab(100.0, 110.0, 0.0, 105.0, 120.0, 6.0),
                slab(105.0 + gap, 110.0, 0.0, 110.0 + gap, 120.0, 6.0),
                slab(100.0, 110.0, 6.0, 110.0 + gap, 120.0, 8.0),
            ])
        };
        let (short, _) = run(&one_part(span(8.0), dir.path(), true));
        assert!(short.contains(";TYPE:Bridge"));
        let (long, _) = run(&one_part(span(40.0), dir.path(), true));
        assert!(!long.contains(";TYPE:Bridge"), "a 40 mm span left straight");
        assert!(long.contains(";TYPE:Overhang wall"));
        assert!(!long.contains(";TYPE:Support"));
    }

    #[test]
    fn without_supports_parts_that_start_in_air_are_named() {
        let dir = tempfile::tempdir().unwrap();
        // A block hanging 3 mm over another, touching nothing.
        let mesh = joined(vec![
            slab(110.0, 110.0, 0.0, 120.0, 120.0, 4.0),
            slab(130.0, 110.0, 7.0, 140.0, 120.0, 10.0),
        ]);
        let mut bare = one_part(mesh.clone(), dir.path(), true);
        bare.process.insert(
            "brixell_supportless_pillars".into(),
            Value::String("0".into()),
        );
        let (text, _) = run(&bare);
        assert!(!text.contains(";TYPE:Support"));
        let summary = brixell_core::gcode::summarize(&text);
        assert_eq!(
            summary.floating_starts.len(),
            1,
            "{:?}",
            summary.floating_starts
        );
        assert!((summary.floating_starts[0] - 7.2).abs() < 0.25);
        // The same with supports merely off: nobody asked for arcs, but it falls all the same.
        let mut off = one_part(mesh.clone(), dir.path(), false);
        off.process
            .insert("enable_support".into(), Value::String("0".into()));
        let (off, _) = run(&off);
        assert_eq!(
            brixell_core::gcode::summarize(&off).floating_starts.len(),
            1
        );
        let (plain, _) = run(&one_part(mesh.clone(), dir.path(), false));
        assert!(
            brixell_core::gcode::summarize(&plain)
                .floating_starts
                .is_empty()
        );
        // With pillars, a thin one holds the middle and the rest is waves.
        let (held, _) = run(&one_part(mesh.clone(), dir.path(), true));
        let summary = brixell_core::gcode::summarize(&held);
        assert!(summary.floating_starts.is_empty());
        assert_eq!(summary.pillars.len(), 1, "{:?}", summary.pillars);
        assert!(
            (3.0..8.0).contains(&summary.wave_reach.unwrap()),
            "{:?}",
            summary.wave_reach
        );
        let plastic = |text: &str| -> f64 {
            blocks(text, "Support")
                .iter()
                .flat_map(|b| b.windows(2))
                .map(|w| (w[0].0 - w[1].0).hypot(w[0].1 - w[1].1))
                .sum()
        };
        let full = plastic(&plain);
        let thin = plastic(&held);
        assert!(thin > 0.0 && thin < full * 0.5, "{thin} mm of {full} mm");
    }

    #[test]
    fn waves_go_round_a_hole_and_start_on_the_hold() {
        let dir = tempfile::tempdir().unwrap();
        // A post with a shelf out of it, and a hole 6 mm wide through it.
        let mesh = joined(vec![
            slab(110.0, 100.0, 0.0, 116.0, 120.0, 6.0),
            slab(110.0, 100.0, 6.0, 120.0, 120.0, 8.0),
            slab(126.0, 100.0, 6.0, 132.0, 120.0, 8.0),
            slab(120.0, 100.0, 6.0, 126.0, 107.0, 8.0),
            slab(120.0, 113.0, 6.0, 126.0, 120.0, 8.0),
        ]);
        let (text, _) = run(&one_part(mesh, dir.path(), true));
        let layer = text
            .split(";LAYER_CHANGE")
            .find(|l| l.contains(";TYPE:Overhang wall"))
            .expect("waves");
        let waves = blocks(layer, "Overhang wall").remove(0);
        // The first line lies on the post, not beside it.
        assert!(waves[0].0 < 116.0, "starts at x={}", waves[0].0);
        // All the shelf is reached, and no line crosses the hole.
        assert!(waves.iter().any(|m| m.0 > 130.0));
        assert!(
            !waves
                .iter()
                .any(|m| (120.1..125.9).contains(&m.0) && (107.1..112.9).contains(&m.1))
        );
    }

    #[test]
    fn support_goes_only_where_a_part_would_fall() {
        let dir = tempfile::tempdir().unwrap();
        let held = |mesh: brixell_mesh::Mesh| {
            let need = hold::support_need(std::slice::from_ref(&mesh), &[], 0.2, 30.0, 1.0).area;
            let (text, _) = run(&one_part(mesh, dir.path(), false));
            let has = text.contains(";TYPE:Support");
            assert_eq!(has, need > 0.0, "{need} mm² and support {has}");
            has
        };
        let gate = |gap: f32| {
            joined(vec![
                slab(100.0, 110.0, 0.0, 105.0, 120.0, 6.0),
                slab(105.0 + gap, 110.0, 0.0, 110.0 + gap, 120.0, 6.0),
                slab(100.0, 110.0, 6.0, 110.0 + gap, 120.0, 8.0),
            ])
        };
        // A plain box, a door frame, a lip of a millimetre.
        assert!(!held(slab(100.0, 100.0, 0.0, 120.0, 120.0, 6.0)));
        assert!(!held(gate(10.0)));
        // What is attached counts: a post holds a shelf up, a cut takes it away.
        let shelf = [
            slab(100.0, 100.0, 0.0, 105.0, 120.0, 8.0),
            slab(100.0, 100.0, 6.0, 125.0, 120.0, 8.0),
        ];
        let post = slab(115.0, 100.0, 0.0, 125.0, 120.0, 7.0);
        let need = |solids: &[_], cuts: &[_]| hold::support_need(solids, cuts, 0.2, 30.0, 1.0).area;
        assert!(need(&shelf, &[]) > 0.0);
        // The shelf is held on one side: it leans out, it does not float.
        let whole = hold::support_need(&shelf, &[], 0.2, 30.0, 1.0);
        assert_eq!((whole.places, whole.floating), (1, 0));
        let mut posted = shelf.to_vec();
        posted.push(post.clone());
        assert_eq!(need(&posted, &[]), 0.0);
        let cut = slab(114.0, 99.0, -1.0, 126.0, 121.0, 5.0);
        assert!(need(&posted, &[cut]) > 0.0);
        // Asked for under everything, the door frame gets it too.
        let mut all = one_part(gate(10.0), dir.path(), false);
        all.process.insert(
            "brixell_support_everything".into(),
            Value::String("1".into()),
        );
        assert!(run(&all).0.contains(";TYPE:Support"));
        assert!(!held(joined(vec![
            slab(100.0, 100.0, 0.0, 120.0, 120.0, 6.0),
            slab(99.0, 99.0, 6.0, 121.0, 121.0, 8.0),
        ])));
        // A 40 mm span, a shelf, a block in mid air.
        assert!(held(gate(40.0)));
        assert!(held(joined(vec![
            slab(110.0, 110.0, 0.0, 120.0, 120.0, 8.0),
            slab(110.0, 110.0, 6.0, 132.0, 120.0, 8.0),
        ])));
        assert!(held(joined(vec![
            slab(110.0, 110.0, 0.0, 120.0, 120.0, 4.0),
            slab(130.0, 110.0, 7.0, 140.0, 120.0, 10.0),
        ])));
    }

    /// Moves of the supports, as (x, y, z).
    fn support_moves(text: &str) -> Vec<(f64, f64, f64)> {
        text.split(";LAYER_CHANGE")
            .filter_map(|l| {
                let z = l.split_once(";Z:")?.1.lines().next()?.parse().ok()?;
                Some((l, z))
            })
            .flat_map(|(l, z): (_, f64)| {
                ["Support", "Support interface"]
                    .iter()
                    .flat_map(|k| blocks(l, k))
                    .flatten()
                    .map(move |m| (m.0, m.1, z))
                    .collect::<Vec<_>>()
            })
            .collect()
    }

    fn automatic(mesh: brixell_mesh::Mesh, dir: &std::path::Path) -> SliceJob {
        let mut j = one_part(mesh, dir, false);
        j.process
            .insert("brixell_support_auto".into(), Value::String("1".into()));
        j
    }

    /// A pyramid hanging by its square base at `top`, its tip at `tip`.
    fn hanging_point(x: f32, y: f32, half: f32, tip: f32, top: f32) -> brixell_mesh::Mesh {
        let mut m = slab(x - half, y - half, tip, x + half, y + half, top);
        for v in &mut m.vertices {
            if v.z == tip {
                v.x = x;
                v.y = y;
            }
        }
        m
    }

    #[test]
    fn what_holds_itself_asks_for_nothing_and_what_falls_says_so() {
        let need = |parts| hold::support_need(&[joined(parts)], &[], 0.2, 30.0, 0.7);
        // A 6 mm bridge in PETG with an edge that is not straight, next to a
        // wall that leans: only the edge has strands that end in the air.
        let mut bridge = vec![
            slab(100.0, 100.0, 0.0, 104.0, 108.0, 12.0),
            slab(110.0, 100.0, 0.0, 114.0, 108.0, 12.0),
            slab(104.0, 100.0, 10.0, 110.0, 107.0, 12.0),
        ];
        bridge.push(slab(106.0, 107.0, 10.0, 108.0, 108.0, 12.0));
        assert_eq!(need(bridge).places, 0);
        // A tongue a layer over the plate has nowhere to fall.
        let tongue = |z: f32| {
            vec![
                slab(100.0, 100.0, 0.0, 120.0, 104.0, 12.0),
                slab(108.0, 104.0, z, 112.0, 110.0, 12.0),
            ]
        };
        assert_eq!(need(tongue(0.2)).places, 0);
        // Higher up it does, and that is worth a warning; a short lip is not.
        assert_eq!(need(tongue(6.0)).serious, 1);
        let lip = need(vec![
            slab(100.0, 100.0, 0.0, 120.0, 104.0, 12.0),
            slab(108.0, 104.0, 6.0, 112.0, 105.9, 12.0),
        ]);
        assert_eq!((lip.places, lip.serious), (1, 0));
    }

    #[test]
    fn a_point_that_starts_in_the_air_is_held() {
        let dir = tempfile::tempdir().unwrap();
        // A post with an arm, and a spike hanging from the arm: steep enough
        // for its slope to ask for nothing.
        let spike = || {
            joined(vec![
                slab(100.0, 100.0, 0.0, 106.0, 106.0, 24.0),
                slab(100.0, 100.0, 20.0, 116.0, 106.0, 24.0),
                hanging_point(112.0, 103.0, 3.0, 6.0, 20.5),
            ])
        };
        let need = hold::support_need(&[spike()], &[], 0.2, 30.0, 1.0);
        assert!(need.floating >= 1, "{need:?}");
        for j in [
            automatic(spike(), dir.path()),
            one_part(spike(), dir.path(), false),
        ] {
            let under = support_moves(&run(&j).0)
                .into_iter()
                .filter(|m| (m.0 - 112.0).hypot(m.1 - 103.0) < 1.5 && (4.5..6.1).contains(&m.2))
                .count();
            assert!(under > 0, "nothing under the tip");
        }
        // The same spike cut short is a bump the arm carries.
        let bump = joined(vec![
            slab(100.0, 100.0, 0.0, 106.0, 106.0, 24.0),
            slab(112.0, 100.0, 0.0, 118.0, 106.0, 24.0),
            slab(100.0, 100.0, 20.0, 118.0, 106.0, 24.0),
            hanging_point(109.0, 103.0, 0.3, 19.5, 20.1),
        ]);
        let need = hold::support_need(&[bump], &[], 0.2, 30.0, 1.0);
        assert_eq!(need, hold::Need::default());
    }

    #[test]
    fn automatic_supports_stand_on_the_plate_when_they_can() {
        let dir = tempfile::tempdir().unwrap();
        // A mushroom on a foot that reaches almost as far as its cap.
        let mesh = || {
            joined(vec![
                slab(100.0, 100.0, 0.0, 130.0, 130.0, 3.0),
                slab(112.0, 112.0, 0.0, 118.0, 118.0, 32.0),
                slab(97.0, 97.0, 30.0, 133.0, 133.0, 33.0),
            ])
        };
        let on_the_foot = |j: &SliceJob| {
            support_moves(&run(j).0)
                .into_iter()
                .filter(|m| (3.0..3.7).contains(&m.2))
                .filter(|m| (100.0..130.0).contains(&m.0) && (100.0..130.0).contains(&m.1))
                .count()
        };
        let plain = on_the_foot(&one_part(mesh(), dir.path(), false));
        let auto = on_the_foot(&automatic(mesh(), dir.path()));
        assert!(plain > 20, "{plain} moves on the foot without it");
        // A trunk beside the foot may brush over its edge.
        assert!(auto * 20 < plain, "{auto} of {plain}");
    }

    #[test]
    fn automatic_supports_change_nothing_on_a_part_that_holds_itself() {
        let dir = tempfile::tempdir().unwrap();
        let arch = || {
            joined(vec![
                slab(100.0, 110.0, 0.0, 105.0, 120.0, 6.0),
                slab(115.0, 110.0, 0.0, 120.0, 120.0, 6.0),
                slab(100.0, 110.0, 6.0, 120.0, 120.0, 8.0),
            ])
        };
        let moves = |j: &SliceJob| -> Vec<String> {
            let text = run(j).0;
            let lines = text.lines().filter(|l| l.starts_with("G1 "));
            lines.map(str::to_owned).collect()
        };
        let mut off = one_part(arch(), dir.path(), false);
        off.process
            .insert("enable_support".into(), Value::String("0".into()));
        let auto = automatic(arch(), dir.path());
        assert_eq!(moves(&auto), moves(&off));
        // PETG droops over the same 12 mm that PLA crosses, and so asks for it.
        let wide = joined(vec![
            slab(100.0, 110.0, 0.0, 105.0, 120.0, 6.0),
            slab(117.0, 110.0, 0.0, 122.0, 120.0, 6.0),
            slab(100.0, 110.0, 6.0, 122.0, 120.0, 8.0),
        ]);
        for (material, held) in [("PLA", false), ("PETG", true)] {
            let mut j = automatic(wide.clone(), dir.path());
            j.filaments[0].insert("filament_type".into(), Value::from(vec![material]));
            let text = run(&j).0;
            assert_eq!(text.contains(";TYPE:Support"), held, "{material}");
            let one = std::slice::from_ref(&wide);
            let need = hold::support_need(one, &[], 0.2, 30.0, hold::stretch(material));
            assert_eq!(need.area > 0.0, held, "{material}");
        }
    }

    #[test]
    fn combined_infill_prints_every_few_layers_with_more_plastic() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_part(
            slab(100.0, 100.0, 0.0, 120.0, 120.0, 6.0),
            dir.path(),
            false,
        );
        j.process
            .insert("enable_support".into(), Value::String("0".into()));
        j.process
            .insert("layer_height".into(), Value::String("0.1".into()));
        let infill = |j: &SliceJob| {
            let (text, _) = run(j);
            let layers = text
                .split(";LAYER_CHANGE")
                .filter(|l| l.contains(";TYPE:Sparse infill"))
                .count();
            let e: f64 = text
                .split(";TYPE:")
                .filter(|b| b.starts_with("Sparse infill"))
                .flat_map(|b| b.lines())
                .filter_map(|l| {
                    l.strip_prefix("G1 ")?
                        .split_whitespace()
                        .find_map(|w| w.strip_prefix('E')?.parse::<f64>().ok())
                })
                .filter(|e| *e > 0.0)
                .sum();
            (layers, e)
        };
        let (plain_layers, plain_e) = infill(&j);
        j.process
            .insert("infill_combination".into(), Value::String("1".into()));
        let (layers, e) = infill(&j);
        assert!(
            layers * 3 < plain_layers,
            "{layers} of {plain_layers} layers"
        );
        // About the same plastic, in fewer passes.
        assert!((e / plain_e - 1.0).abs() < 0.25, "{e} vs {plain_e}");
    }

    #[test]
    fn travels_go_around_the_notch_of_a_u() {
        let dir = tempfile::tempdir().unwrap();
        let mut mesh = cube(100.0, 100.0, 5.0, 2.0);
        mesh.vertices
            .iter_mut()
            .for_each(|v| v.y = 100.0 + (v.y - 100.0) * 6.0);
        let mut right = mesh.clone();
        right.vertices.iter_mut().for_each(|v| v.x += 15.0);
        let mut bottom = cube(105.0, 100.0, 10.0, 2.0);
        bottom
            .vertices
            .iter_mut()
            .for_each(|v| v.y = 100.0 + (v.y - 100.0) / 2.0);
        for m in [right, bottom] {
            let base = mesh.vertices.len() as u32;
            mesh.vertices.extend(m.vertices);
            mesh.triangles
                .extend(m.triangles.iter().map(|t| t.map(|i| i + base)));
        }
        let mut j = job(
            vec![PlacedObject {
                name: "u".into(),
                mesh,
                filament: 1,
                extras: Default::default(),
            }],
            dir.path().to_owned(),
        );
        // Travels that jump across the notch between the arms.
        let jumps = |j: &SliceJob| {
            let text = run(j).0;
            let body = &text[text.find(";LAYER_CHANGE").unwrap()..];
            let (mut x, mut y) = (0.0f64, 0.0f64);
            let mut count = 0;
            // The last move leaves the plate, high above everything.
            let moves = body.lines().filter(|l| l.starts_with("G1 X"));
            for l in moves.filter(|l| !l.ends_with("away from the print")) {
                let get = |a: char| {
                    l.split_whitespace()
                        .find_map(|w| w.strip_prefix(a))
                        .and_then(|v| v.parse::<f64>().ok())
                };
                let (nx, ny) = (get('X').unwrap(), get('Y').unwrap());
                let travel = get('E').is_none();
                // Through the empty notch, well clear of its walls.
                let through = (1..50).any(|k| {
                    let t = f64::from(k) / 50.0;
                    let (px, py) = (x + (nx - x) * t, y + (ny - y) * t);
                    (105.6..114.4).contains(&px) && (105.6..129.4).contains(&py)
                });
                if travel && through {
                    count += 1;
                }
                (x, y) = (nx, ny);
            }
            count
        };
        assert!(jumps(&j) > 0, "the model has no jump to avoid");
        j.process
            .insert("reduce_crossing_wall".into(), Value::String("1".into()));
        assert_eq!(jumps(&j), 0);
        j.process.insert(
            "max_travel_detour_distance".into(),
            Value::String("2".into()),
        );
        assert!(jumps(&j) > 0, "a short limit keeps the straight travels");
    }

    #[test]
    fn objects_print_in_list_order_when_asked() {
        let dir = tempfile::tempdir().unwrap();
        // The second object sits where the nozzle starts, the first far off.
        let mut j = job(
            vec![
                PlacedObject {
                    name: "longe".into(),
                    mesh: cube(200.0, 200.0, 10.0, 2.0),
                    filament: 1,
                    extras: Default::default(),
                },
                PlacedObject {
                    name: "perto".into(),
                    mesh: cube(20.0, 20.0, 10.0, 2.0),
                    filament: 1,
                    extras: Default::default(),
                },
            ],
            dir.path().to_owned(),
        );
        let first_x = |j: &SliceJob| -> f64 {
            let text = run(j).0;
            let wall = text.find(";TYPE:Outer wall").unwrap();
            text[wall..]
                .lines()
                .find_map(|l| {
                    l.strip_prefix("G1 X")
                        .and_then(|r| r.split_whitespace().next())
                        .and_then(|x| x.parse().ok())
                })
                .unwrap()
        };
        assert!(first_x(&j) < 100.0);
        j.process
            .insert("print_order".into(), Value::String("as_obj_list".into()));
        assert!(first_x(&j) > 100.0);
    }

    #[test]
    fn a_filament_change_at_a_height_switches_slot() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        j.filaments.push(j.filaments[0].clone());
        j.plate.color_changes = vec![(10.0, 2)];
        let (text, _) = BrixellEngine::new()
            .slice_to_string(&j, &CancelToken::default())
            .unwrap();
        let summary = brixell_core::gcode::summarize(&text);
        assert_eq!(summary.filament_changes, 1, "one change, at 10 mm");
        let at = text.find(";Z:10\n").expect("layer at 10 mm");
        let next = text[at..].find(";LAYER_CHANGE").unwrap() + at;
        let before = text.find(";Z:9.8\n").unwrap();
        assert!(text[before..at].lines().all(|l| l.trim() != "T1"));
        assert!(
            text[at..next].lines().any(|l| l.trim() == "T1"),
            "changes on the 10 mm layer"
        );
    }

    #[test]
    fn swaps_by_hand_pause_instead_of_calling_the_filament_changer() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        let mut hotter = j.filaments[0].clone();
        for key in ["nozzle_temperature", "nozzle_temperature_initial_layer"] {
            hotter.insert(key.into(), Value::Array(vec![Value::String("251".into())]));
        }
        j.filaments.push(hotter);
        j.plate.color_changes = vec![(10.0, 2)];
        j.plate.manual_changes = true;
        let (text, _) = BrixellEngine::new()
            .slice_to_string(&j, &CancelToken::default())
            .unwrap();
        let tool = |l: &str| l.strip_prefix('T').is_some_and(|n| n.parse::<u8>().is_ok());
        assert!(!text.lines().any(tool), "no tool command at all");
        assert!(!text.contains(";TYPE:Prime tower"));
        assert!(!text.contains("FLUSH_START"));
        let lines: Vec<&str> = text.lines().collect();
        let stop = lines.iter().position(|l| *l == "M600").expect("a stop");
        assert_eq!(lines.iter().filter(|l| **l == "M600").count(), 1);
        assert_eq!(lines[stop - 1], "M104 S251", "hot enough to load");
        assert_eq!(lines[stop + 1], "M109 S251", "waits before going on");
        let summary = brixell_core::gcode::summarize(&text);
        assert_eq!(summary.filament_changes, 1);
        let swap = &summary.swaps[0];
        assert_eq!((swap.from, swap.to, swap.z), (1, 2, 10.0));
        assert!(swap.seconds > 0 && swap.seconds < summary.print_seconds);
        assert!(summary.grams_per_filament.iter().all(|&g| g > 0.0));
        assert_eq!(summary.purge_grams, 0.0);
    }

    #[test]
    fn one_object_at_a_time_by_hand_needs_one_swap_per_colour() {
        let dir = tempfile::tempdir().unwrap();
        let cubes = [1u8, 2].map(|f| PlacedObject {
            name: format!("cubo {f}"),
            mesh: cube(f64::from(f) as f32 * 100.0 - 50.0, 100.0, 10.0, 10.0),
            filament: f,
            extras: Default::default(),
        });
        let mut j = job(cubes.to_vec(), dir.path().to_owned());
        j.filaments.push(j.filaments[0].clone());
        j.plate.manual_changes = true;
        let swaps = |j: &SliceJob| {
            let (text, _) = BrixellEngine::new()
                .slice_to_string(j, &CancelToken::default())
                .unwrap();
            brixell_core::gcode::summarize(&text).swaps
        };
        let layers = swaps(&j);
        assert!(layers.len() > 40, "one per layer: {}", layers.len());
        j.process
            .insert("print_sequence".into(), Value::String("by object".into()));
        assert_eq!(swaps(&j).len(), 1);
    }

    /// Changes of filament, and how far the nozzle ever moved below plastic
    /// already laid within 2 mm of it, or below any plastic on the plate.
    fn nozzle_check(text: &str) -> (usize, f64, f64) {
        let (mut x, mut y, mut z) = (0.0f64, 0.0f64, 0.0f64);
        let mut laid: std::collections::HashMap<(i64, i64), f64> = Default::default();
        let (mut changes, mut near, mut any, mut top) = (0, 0.0f64, 0.0f64, 0.0f64);
        let body = text.split_once(";LAYER_CHANGE").unwrap().1;
        for l in body.lines() {
            if l == "T0" || l == "T1" || l == "T2" {
                changes += 1;
                assert!(z >= top - 1e-6, "changes at {z}, below {top}");
            }
            let Some(words) = l.strip_prefix("G1 ") else {
                continue;
            };
            let word = |c: char| {
                words
                    .split_whitespace()
                    .find_map(|w| w.strip_prefix(c)?.parse::<f64>().ok())
            };
            let to = (
                word('X').unwrap_or(x),
                word('Y').unwrap_or(y),
                word('Z').unwrap_or(z),
            );
            let steps = ((to.0 - x).hypot(to.1 - y) / 0.5).ceil().max(1.0) as i64;
            let low = z.min(to.2);
            for k in 0..=steps {
                let t = k as f64 / steps as f64;
                let at = (
                    (x + (to.0 - x) * t).round() as i64,
                    (y + (to.1 - y) * t).round() as i64,
                );
                for dx in -2..=2 {
                    for dy in -2..=2 {
                        if let Some(h) = laid.get(&(at.0 + dx, at.1 + dy)) {
                            near = near.max(h - low);
                        }
                    }
                }
                if word('E').is_some_and(|e| e > 0.0) {
                    let cell = laid.entry(at).or_insert(0.0);
                    *cell = cell.max(to.2);
                    top = top.max(to.2);
                }
            }
            any = any.max(top - low);
            (x, y, z) = to;
        }
        (changes, near, any)
    }

    #[test]
    fn colour_blocks_change_filament_a_few_times_and_hit_nothing() {
        let dir = tempfile::tempdir().unwrap();
        // Gaps of 8 mm between them.
        let parts = |gap: f32| {
            [(1u8, 12.0f32), (2, 9.0), (3, 12.0)].map(|(f, h)| PlacedObject {
                name: format!("cubo {f}"),
                mesh: cube(100.0 + (f32::from(f) - 1.0) * (10.0 + gap), 100.0, 10.0, h),
                filament: f,
                extras: Default::default(),
            })
        };
        let mut j = job(parts(8.0).to_vec(), dir.path().to_owned());
        j.filaments = vec![j.filaments[0].clone(); 3];
        let by_layer = run(&j);
        let (many, near, any) = nozzle_check(&by_layer.0);
        assert!(
            many > 90 && near < 0.01 && any < 0.01,
            "{many} {near} {any}"
        );
        j.process
            .insert("brixell_color_blocks".into(), Value::String("1".into()));
        let blocks = run(&j);
        let (few, near, any) = nozzle_check(&blocks.0);
        assert!(few <= 9, "{few} changes");
        let layers = |text: &str| brixell_core::gcode::summarize(text).layer_count;
        assert_eq!(layers(&blocks.0), layers(&by_layer.0));
        assert!(near < 0.01, "touches a part by {near}");
        assert!(any > 2.0 && any <= 3.01, "neighbours stand {any} mm higher");
        assert!(blocks.1.grams < by_layer.1.grams * 0.5);
        assert!(!blocks.0.contains(";TYPE:Prime tower"));

        // A part of two colours shares its changes layer by layer, first.
        let mut painted = j.clone();
        painted.objects[1].extras.paint.colors = vec![(4, 1), (5, 1)];
        let (changes, near, any) = nozzle_check(&run(&painted).0);
        assert!(changes > 40 && changes < 60, "{changes}");
        assert!(near < 0.01 && any <= 3.01, "{near} {any}");

        // Too close for the nozzle to pass: as if it were off.
        let mut tight = j.clone();
        tight.objects = parts(3.0).to_vec();
        let on = run(&tight).0;
        tight.process.remove("brixell_color_blocks");
        let said = |text: &str| brixell_core::gcode::summarize(text).color_blocks;
        assert_eq!(said(&on).as_deref(), Some("near"));
        assert_eq!(run(&tight).0, on.replace("; color blocks = near\n", ""));
        assert_eq!(said(&blocks.0).as_deref(), Some("used"));
        assert_eq!(said(&by_layer.0), None);
        let mut alone = painted.clone();
        alone.objects = vec![painted.objects[1].clone()];
        assert_eq!(said(&run(&alone).0).as_deref(), Some("single"));

        // Supports belong to the whole plate, so they need every layer whole;
        // turned on without anything to hold, they change nothing.
        j.process
            .insert("enable_support".into(), Value::String("1".into()));
        assert_eq!(nozzle_check(&run(&j).0).0, few);
        j.objects.push(PlacedObject {
            name: "mesa".into(),
            mesh: {
                let mut m = cube(150.0, 150.0, 4.0, 8.0);
                let top = lifted(cube(142.0, 142.0, 20.0, 2.0), 8.0);
                let n = m.vertices.len() as u32;
                m.vertices.extend(top.vertices);
                m.triangles
                    .extend(top.triangles.iter().map(|t| t.map(|i| i + n)));
                m
            },
            filament: 1,
            extras: Default::default(),
        });
        let held = run(&j).0;
        assert!(held.contains(";TYPE:Support"));
        assert!(nozzle_check(&held).0 > 90);
    }

    #[test]
    fn a_finished_top_is_not_scratched() {
        let dir = tempfile::tempdir().unwrap();
        // A cap with a post on it, so the top's lines come in several groups.
        let mut post = cube(130.0, 130.0, 8.0, 14.0);
        let mut base = cube(130.0, 130.0, 30.0, 10.0);
        base.triangles.append(&mut post.triangles);
        let part = PlacedObject {
            name: "tampa".into(),
            mesh: base,
            filament: 1,
            extras: Default::default(),
        };
        let text = run(&job(vec![part], dir.path().to_owned())).0;
        let (mut role, mut retracted, mut at) = ("", false, (0.0_f64, 0.0_f64));
        let mut lines = 0;
        for l in text.lines() {
            if let Some(r) = l.strip_prefix(";TYPE:") {
                role = r;
            }
            let Some(l) = l.strip_prefix("G1 ") else {
                continue;
            };
            let get = |k: char| {
                l.split(' ')
                    .find_map(|w| w.strip_prefix(k)?.parse::<f64>().ok())
            };
            let to = (get('X').unwrap_or(at.0), get('Y').unwrap_or(at.1));
            let far = (to.0 - at.0).hypot(to.1 - at.1) > 2.0;
            match get('E') {
                Some(e) => retracted = e < 0.0,
                None if role == "Top surface" && far => assert!(retracted, "{l}"),
                None => {}
            }
            lines += usize::from(role == "Top surface");
            at = to;
        }
        assert!(lines > 50);
    }

    #[test]
    fn the_nozzle_ends_away_from_the_part() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = job(
            vec![PlacedObject {
                name: "cubo".into(),
                mesh: cube(100.0, 120.0, 20.0, 10.0),
                filament: 1,
                extras: Default::default(),
            }],
            dir.path().to_owned(),
        );
        let away = "; away from the print";
        let text = run(&j).0;
        let end = text.lines().find(|l| l.ends_with(away)).unwrap();
        assert!(end.starts_with("G1 X255.000 Y"), "{end}");
        // The printer's own end code already goes somewhere.
        j.machine.insert(
            "machine_end_gcode".into(),
            Value::String("G1 X5 Y200 F9000\nM84".into()),
        );
        assert!(!run(&j).0.contains(away));
    }

    /// Two cubes in two colours, primed in `place`.
    fn primed(dir: &std::path::Path, place: &str, height: f32) -> SliceJob {
        let cubes = [1u8, 2].map(|f| PlacedObject {
            name: format!("cubo {f}"),
            mesh: cube(60.0 + f32::from(f) * 40.0, 120.0, 20.0, height),
            filament: f,
            extras: Default::default(),
        });
        let mut j = job(cubes.to_vec(), dir.to_owned());
        j.filaments.push(j.filaments[0].clone());
        j.process
            .insert("brixell_prime_in".into(), Value::String(place.into()));
        j
    }

    #[test]
    fn a_brix_primes_every_colour_for_less_than_the_tower() {
        let dir = tempfile::tempdir().unwrap();
        let tower = run(&primed(dir.path(), "tower", 20.0));
        let (text, stats) = run(&primed(dir.path(), "brix", 20.0));
        assert!(text.contains("; prime figure = printed"));
        assert!(!text.contains(";TYPE:Prime tower"));
        assert!(stats.grams < tower.1.grams - 1.5);
        let (changes, near, any) = nozzle_check(&text);
        assert_eq!(changes, nozzle_check(&tower.0).0, "he adds no change");
        assert!(near < 0.01 && any < 0.01);
        // After every change he is what prints first.
        let mut after_change = false;
        for l in text.split_once(";LAYER_CHANGE").unwrap().1.lines() {
            if l == "T0" || l == "T1" {
                after_change = true;
            } else if let Some(name) = l.strip_prefix("EXCLUDE_OBJECT_START NAME=")
                && std::mem::take(&mut after_change)
            {
                assert!(name.starts_with("Brix"), "{name}");
            }
        }
        // No support, even when the plate asks for it.
        let mut held = primed(dir.path(), "brix", 20.0);
        held.process
            .insert("enable_support".into(), Value::String("1".into()));
        assert!(!run(&held).0.contains(";TYPE:Support"));
    }

    #[test]
    fn no_brix_where_he_does_not_fit_or_pay_off() {
        let dir = tempfile::tempdir().unwrap();
        let tall = run(&primed(dir.path(), "brix", 90.0)).0;
        assert!(tall.contains("; prime figure = too tall"));
        let mut full = primed(dir.path(), "brix", 20.0);
        full.objects[0].mesh = cube(8.0, 8.0, 240.0, 20.0);
        full.objects.truncate(1);
        full.objects[0].extras.paint.colors = vec![(4, 2), (5, 2)];
        assert!(run(&full).0.contains("; prime figure = no room"));
        // A lone painted part has no turns to take: he still helps.
        for mode in [
            ("print_sequence", "by object"),
            ("brixell_color_blocks", "1"),
        ] {
            let mut lone = primed(dir.path(), "brix", 20.0);
            lone.objects.truncate(1);
            lone.objects[0].extras.paint.colors = vec![(4, 2), (5, 2)];
            lone.process
                .insert(mode.0.into(), Value::String(mode.1.into()));
            let text = run(&lone).0;
            assert!(text.contains("; prime figure = printed"), "{mode:?}");
            assert!(nozzle_check(&text).0 > 50);
        }
        // One colour needs no priming at all.
        let mut one = primed(dir.path(), "brix", 20.0);
        one.objects.truncate(1);
        assert!(!run(&one).0.contains("prime figure"));
    }

    #[test]
    fn hidden_lines_prime_and_the_tower_shrinks() {
        let dir = tempfile::tempdir().unwrap();
        let grams = |place| run(&primed(dir.path(), place, 20.0)).1.grams;
        assert!(grams("inside") < grams("tower") - 1.0);
        // Nothing gets lost: without a tower the parts weigh the same.
        let bare = |place| {
            let mut j = primed(dir.path(), place, 20.0);
            j.process
                .insert("enable_prime_tower".into(), Value::String("0".into()));
            run(&j).1.grams
        };
        assert!((bare("inside") - bare("tower")).abs() < 0.01);
    }

    #[test]
    fn one_object_at_a_time_prints_several_colours() {
        let dir = tempfile::tempdir().unwrap();
        let cubes = [1u8, 2].map(|f| PlacedObject {
            name: format!("cubo {f}"),
            mesh: cube(f32::from(f) * 100.0 - 50.0, 100.0, 10.0, 10.0),
            filament: f,
            extras: Default::default(),
        });
        let mut j = job(cubes.to_vec(), dir.path().to_owned());
        j.filaments.push(j.filaments[0].clone());
        j.process
            .insert("print_sequence".into(), Value::String("by object".into()));
        let (changes, near, _) = nozzle_check(&run(&j).0);
        assert_eq!(changes, 1);
        assert!(near < 0.01);
    }

    fn lifted(mut m: brixell_mesh::Mesh, dz: f32) -> brixell_mesh::Mesh {
        for v in &mut m.vertices {
            v.z += dz;
        }
        m
    }

    fn volume(
        kind: brixell_core::engine::VolumeKind,
        mesh: brixell_mesh::Mesh,
    ) -> brixell_core::engine::Volume {
        brixell_core::engine::Volume {
            kind,
            mesh,
            settings: Default::default(),
            filament: 0,
        }
    }

    fn run(j: &SliceJob) -> (String, Stats) {
        BrixellEngine::new()
            .slice_to_string(j, &CancelToken::default())
            .unwrap()
    }

    /// What a printer still does when it leaves a part out: the lines between
    /// its marks are gone.
    fn without(text: &str, from: &str, to: &str) -> String {
        let mut inside = false;
        let mut left = String::new();
        for l in text.lines() {
            inside |= l == from;
            if !inside {
                left.push_str(l);
                left.push('\n');
            }
            inside &= l != to;
        }
        left
    }

    /// Every line starts with the filament pushed: nothing pulled twice,
    /// nothing pushed twice.
    fn filament_stays_even(text: &str) {
        let body = text.split_once(";LAYER_CHANGE").unwrap().1;
        let mut back = 0.0f64;
        for l in body.lines().take_while(|l| !l.contains("filament used")) {
            let e = l
                .split(' ')
                .find_map(|w| w.strip_prefix('E'))
                .and_then(|e| e.parse::<f64>().ok());
            let Some(e) = e.filter(|_| l.starts_with("G1 ")) else {
                continue;
            };
            let moves = l.contains(" X");
            if e < 0.0 || !moves {
                back -= e;
                assert!(back > -1e-3, "pushed twice at `{l}`");
            } else {
                assert!(back.abs() < 1e-3, "prints {back} mm short at `{l}`");
            }
        }
    }

    fn two_cubes(dir: &std::path::Path) -> SliceJob {
        let mut j = one_cube(dir);
        j.objects[0].name = "peça".into();
        let mut b = j.objects[0].clone();
        b.name = "tampa".into();
        b.mesh = cube(160.0, 120.0, 20.0, 12.0);
        j.objects.push(b);
        j
    }

    #[test]
    fn a_part_left_out_does_not_harm_the_others() {
        let dir = tempfile::tempdir().unwrap();
        let (text, _) = run(&two_cubes(dir.path()));
        filament_stays_even(&text);
        for (gone, x) in [("pe_a_id_0", 120.0..140.0), ("tampa_id_1", 160.0..180.0)] {
            let left = without(
                &text,
                &format!("EXCLUDE_OBJECT_START NAME={gone}"),
                &format!("EXCLUDE_OBJECT_END NAME={gone}"),
            );
            filament_stays_even(&left);
            for l in left
                .lines()
                .filter(|l| l.contains(" E") && l.starts_with("G1 X"))
            {
                let at: f64 = l[4..].split(' ').next().unwrap().parse().unwrap();
                assert!(!x.contains(&at), "{gone} still gets `{l}`");
            }
        }
        let parts = brixell_core::gcode::printed_parts(text.as_bytes());
        assert_eq!(parts.len(), 2);
        assert_eq!((parts[0].id, parts[0].name.as_str()), (1, "peça"));
        assert_eq!(parts[1].label, "tampa_id_1");
        assert!(parts[1].outline.iter().all(|p| p[0] > 159.0));
        assert!(text.is_ascii());
        // One part alone cannot be left out.
        let (one, _) = run(&one_cube(dir.path()));
        assert!(brixell_core::gcode::printed_parts(one.as_bytes()).is_empty());
    }

    #[test]
    fn a_support_goes_with_the_part_it_holds() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = two_cubes(dir.path());
        // A roof far from the plate over nothing, on the first part only.
        let mut roof = cube(105.0, 120.0, 20.0, 4.0);
        for v in &mut roof.vertices {
            v.z += 16.0;
        }
        j.objects[0]
            .extras
            .volumes
            .push(volume(brixell_core::engine::VolumeKind::Part, roof));
        for (k, v) in [("enable_support", "1"), ("support_type", "normal(auto)")] {
            j.process.insert(k.into(), Value::String(v.into()));
        }
        let (text, _) = run(&j);
        assert!(text.contains(";TYPE:Support"));
        let left = without(
            &text,
            "EXCLUDE_OBJECT_START NAME=pe_a_id_0",
            "EXCLUDE_OBJECT_END NAME=pe_a_id_0",
        );
        assert!(!left.contains(";TYPE:Support"));
        let other = without(
            &text,
            "EXCLUDE_OBJECT_START NAME=tampa_id_1",
            "EXCLUDE_OBJECT_END NAME=tampa_id_1",
        );
        assert!(other.contains(";TYPE:Support"));
    }

    fn sparse_lines(text: &str) -> usize {
        text.matches(";TYPE:Sparse infill").count()
    }

    #[test]
    fn a_negative_part_carves_the_object() {
        use brixell_core::engine::VolumeKind;
        let dir = tempfile::tempdir().unwrap();
        let plain = run(&one_cube(dir.path())).1;
        let mut j = one_cube(dir.path());
        j.objects[0]
            .extras
            .volumes
            .push(volume(VolumeKind::Negative, cube(125.0, 125.0, 10.0, 30.0)));
        let (text, holed) = run(&j);
        assert!((holed.filament_mm - plain.filament_mm).abs() > 10.0);
        // Nothing prints in the middle of the hole.
        let inside = text.lines().filter(|l| l.starts_with("G1 X") && l.contains(" E")).any(|l| {
            let num = |k: char| {
                l.split_whitespace()
                    .find_map(|w| w.strip_prefix(k))
                    .and_then(|v| v.parse::<f64>().ok())
            };
            matches!((num('X'), num('Y')), (Some(x), Some(y)) if (127.0..133.0).contains(&x) && (127.0..133.0).contains(&y))
        });
        assert!(!inside);
    }

    #[test]
    fn an_added_part_prints_and_can_be_taller() {
        use brixell_core::engine::VolumeKind;
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        j.objects[0]
            .extras
            .volumes
            .push(volume(VolumeKind::Part, cube(150.0, 120.0, 10.0, 30.0)));
        let (text, stats) = run(&j);
        assert_eq!(stats.layers, 150, "up to the 30 mm part");
        assert!(text.contains(";Z:30\n"));
    }

    #[test]
    fn an_object_prints_with_its_own_settings() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        assert!(sparse_lines(&run(&j).0) > 0);
        j.objects[0]
            .extras
            .settings
            .insert("sparse_infill_density".into(), Value::String("0%".into()));
        let (text, _) = run(&j);
        assert_eq!(sparse_lines(&text), 0);
        assert!(text.contains(";TYPE:Outer wall"));
    }

    #[test]
    fn a_height_range_changes_only_its_band() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        let mut settings = serde_json::Map::new();
        settings.insert("sparse_infill_density".into(), Value::String("0%".into()));
        j.objects[0]
            .extras
            .ranges
            .push(brixell_core::engine::HeightRange {
                from_z: 0.0,
                to_z: 10.0,
                settings,
            });
        let (text, _) = run(&j);
        let at = text.find(";Z:10.2\n").expect("layer above the band");
        assert!(
            sparse_lines(&text[..at]) <= 2,
            "no infill in the band but its skins"
        );
        assert!(sparse_lines(&text[at..]) > 10);
    }

    #[test]
    fn a_modifier_changes_the_infill_inside_it() {
        use brixell_core::engine::VolumeKind;
        let dir = tempfile::tempdir().unwrap();
        let plain = run(&one_cube(dir.path()));
        let mut j = one_cube(dir.path());
        let mut m = volume(VolumeKind::Modifier, cube(110.0, 110.0, 20.0, 30.0));
        m.settings
            .insert("sparse_infill_density".into(), Value::String("100%".into()));
        j.objects[0].extras.volumes.push(m);
        let (text, stats) = run(&j);
        assert!(
            stats.filament_mm > plain.1.filament_mm * 1.2,
            "denser where the modifier is"
        );
        assert!(sparse_lines(&text) > 0, "the rest keeps its sparse infill");
    }

    #[test]
    fn more_walls_in_a_modifier_leave_no_gap() {
        use brixell_core::engine::VolumeKind;
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        let mut m = volume(VolumeKind::Modifier, cube(90.0, 90.0, 40.0, 30.0));
        m.settings
            .insert("sparse_infill_density".into(), Value::String("100%".into()));
        j.objects[0].extras.volumes.push(m);
        let dense = run(&j).1.filament_mm;
        j.objects[0].extras.volumes[0]
            .settings
            .insert("wall_loops".into(), Value::String("6".into()));
        // The walls are the part's: the fill still reaches them.
        assert!((run(&j).1.filament_mm - dense).abs() < 0.01);
    }

    #[test]
    fn support_volumes_add_and_remove_support() {
        use brixell_core::engine::VolumeKind;
        let dir = tempfile::tempdir().unwrap();
        // A post with a wide plate on top: the plate hangs over air.
        let mut j = job(
            vec![PlacedObject {
                name: "mesa".into(),
                mesh: cube(135.0, 135.0, 6.0, 20.0),
                filament: 1,
                extras: Default::default(),
            }],
            dir.path().to_owned(),
        );
        j.objects[0].extras.volumes.push(volume(
            VolumeKind::Part,
            lifted(cube(125.0, 125.0, 26.0, 4.0), 20.0),
        ));
        assert!(!run(&j).0.contains(";TYPE:Support"), "supports are off");
        let mut enforced = j.clone();
        enforced.objects[0].extras.volumes.push(volume(
            VolumeKind::SupportEnforcer,
            cube(120.0, 120.0, 40.0, 30.0),
        ));
        assert!(run(&enforced).0.contains(";TYPE:Support"));

        let mut blocked = j.clone();
        blocked
            .process
            .insert("enable_support".into(), Value::String("1".into()));
        assert!(run(&blocked).0.contains(";TYPE:Support"));
        blocked.objects[0].extras.volumes.push(volume(
            VolumeKind::SupportBlocker,
            cube(120.0, 120.0, 40.0, 30.0),
        ));
        assert!(!run(&blocked).0.contains(";TYPE:Support"));
    }

    #[test]
    fn the_finest_of_two_variable_layer_heights_wins() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        j.objects[0].extras.layer_heights = vec![(0.0, 0.28), (20.0, 0.28)];
        let mut low = j.objects[0].clone();
        low.mesh = cube(50.0, 50.0, 10.0, 5.0);
        low.extras.layer_heights = vec![(0.0, 0.1), (5.0, 0.1)];
        j.objects.push(low);
        let (_, stats) = run(&j);
        // 5 mm at 0.1, then 15 mm at 0.28.
        assert!((98..=108).contains(&stats.layers), "{}", stats.layers);
    }

    #[test]
    fn a_part_next_to_a_variable_one_keeps_the_preset_height() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        // The 20 mm cube has no heights of its own.
        let mut low = j.objects[0].clone();
        low.mesh = cube(50.0, 50.0, 10.0, 5.0);
        low.extras.layer_heights = vec![(0.0, 0.28), (5.0, 0.28)];
        j.objects.push(low.clone());
        assert_eq!(run(&j).1.layers, 100, "never coarser than the preset");
        // Finer only up to where the low part ends.
        j.objects[1].extras.layer_heights = vec![(0.0, 0.1), (5.0, 0.1)];
        let layers = run(&j).1.layers;
        assert!((122..=126).contains(&layers), "{layers}");
    }

    #[test]
    fn follows_a_variable_layer_height() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        // Fine at the bottom, coarse from 10 mm up.
        j.objects[0].extras.layer_heights =
            vec![(0.0, 0.1), (9.9, 0.1), (10.1, 0.28), (20.0, 0.28)];
        let (text, stats) = run(&j);
        assert!(stats.layers > 120 && stats.layers < 140, "{}", stats.layers);
        assert!(text.contains(";HEIGHT:0.1\n"));
        assert!(text.contains(";HEIGHT:0.28\n"));
    }

    #[test]
    fn attached_parts_print_in_a_filament_of_their_own() {
        use brixell_core::engine::VolumeKind;
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        j.filaments.push(j.filaments[0].clone());
        let b = j.objects[0].mesh.bounds().unwrap();
        let used = |j: &SliceJob| brixell_core::gcode::summarize(&run(j).0).grams_per_filament;
        let second = |g: &[f64]| g.get(1).copied().unwrap_or(0.0);
        let plain = used(&j);
        assert_eq!(second(&plain), 0.0);

        // A block that fills a corner of the cube and sticks out of it.
        let corner = lifted(cube(b.min.x, b.min.y, 10.0, 10.0), 2.0);
        for kind in [VolumeKind::Part, VolumeKind::Modifier] {
            let mut own = j.clone();
            own.objects[0]
                .extras
                .volumes
                .push(volume(kind, corner.clone()));
            assert_eq!(
                second(&used(&own)),
                0.0,
                "the object's filament until it has one"
            );
            own.objects[0].extras.volumes[0].filament = 2;
            let grams = used(&own);
            assert!(second(&grams) > 0.05, "{kind:?}: {grams:?}");
            assert!(grams[0] > second(&grams));
            // A filament that is not loaded is refused, not swapped for another.
            own.objects[0].extras.volumes[0].filament = 3;
            let refused = BrixellEngine::new().slice_to_string(&own, &CancelToken::default());
            assert!(refused.is_err());
        }

        // The last part wins where two overlap.
        let mut over = j.clone();
        for slot in [2, 1] {
            let mut v = volume(VolumeKind::Part, corner.clone());
            v.filament = slot;
            over.objects[0].extras.volumes.push(v);
        }
        assert_eq!(second(&used(&over)), 0.0);
    }

    #[test]
    fn prints_the_brim_ears_put_on_a_part() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        j.process
            .insert("brim_type".into(), Value::String("no_brim".into()));
        let brims = |text: &str| text.lines().filter(|l| *l == ";TYPE:Brim").count();
        assert_eq!(brims(&run(&j).0), 0);
        j.objects[0].extras.brim_ears = vec![brixell_core::engine::BrimEar {
            x: 120.0,
            y: 120.0,
            radius: 5.0,
        }];
        assert!(brims(&run(&j).0) > 0);
    }

    #[test]
    fn prints_painted_colours_painted_seams_and_painted_support() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        j.filaments.push(j.filaments[0].clone());
        // Triangles 4 and 5 are the side at y = 120.
        j.objects[0].extras.paint.colors = vec![(4, 2), (5, 2)];
        let (text, _) = run(&j);
        let summary = brixell_core::gcode::summarize(&text);
        assert!(
            summary.filament_changes > 50,
            "the side prints in slot 2 on every layer"
        );
        // A height range of its own keeps the colours.
        let mut ranged = j.clone();
        let mut settings = serde_json::Map::new();
        settings.insert("wall_loops".into(), Value::String("5".into()));
        ranged.objects[0].extras.ranges = vec![brixell_core::engine::HeightRange {
            from_z: 5.0,
            to_z: 10.0,
            settings,
        }];
        let (both, _) = run(&ranged);
        assert_ne!(both, text);
        assert_eq!(
            brixell_core::gcode::summarize(&both).filament_changes,
            summary.filament_changes
        );

        // Painted to print rough: only that side, and only from the second layer.
        let side = |text: &str| -> (usize, usize) {
            let (mut rough, mut flat) = (0, 0);
            let mut outer = false;
            for l in text.lines() {
                if let Some(kind) = l.strip_prefix(";TYPE:") {
                    outer = kind == "Outer wall";
                }
                let at = |axis| {
                    l.split_whitespace()
                        .find_map(|w| w.strip_prefix(axis))
                        .and_then(|v: &str| v.parse::<f64>().ok())
                };
                if outer
                    && l.starts_with("G1 ")
                    && let (Some(x), Some(y)) = (at('X'), at('Y'))
                {
                    if y < 121.0 && (121.0..139.0).contains(&x) {
                        rough += 1;
                    } else if y > 139.0 && (121.0..139.0).contains(&x) {
                        flat += 1;
                    }
                }
            }
            (rough, flat)
        };
        let mut fuzzy = one_cube(dir.path());
        let plain = side(&run(&fuzzy).0);
        fuzzy.objects[0].extras.paint.fuzzy = vec![4, 5];
        let painted = side(&run(&fuzzy).0);
        assert!(painted.0 > plain.0 + 1000, "{plain:?} {painted:?}");
        assert_eq!(painted.1, plain.1);

        let mut seam = one_cube(dir.path());
        seam.objects[0].extras.paint.seam_enforce = vec![4, 5];
        let (text, _) = run(&seam);
        // The outer wall starts on the painted side.
        let wall = text.find(";TYPE:Outer wall").unwrap();
        let first_move = text[wall..]
            .lines()
            .find(|l| l.starts_with("G1 X"))
            .unwrap();
        let y: f64 = first_move
            .split_whitespace()
            .find_map(|w| w.strip_prefix('Y'))
            .unwrap()
            .parse()
            .unwrap();
        assert!((y - 120.0).abs() < 1.0, "{first_move}");

        // A plate on a post; its underside (triangles 0 and 1) painted.
        let mut sup = job(
            vec![PlacedObject {
                name: "mesa".into(),
                mesh: lifted(cube(125.0, 125.0, 26.0, 4.0), 20.0),
                filament: 1,
                extras: Default::default(),
            }],
            dir.path().to_owned(),
        );
        sup.objects[0].extras.volumes.push(volume(
            brixell_core::engine::VolumeKind::Part,
            cube(135.0, 135.0, 6.0, 20.0),
        ));
        assert!(!run(&sup).0.contains(";TYPE:Support"), "supports are off");
        sup.objects[0].extras.paint.support_enforce = vec![0, 1];
        assert!(run(&sup).0.contains(";TYPE:Support"), "painted support");
        sup.process
            .insert("enable_support".into(), Value::String("1".into()));
        sup.objects[0].extras.paint.support_enforce.clear();
        sup.objects[0].extras.paint.support_block = vec![0, 1];
        assert!(!run(&sup).0.contains(";TYPE:Support"), "painted off");
    }

    #[test]
    fn feature_filaments_come_from_the_object_settings() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        j.filaments.push(j.filaments[0].clone());
        // The plate's value is overruled by the object's own filament.
        j.process
            .insert("wall_filament".into(), Value::String("2".into()));
        let changes = |j: &SliceJob| brixell_core::gcode::summarize(&run(j).0).filament_changes;
        assert_eq!(changes(&j), 0);
        for key in config::ROLE_FILAMENT_KEYS {
            let mut one = j.clone();
            one.objects[0]
                .extras
                .settings
                .insert(key.into(), Value::String("2".into()));
            assert!(changes(&one) >= 2, "{key}");
        }
    }

    #[test]
    fn the_tower_wall_goes_with_its_own_filament() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        for (x, f) in [(160.0, 2), (80.0, 3)] {
            j.objects.push(PlacedObject {
                name: format!("cubo {f}"),
                mesh: cube(x, 120.0, 10.0, 6.0),
                filament: f,
                extras: Default::default(),
            });
            j.filaments.push(j.filaments[0].clone());
        }
        let plain = run(&j).0;
        // One of them already went first after every change.
        let moved = ["1", "2", "3"].iter().filter(|f| {
            let mut own = j.clone();
            own.process
                .insert("wipe_tower_filament".into(), Value::String((**f).into()));
            run(&own).0 != plain
        });
        assert!(moved.count() >= 2);
    }

    #[test]
    fn painted_colours_reach_only_as_deep_as_asked() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        j.filaments.push(j.filaments[0].clone());
        j.objects[0].extras.paint.colors = vec![(4, 2), (5, 2)];
        let painted = |j: &SliceJob| {
            let (mut tool, mut n) = (0, 0.0);
            for l in run(j).0.lines() {
                match l {
                    "T0" => tool = 0,
                    "T1" => tool = 1,
                    _ if tool == 1 && l.starts_with("G1 ") => {
                        n += l
                            .split_whitespace()
                            .find_map(|w| w.strip_prefix('E'))
                            .and_then(|e| e.parse::<f64>().ok())
                            .filter(|e| *e > 0.0)
                            .unwrap_or(0.0);
                    }
                    _ => {}
                }
            }
            n
        };
        let all = painted(&j);
        j.process.insert(
            "mmu_segmented_region_max_width".into(),
            Value::String("1".into()),
        );
        let shallow = painted(&j);
        j.process.insert(
            "mmu_segmented_region_interlocking_depth".into(),
            Value::String("0.5".into()),
        );
        let locked = painted(&j);
        assert!(shallow < all * 0.9, "{shallow} vs {all}");
        assert!(locked > shallow, "{locked} vs {shallow}");
    }

    #[test]
    fn refuses_plate_settings_on_one_object() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        j.objects[0]
            .extras
            .settings
            .insert("layer_height".into(), Value::String("0.1".into()));
        let err = BrixellEngine::new()
            .slice_to_string(&j, &CancelToken::default())
            .unwrap_err();
        assert!(err.to_string().contains("layer_height"), "{err}");
    }

    #[test]
    fn a_raft_lifts_the_part() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        j.process
            .insert("raft_layers".into(), Value::String("3".into()));
        let (text, _) = BrixellEngine::new()
            .slice_to_string(&j, &CancelToken::default())
            .unwrap();
        let layers: Vec<&str> = text.split(";LAYER_CHANGE").skip(1).collect();
        for raft in &layers[..3] {
            assert!(
                raft.contains(";TYPE:Support") && !raft.contains("wall"),
                "raft layer"
            );
        }
        // The part starts on the fourth layer, over the raft and its gap.
        assert!(layers[3].contains(";TYPE:Outer wall"));
        assert!(
            layers[3].contains(";Z:0.9"),
            "0.6 raft + 0.1 gap + 0.2 layer"
        );
    }

    #[test]
    fn prints_one_object_after_another() {
        let dir = tempfile::tempdir().unwrap();
        let objects = |far: f32| {
            vec![
                PlacedObject {
                    name: "tall".into(),
                    mesh: cube(far, far, 10.0, 15.0),
                    filament: 1,
                    extras: Default::default(),
                },
                PlacedObject {
                    name: "low".into(),
                    mesh: cube(40.0, 40.0, 10.0, 5.0),
                    filament: 1,
                    extras: Default::default(),
                },
            ]
        };
        let mut j = job(objects(150.0), dir.path().to_owned());
        j.process
            .insert("print_sequence".into(), Value::String("by object".into()));
        let (text, _) = BrixellEngine::new()
            .slice_to_string(&j, &CancelToken::default())
            .unwrap();
        // The low one is printed whole first, then the head rises over it.
        let first_tall = text.find("EXCLUDE_OBJECT_START NAME=tall").unwrap();
        let last_low = text.rfind("EXCLUDE_OBJECT_START NAME=low").unwrap();
        assert!(last_low < first_tall);
        assert!(
            text[last_low..first_tall].contains("Z6"),
            "rises above the 5 mm part"
        );
        // Too close together: refused, so Orca can say why.
        let mut near = job(objects(55.0), dir.path().to_owned());
        near.process
            .insert("print_sequence".into(), Value::String("by object".into()));
        let refused = BrixellEngine::new().slice_to_string(&near, &CancelToken::default());
        assert!(
            matches!(&refused, Err(SliceError::Plate("tooCloseInTurns", parts)) if parts.contains("tall") && parts.contains("low")),
            "{refused:?}"
        );
    }

    #[test]
    fn each_part_brings_its_own_supports_when_printing_in_turns() {
        let dir = tempfile::tempdir().unwrap();
        // Two slabs in the air, far apart.
        let slab = |name: &str, at: f32, h: f32| PlacedObject {
            name: name.into(),
            mesh: lifted(cube(at, at, 20.0, 3.0), h),
            filament: 1,
            extras: Default::default(),
        };
        let post = |at: f32, h: f32| brixell_core::engine::Volume {
            kind: brixell_core::engine::VolumeKind::Part,
            mesh: cube(at, at, 4.0, h + 1.0),
            settings: Default::default(),
            filament: 0,
        };
        let mut objects = vec![slab("a", 30.0, 10.0), slab("b", 150.0, 8.0)];
        objects[0].extras.volumes.push(post(30.0, 10.0));
        objects[1].extras.volumes.push(post(150.0, 8.0));
        let mut j = job(objects, dir.path().to_owned());
        for (k, v) in [("print_sequence", "by object"), ("enable_support", "1")] {
            j.process.insert(k.into(), Value::String(v.into()));
        }
        let (text, _) = run(&j);
        // Where each support line starts, in order: all of one part's
        // supports come before any of the other's.
        let (mut support, mut sides) = (false, Vec::new());
        for l in text.lines() {
            if let Some(t) = l.strip_prefix(";TYPE:") {
                support = t.starts_with("Support");
            } else if support && l.starts_with("G1 X") && l.contains(" E") {
                let x: f64 = l[4..].split(' ').next().unwrap().parse().unwrap();
                sides.push(x < 100.0);
            }
        }
        assert!(sides.contains(&true) && sides.contains(&false));
        assert_eq!(sides.windows(2).filter(|w| w[0] != w[1]).count(), 1);
    }

    #[test]
    fn a_part_too_thin_to_print_is_reported() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        let mut thin = j.objects[0].clone();
        thin.name = "fio".into();
        thin.mesh = cube(50.0, 50.0, 0.1, 10.0);
        j.objects.push(thin);
        let refused = BrixellEngine::new().slice_to_string(&j, &CancelToken::default());
        assert!(
            matches!(&refused, Err(SliceError::Plate("nothingPrinted", parts)) if parts == "fio"),
            "{refused:?}"
        );
    }

    #[test]
    fn variable_width_walls_print_thin_fins() {
        let dir = tempfile::tempdir().unwrap();
        // A fin 0.3 mm thick: thinner than one wall line.
        let mut fin = cube(120.0, 120.0, 1.0, 5.0);
        for v in &mut fin.vertices {
            if v.x > 120.5 {
                v.x = 120.3;
            }
            if v.y > 120.5 {
                v.y = 140.0;
            }
        }
        let mut j = job(
            vec![PlacedObject {
                name: "aleta".into(),
                mesh: fin,
                filament: 1,
                extras: Default::default(),
            }],
            dir.path().to_owned(),
        );
        let classic = BrixellEngine::new().slice_to_string(&j, &CancelToken::default());
        assert!(classic.is_err() || !classic.unwrap().0.contains(";TYPE:Outer wall"));
        j.process
            .insert("wall_generator".into(), Value::String("arachne".into()));
        let (text, stats) = BrixellEngine::new()
            .slice_to_string(&j, &CancelToken::default())
            .unwrap();
        assert!(text.contains(";TYPE:Outer wall"));
        // About 20 mm × 0.3 mm × 5 mm of plastic.
        let mm3 = stats.filament_mm * 2.405;
        assert!(mm3 > 20.0 && mm3 < 60.0, "{mm3} mm³");
    }

    #[test]
    fn single_color_on_slot_3_emits_tool_and_preserves_slot_index() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = one_cube(dir.path());
        j.objects[0].filament = 3;
        let f = j.filaments[0].clone();
        j.filaments.push(f.clone());
        j.filaments.push(f);
        let (text, _) = BrixellEngine::new()
            .slice_to_string(&j, &CancelToken::default())
            .unwrap();
        assert!(
            text.lines().any(|l| l.trim() == "T2"),
            "missing T2 tool select"
        );
        let summary = brixell_core::gcode::summarize(&text);
        assert_eq!(summary.grams_per_filament.len(), 3);
        assert_eq!(summary.grams_per_filament[0], 0.0);
        assert_eq!(summary.grams_per_filament[1], 0.0);
        assert!(summary.grams_per_filament[2] > 2.0);
        assert_eq!(summary.filament_changes, 0);
        let paths = brixell_core::gcode::toolpaths(&text);
        assert!(!paths.is_empty());
        assert!(paths.iter().all(|l| l.tools.iter().all(|&t| t == 2)));
    }

    #[test]
    fn ace_change_macro_uses_full_flush_length_never_negative_extrusion() {
        let dir = tempfile::tempdir().unwrap();
        for flush_vol in [None, Some(100.0)] {
            let mut j = one_cube(dir.path());
            j.objects.push(PlacedObject {
                name: "outro".into(),
                mesh: cube(160.0, 120.0, 20.0, 4.0),
                filament: 2,
                extras: Default::default(),
            });
            j.filaments.push(j.filaments[0].clone());
            if let Some(vol) = flush_vol {
                j.process.insert(
                    "flush_volumes_matrix".into(),
                    Value::Array(
                        [0.0, vol, vol, 0.0]
                            .into_iter()
                            .map(|v| Value::String(format!("{v}")))
                            .collect(),
                    ),
                );
            }
            let (text, _) = BrixellEngine::new()
                .slice_to_string(&j, &CancelToken::default())
                .unwrap();
            let mut in_flush = false;
            let mut after_load = false;
            let mut seen_comment = None;
            for line in text.lines() {
                if line.trim() == "; FLUSH_START" {
                    in_flush = true;
                    after_load = false;
                } else if line.trim() == "; FLUSH_END" {
                    in_flush = false;
                    after_load = false;
                } else if in_flush {
                    if line.contains("G1 E34.65") {
                        after_load = true;
                    } else if after_load && let Some((_, rhs)) = line.split_once("=>") {
                        if seen_comment.is_none() {
                            seen_comment = rhs.trim().parse::<f64>().ok();
                        }
                    } else if after_load
                        && line.starts_with(";;; G1 E-")
                        && !line.starts_with(";;; G1 E-2 ")
                    {
                        panic!("unexpected negative flush move (flush={flush_vol:?}): {line}");
                    }
                }
            }
            let flush_mm = seen_comment.expect("flush loop comment missing");
            let expected =
                flush_vol.unwrap_or(280.0) / (std::f64::consts::PI * 0.875 * 0.875) - 34.65;
            assert!(
                (flush_mm - expected).abs() < 0.05,
                "expected {expected:.2}, got {flush_mm:.2} (flush={flush_vol:?})"
            );
        }
    }

    #[test]
    fn stops_when_cancelled() {
        let dir = tempfile::tempdir().unwrap();
        let cancel = CancelToken::default();
        cancel.cancel();
        let err = BrixellEngine::new()
            .slice(&one_cube(dir.path()), &cancel)
            .unwrap_err();
        assert!(matches!(err, SliceError::Cancelled));
    }
}
