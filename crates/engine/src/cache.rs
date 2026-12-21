//! Bounded, thread-safe 4-stage incremental slicing cache.
//!
//! Each stage caches pure geometric outputs keyed only by the inputs that
//! affect that stage, so:
//! - Moving an object in XY translates its cached Stage 1 (`Cut`) and Stage 2
//!   (`LayerRegions`) outputs in O(points) without re-slicing or rebuilding walls.
//! - Changing infill/seam/skirt/brim reuses Stage 1, Stage 2, and Stage 3 (`Supports`).
//! - Changing speeds/temps/cooling/templates reuses Stages 1-4 and re-runs only G-code.

use crate::colors;
use crate::config::{Brim, Config, Fuzzy, FuzzyWhere, GapFill, IronWhere, Ironing, Pattern, Raft, Seam, Support, Tree};
use crate::geom::{self, Point, Shapes, to_units};
use crate::objects::RegionConfigs;
use crate::paint::{ColorLayers, SeamHints};
use crate::regions::{self, LayerRegions};
use crate::slicer::Layer;
use crate::support::{Masks, SupportLayer};
use crate::toolpath;
use brixell_core::engine::{PlacedObject, Volume, VolumeKind};
use brixell_mesh::Mesh;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

const CUT_CAP: usize = 32;
const REGIONS_OBJ_CAP: usize = 32;
const REGIONS_PLATE_CAP: usize = 8;
const SUPPORTS_CAP: usize = 8;
const TOOLPATHS_CAP: usize = 8;

/// Cached Stage 1 output for a single object, normalized to `origin` (µm).
#[derive(Clone)]
pub struct CachedCutObject {
    pub origin: (i32, i32),
    pub shape: Vec<Shapes>,
    pub block: Vec<Shapes>,
    pub enforce: Vec<Shapes>,
    pub seams: Vec<SeamHints>,
    pub colors: Option<ColorLayers>,
    /// Translation-invariant hash of `shape` (reused as Stage 2 input key).
    pub canonical_hash: u64,
}

/// Translated geometry payload returned from a Stage 1 cache entry.
pub struct TranslatedCut {
    pub shape: Vec<Shapes>,
    pub block: Vec<Shapes>,
    pub enforce: Vec<Shapes>,
    pub seams: Vec<SeamHints>,
    pub colors: Option<ColorLayers>,
}

impl CachedCutObject {
    pub fn translate_to(&self, target_origin: (i32, i32)) -> TranslatedCut {
        let dx = target_origin.0 - self.origin.0;
        let dy = target_origin.1 - self.origin.1;
        if dx == 0 && dy == 0 {
            return TranslatedCut {
                shape: self.shape.clone(),
                block: self.block.clone(),
                enforce: self.enforce.clone(),
                seams: self.seams.clone(),
                colors: self.colors.clone(),
            };
        }
        let shift_layers = |layers: &[Shapes]| -> Vec<Shapes> {
            layers
                .iter()
                .map(|s| geom::translate_shapes(s, dx, dy))
                .collect()
        };
        let seams = self
            .seams
            .iter()
            .map(|h| SeamHints {
                enforce: h
                    .enforce
                    .iter()
                    .map(|p| Point::new(p.x + dx, p.y + dy))
                    .collect(),
                block: h
                    .block
                    .iter()
                    .map(|p| Point::new(p.x + dx, p.y + dy))
                    .collect(),
            })
            .collect();
        let colors = self.colors.as_ref().map(|layers| {
            layers
                .iter()
                .map(|l| {
                    l.iter()
                        .map(|(slot, s)| (*slot, geom::translate_shapes(s, dx, dy)))
                        .collect()
                })
                .collect()
        });
        TranslatedCut {
            shape: shift_layers(&self.shape),
            block: shift_layers(&self.block),
            enforce: shift_layers(&self.enforce),
            seams,
            colors,
        }
    }
}

#[derive(Clone)]
struct CachedRegionsObject {
    origin: (i32, i32),
    regions: Vec<LayerRegions>,
}

#[derive(Clone)]
struct CachedRegionsPlate {
    regions: Vec<LayerRegions>,
    cfgs: Vec<Config>,
}

#[derive(Clone)]
struct CachedToolpaths {
    paths: Vec<toolpath::LayerPaths>,
    plan: colors::Plan,
}

#[derive(Default)]
pub struct SliceCache {
    cut: Vec<(u64, CachedCutObject)>,
    regions_obj: Vec<(u64, CachedRegionsObject)>,
    regions_plate: Vec<(u64, CachedRegionsPlate)>,
    supports: Vec<(u64, Vec<SupportLayer>)>,
    toolpaths: Vec<(u64, CachedToolpaths)>,
}

impl SliceCache {
    pub fn get_cut(&self, key: u64) -> Option<CachedCutObject> {
        self.cut.iter().find(|(k, _)| *k == key).map(|(_, v)| v.clone())
    }

    pub fn insert_cut(&mut self, key: u64, value: CachedCutObject) {
        lru_insert(&mut self.cut, key, value, CUT_CAP);
    }

    pub fn get_regions_obj(&self, key: u64, target_origin: (i32, i32), object: usize) -> Option<Vec<LayerRegions>> {
        self.regions_obj.iter().find(|(k, _)| *k == key).map(|(_, v)| {
            let dx = target_origin.0 - v.origin.0;
            let dy = target_origin.1 - v.origin.1;
            regions::translate_regions(&v.regions, dx, dy, object)
        })
    }

    pub fn insert_regions_obj(&mut self, key: u64, origin: (i32, i32), regions: Vec<LayerRegions>) {
        lru_insert(
            &mut self.regions_obj,
            key,
            CachedRegionsObject { origin, regions },
            REGIONS_OBJ_CAP,
        );
    }

    pub fn get_regions_plate(&self, key: u64) -> Option<(Vec<LayerRegions>, RegionConfigs)> {
        self.regions_plate
            .iter()
            .find(|(k, _)| *k == key)
            .map(|(_, v)| (v.regions.clone(), RegionConfigs { cfgs: v.cfgs.clone() }))
    }

    pub fn insert_regions_plate(&mut self, key: u64, regions: Vec<LayerRegions>, cfgs: Vec<Config>) {
        lru_insert(
            &mut self.regions_plate,
            key,
            CachedRegionsPlate { regions, cfgs },
            REGIONS_PLATE_CAP,
        );
    }

    pub fn get_supports(&self, key: u64) -> Option<Vec<SupportLayer>> {
        self.supports
            .iter()
            .find(|(k, _)| *k == key)
            .map(|(_, v)| v.clone())
    }

    pub fn insert_supports(&mut self, key: u64, supports: Vec<SupportLayer>) {
        lru_insert(&mut self.supports, key, supports, SUPPORTS_CAP);
    }

    pub fn get_toolpaths(&self, key: u64) -> Option<(Vec<toolpath::LayerPaths>, colors::Plan)> {
        self.toolpaths
            .iter()
            .find(|(k, _)| *k == key)
            .map(|(_, v)| (v.paths.clone(), v.plan.clone()))
    }

    pub fn insert_toolpaths(&mut self, key: u64, paths: Vec<toolpath::LayerPaths>, plan: colors::Plan) {
        lru_insert(
            &mut self.toolpaths,
            key,
            CachedToolpaths { paths, plan },
            TOOLPATHS_CAP,
        );
    }
}

fn lru_insert<V>(entries: &mut Vec<(u64, V)>, key: u64, value: V, cap: usize) {
    entries.retain(|(k, _)| *k != key);
    entries.push((key, value));
    if entries.len() > cap {
        entries.remove(0);
    }
}

fn hash_f64(h: &mut DefaultHasher, v: f64) {
    v.to_bits().hash(h);
}

fn hash_opt_f64(h: &mut DefaultHasher, v: Option<f64>) {
    v.map(f64::to_bits).hash(h);
}

pub fn layers_signature(layers: &[Layer]) -> u64 {
    let mut h = DefaultHasher::new();
    layers.len().hash(&mut h);
    for l in layers {
        hash_f64(&mut h, l.slice_z);
        hash_f64(&mut h, l.print_z);
        hash_f64(&mut h, l.height);
    }
    h.finish()
}

/// Returns `(cache_key, origin_um)` for a single placed object's Stage 1 cut.
/// Quantizes XY relative to the object's mesh min `(x, y)` so pure XY moves hit the cache.
pub fn object_cut_key(obj: &PlacedObject, layers_sig: u64, tolerance: i32) -> (u64, (i32, i32)) {
    let bounds = obj.mesh.bounds();
    let (ox_f, oy_f) = bounds.map_or((0.0f32, 0.0f32), |b| (b.min.x, b.min.y));
    let origin = (to_units(f64::from(ox_f)), to_units(f64::from(oy_f)));

    let mut h = DefaultHasher::new();
    layers_sig.hash(&mut h);
    tolerance.hash(&mut h);
    obj.filament.hash(&mut h);
    hash_mesh_normalized(&mut h, &obj.mesh, ox_f, oy_f);

    obj.extras.volumes.len().hash(&mut h);
    for v in &obj.extras.volumes {
        hash_volume(&mut h, v, ox_f, oy_f);
    }
    obj.extras.paint.support_enforce.hash(&mut h);
    obj.extras.paint.support_block.hash(&mut h);
    obj.extras.paint.seam_enforce.hash(&mut h);
    obj.extras.paint.seam_block.hash(&mut h);
    obj.extras.paint.colors.hash(&mut h);

    (h.finish(), origin)
}

fn hash_mesh_normalized(h: &mut DefaultHasher, mesh: &Mesh, ox: f32, oy: f32) {
    mesh.vertices.len().hash(h);
    for v in &mesh.vertices {
        to_units(f64::from(v.x - ox)).hash(h);
        to_units(f64::from(v.y - oy)).hash(h);
        v.z.to_bits().hash(h);
    }
    mesh.triangles.len().hash(h);
    for t in &mesh.triangles {
        t.hash(h);
    }
}

fn hash_volume(h: &mut DefaultHasher, v: &Volume, ox: f32, oy: f32) {
    let disc: u8 = match v.kind {
        VolumeKind::Part => 0,
        VolumeKind::Negative => 1,
        VolumeKind::Modifier => 2,
        VolumeKind::SupportBlocker => 3,
        VolumeKind::SupportEnforcer => 4,
    };
    disc.hash(h);
    hash_mesh_normalized(h, &v.mesh, ox, oy);
}

pub fn shapes_layers_hash(layers: &[Shapes]) -> u64 {
    let mut h = DefaultHasher::new();
    layers.len().hash(&mut h);
    for shapes in layers {
        shapes.len().hash(&mut h);
        for shape in shapes {
            shape.len().hash(&mut h);
            for c in shape {
                c.len().hash(&mut h);
                for p in c {
                    p.x.hash(&mut h);
                    p.y.hash(&mut h);
                }
            }
        }
    }
    h.finish()
}

pub fn masks_hash(masks: &Masks) -> u64 {
    let mut h = DefaultHasher::new();
    masks.only_enforced.hash(&mut h);
    shapes_layers_hash(&masks.block).hash(&mut h);
    shapes_layers_hash(&masks.enforce).hash(&mut h);
    h.finish()
}

pub fn regions_cfg_hash(cfg: &Config) -> u64 {
    let mut h = DefaultHasher::new();
    hash_f64(&mut h, cfg.layer_height);
    hash_f64(&mut h, cfg.first_layer_height);
    hash_f64(&mut h, cfg.first_layer_width);
    hash_f64(&mut h, cfg.outer_wall_width);
    hash_f64(&mut h, cfg.inner_wall_width);
    hash_f64(&mut h, cfg.sparse_width);
    hash_f64(&mut h, cfg.solid_width);
    hash_f64(&mut h, cfg.top_width);
    cfg.wall_loops.hash(&mut h);
    if let Some(tw) = cfg.thin_walls {
        true.hash(&mut h);
        hash_f64(&mut h, tw.min_feature);
        hash_f64(&mut h, tw.min_bead);
    } else {
        false.hash(&mut h);
    }
    cfg.top_layers.hash(&mut h);
    cfg.bottom_layers.hash(&mut h);
    hash_f64(&mut h, cfg.infill_overlap);
    hash_f64(&mut h, cfg.elephant_foot);
    cfg.elephant_foot_layers.hash(&mut h);
    hash_f64(&mut h, cfg.xy_contour);
    hash_f64(&mut h, cfg.xy_hole);
    cfg.one_wall_first_layer.hash(&mut h);
    hash_f64(&mut h, cfg.resolution);
    (cfg.density > 0.0).hash(&mut h);
    hash_f64(&mut h, cfg.min_sparse_area);
    let gf: u8 = match cfg.gap_fill {
        GapFill::Everywhere => 0,
        GapFill::TopBottom => 1,
        GapFill::Nowhere => 2,
    };
    gf.hash(&mut h);
    h.finish()
}

pub fn regions_obj_key(canonical_cut_hash: u64, cfg: &Config, layers_sig: u64) -> u64 {
    let mut h = DefaultHasher::new();
    canonical_cut_hash.hash(&mut h);
    regions_cfg_hash(cfg).hash(&mut h);
    layers_sig.hash(&mut h);
    h.finish()
}

pub fn regions_plate_key(
    cut_keys: &[u64],
    origins: &[(i32, i32)],
    cfg: &Config,
    layers_sig: u64,
    extras_sig: u64,
) -> u64 {
    let mut h = DefaultHasher::new();
    cut_keys.hash(&mut h);
    origins.hash(&mut h);
    regions_cfg_hash(cfg).hash(&mut h);
    layers_sig.hash(&mut h);
    extras_sig.hash(&mut h);
    h.finish()
}

pub fn object_extras_signature(objects: &[PlacedObject]) -> u64 {
    let mut h = DefaultHasher::new();
    objects.len().hash(&mut h);
    for o in objects {
        o.filament.hash(&mut h);
        format!("{:?}", o.extras.settings).hash(&mut h);
        format!("{:?}", o.extras.ranges).hash(&mut h);
        for v in &o.extras.volumes {
            format!("{:?}", v.settings).hash(&mut h);
        }
    }
    h.finish()
}

fn hash_support(h: &mut DefaultHasher, s: &Support) {
    hash_f64(h, s.threshold_angle);
    hash_f64(h, s.top_z_distance);
    hash_f64(h, s.bottom_z_distance);
    hash_f64(h, s.xy_distance);
    s.top_interface_layers.hash(h);
    s.bottom_interface_layers.hash(h);
    hash_f64(h, s.base_spacing);
    hash_f64(h, s.interface_spacing);
    hash_f64(h, s.width);
    hash_f64(h, s.angle);
    hash_f64(h, s.expansion);
    s.plate_only.hash(h);
    s.remove_small.hash(h);
    if let Some(t) = &s.tree {
        true.hash(h);
        hash_tree(h, t);
    } else {
        false.hash(h);
    }
}

fn hash_tree(h: &mut DefaultHasher, t: &Tree) {
    hash_f64(h, t.tip_diameter);
    hash_f64(h, t.branch_distance);
    hash_f64(h, t.branch_angle);
    hash_f64(h, t.diameter_angle);
}

fn hash_raft(h: &mut DefaultHasher, r: &Raft) {
    r.layers.hash(h);
    hash_f64(h, r.contact);
    hash_f64(h, r.expansion);
    hash_f64(h, r.first_expansion);
    hash_f64(h, r.first_density);
    hash_support(h, &r.support);
}

pub fn supports_key(cfg: &Config, slices_sig: u64, layers_sig: u64, masks: &Masks) -> u64 {
    let mut h = DefaultHasher::new();
    slices_sig.hash(&mut h);
    layers_sig.hash(&mut h);
    masks_hash(masks).hash(&mut h);
    hash_f64(&mut h, cfg.layer_height);
    hash_f64(&mut h, cfg.first_layer_height);
    hash_f64(&mut h, cfg.first_layer_width);
    if let Some(sup) = &cfg.support {
        true.hash(&mut h);
        hash_support(&mut h, sup);
    } else {
        false.hash(&mut h);
    }
    if let Some(raft) = &cfg.raft {
        true.hash(&mut h);
        hash_raft(&mut h, raft);
    } else {
        false.hash(&mut h);
    }
    h.finish()
}

fn hash_pattern(h: &mut DefaultHasher, p: Pattern) {
    (p as u8).hash(h);
}

fn hash_fuzzy(h: &mut DefaultHasher, f: Option<Fuzzy>) {
    if let Some(f) = f {
        true.hash(h);
        let w: u8 = match f.walls {
            FuzzyWhere::Outside => 0,
            FuzzyWhere::Outer => 1,
            FuzzyWhere::All => 2,
        };
        w.hash(h);
        hash_f64(h, f.thickness);
        hash_f64(h, f.point_distance);
        f.first_layer.hash(h);
    } else {
        false.hash(h);
    }
}

fn hash_ironing(h: &mut DefaultHasher, iron: Option<&Ironing>) {
    if let Some(ir) = iron {
        true.hash(h);
        let w: u8 = match ir.surfaces {
            IronWhere::Top => 0,
            IronWhere::Topmost => 1,
            IronWhere::Solid => 2,
        };
        w.hash(h);
        hash_f64(h, ir.flow);
        hash_f64(h, ir.spacing);
        hash_f64(h, ir.inset);
        hash_opt_f64(h, ir.angle);
    } else {
        false.hash(h);
    }
}

fn hash_toolpath_cfg(h: &mut DefaultHasher, cfg: &Config) {
    hash_f64(h, cfg.layer_height);
    hash_f64(h, cfg.first_layer_height);
    hash_f64(h, cfg.first_layer_width);
    hash_f64(h, cfg.outer_wall_width);
    hash_f64(h, cfg.inner_wall_width);
    hash_f64(h, cfg.sparse_width);
    hash_f64(h, cfg.solid_width);
    hash_f64(h, cfg.top_width);
    hash_f64(h, cfg.infill_anchor);
    hash_f64(h, cfg.infill_anchor_max);
    cfg.wall_loops.hash(h);
    hash_f64(h, cfg.bridge_angle);
    hash_f64(h, cfg.internal_bridge_angle);
    hash_f64(h, cfg.bridge_density);
    hash_f64(h, cfg.internal_bridge_density);
    cfg.infill_first.hash(h);
    cfg.wall_ccw.hash(h);
    cfg.one_wall_first_layer.hash(h);
    hash_fuzzy(h, cfg.fuzzy);
    cfg.spiral.hash(h);
    hash_f64(h, cfg.resolution);
    cfg.outer_wall_first.hash(h);
    let seam: u8 = match cfg.seam {
        Seam::Aligned => 0,
        Seam::Back => 1,
        Seam::Random => 2,
    };
    seam.hash(h);
    hash_f64(h, cfg.density);
    hash_pattern(h, cfg.sparse_pattern);
    hash_f64(h, cfg.infill_angle);
    hash_f64(h, cfg.solid_angle);
    hash_pattern(h, cfg.top_pattern);
    hash_pattern(h, cfg.bottom_pattern);
    hash_pattern(h, cfg.solid_pattern);
    cfg.detect_overhangs.hash(h);
    let gf: u8 = match cfg.gap_fill {
        GapFill::Everywhere => 0,
        GapFill::TopBottom => 1,
        GapFill::Nowhere => 2,
    };
    gf.hash(h);
    cfg.by_object.hash(h);
    hash_f64(h, cfg.clearance_radius);
    hash_f64(h, cfg.clearance_height);
    cfg.skirt_loops.hash(h);
    hash_f64(h, cfg.skirt_distance);
    cfg.skirt_height.hash(h);
    hash_f64(h, cfg.min_skirt_length);
    let brim: u8 = match cfg.brim {
        Brim::None => 0,
        Brim::Outer => 1,
        Brim::Inner => 2,
        Brim::Both => 3,
        Brim::Auto => 4,
    };
    brim.hash(h);
    hash_f64(h, cfg.brim_width);
    hash_f64(h, cfg.brim_gap);
    hash_ironing(h, cfg.ironing.as_ref());
    hash_f64(h, cfg.bed_min.0);
    hash_f64(h, cfg.bed_min.1);
    hash_f64(h, cfg.bed_max.0);
    hash_f64(h, cfg.bed_max.1);
    hash_f64(h, cfg.filament_diameter);
    for v in &cfg.flush_volumes {
        hash_f64(h, *v);
    }
    hash_f64(h, cfg.flush_multiplier);
    if let Some(sup) = &cfg.support {
        true.hash(h);
        hash_support(h, sup);
    } else {
        false.hash(h);
    }
    if let Some(raft) = &cfg.raft {
        true.hash(h);
        hash_raft(h, raft);
    } else {
        false.hash(h);
    }
    if let Some(pt) = &cfg.prime_tower {
        true.hash(h);
        hash_f64(h, pt.x);
        hash_f64(h, pt.y);
        hash_f64(h, pt.width);
        hash_f64(h, pt.volume);
        hash_f64(h, pt.brim_width);
    } else {
        false.hash(h);
    }
}

pub fn toolpaths_key(
    cfg: &Config,
    region_cfgs: &[Config],
    regions_sig: u64,
    supports_sig: u64,
    object_tool: &[u8],
    color_changes: &[(f64, u8)],
    layers_sig: u64,
) -> u64 {
    let mut h = DefaultHasher::new();
    regions_sig.hash(&mut h);
    supports_sig.hash(&mut h);
    layers_sig.hash(&mut h);
    hash_toolpath_cfg(&mut h, cfg);
    region_cfgs.len().hash(&mut h);
    for rc in region_cfgs.iter().skip(1) {
        hash_toolpath_cfg(&mut h, rc);
    }
    object_tool.hash(&mut h);
    color_changes.len().hash(&mut h);
    for &(z, slot) in color_changes {
        hash_f64(&mut h, z);
        slot.hash(&mut h);
    }
    h.finish()
}

#[cfg(test)]
mod tests {
    use crate::BrixellEngine;
    use brixell_core::engine::{CancelToken, PlacedObject, SliceJob};
    use brixell_mesh::Transform;
    use serde_json::{Map, Value};
    use std::path::Path;

    fn profile(kind: &str, name: &str) -> Map<String, Value> {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../resources/profiles/anycubic-kobra-4")
            .join(kind)
            .join(format!("{name}.json"));
        let text = std::fs::read_to_string(&path).expect("profile exists");
        serde_json::from_str(&text).expect("valid json")
    }

    fn cube_job(dx: f32, dy: f32) -> SliceJob {
        let mut t = Transform::IDENTITY;
        t.m[0][3] = 50.0 + dx;
        t.m[1][3] = 50.0 + dy;
        let mesh = crate::testing::cube(0.0, 0.0, 15.0, 10.0).transformed(&t);
        SliceJob {
            objects: vec![PlacedObject {
                name: "cube".into(),
                mesh,
                filament: 1,
                extras: Default::default(),
            }],
            machine: profile("machine", "Anycubic Kobra 4 0.4 nozzle"),
            process: profile("process", "0.20mm Standard @Anycubic Kobra 4 0.4 nozzle"),
            filaments: vec![profile(
                "filament",
                "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle",
            )],
            work_dir: std::env::temp_dir().join("brixell-cache-test"),
            plate: Default::default(),
        }
    }

    fn timing(stats: &crate::Stats, name: &str) -> f64 {
        stats
            .timings_ms
            .iter()
            .find(|(n, _)| *n == name)
            .map_or(0.0, |(_, ms)| *ms)
    }

    #[test]
    fn incremental_cache_reuses_stages_accurately() {
        let engine = BrixellEngine::new();
        let fresh = BrixellEngine::new();
        let cancel = CancelToken::default();

        // Cold slice.
        let job0 = cube_job(0.0, 0.0);
        let (_, s0) = engine.slice_to_string(&job0, &cancel).unwrap();

        // 1. Move object in XY -> Stage 1 (cut) and Stage 2 (regions) hit.
        let job_moved = cube_job(40.0, 30.0);
        let (_, s_moved) = engine.slice_to_string(&job_moved, &cancel).unwrap();
        let (_, s_moved_fresh) = fresh.slice_to_string(&job_moved, &cancel).unwrap();
        assert_eq!(s_moved.layers, s_moved_fresh.layers);
        assert!((s_moved.grams - s_moved_fresh.grams).abs() < 0.01);
        assert!(
            (s_moved.print_seconds - s_moved_fresh.print_seconds).abs()
                <= s_moved_fresh.print_seconds * 0.005
        );
        assert!(timing(&s_moved, "slice") <= timing(&s0, "slice") + 1.0);

        // 2. Change infill density -> Stage 1/2/3 reused.
        let mut job_infill = job0.clone();
        job_infill
            .process
            .insert("sparse_infill_density".into(), Value::String("35%".into()));
        let (_, s_infill) = engine.slice_to_string(&job_infill, &cancel).unwrap();
        let (_, s_infill_fresh) = fresh.slice_to_string(&job_infill, &cancel).unwrap();
        assert!((s_infill.grams - s_infill_fresh.grams).abs() < 0.01);
        assert!(s_infill.grams > s0.grams);

        // 3. Change speed only -> Stages 1-4 reused, only gcode runs.
        let mut job_speed = job_infill.clone();
        job_speed
            .process
            .insert("outer_wall_speed".into(), Value::String("90".into()));
        let (_, s_speed) = engine.slice_to_string(&job_speed, &cancel).unwrap();
        let (_, s_speed_fresh) = fresh.slice_to_string(&job_speed, &cancel).unwrap();
        assert!((s_speed.grams - s_speed_fresh.grams).abs() < 0.01);
        assert!((s_speed.print_seconds - s_speed_fresh.print_seconds).abs() < 1.0);
        assert!(s_speed.print_seconds > s_infill.print_seconds);

        // 4. Change wall_loops -> invalidates Stage 2+, matches fresh slice.
        let mut job_walls = job0.clone();
        job_walls
            .process
            .insert("wall_loops".into(), Value::String("5".into()));
        let (_, s_walls) = engine.slice_to_string(&job_walls, &cancel).unwrap();
        let (_, s_walls_fresh) = fresh.slice_to_string(&job_walls, &cancel).unwrap();
        assert!((s_walls.grams - s_walls_fresh.grams).abs() < 0.01);
        assert!((s_walls.print_seconds - s_walls_fresh.print_seconds).abs() < 1.0);
        assert!(s_walls.grams > s0.grams);
    }
}
