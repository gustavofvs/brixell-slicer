//! Bounded, thread-safe 4-stage incremental slicing cache.
//!
//! Each stage stores `Arc`-wrapped geometric outputs keyed by a fast Fx-style
//! hash of only the inputs affecting that stage, so cold inserts and zero-offset
//! hits avoid deep cloning:
//! - Moving an object in XY translates its cached Stage 1 (`Cut`) and Stage 2
//!   (`LayerRegions`) outputs in O(points) without re-slicing or rebuilding walls.
//! - Changing infill/seam/skirt/brim reuses Stage 1, Stage 2, and Stage 3 (`Supports`).
//! - Changing speeds/temps/cooling/templates reuses Stages 1-4 and re-runs only G-code.

use crate::colors;
use crate::config::{
    Brim, Config, Fuzzy, FuzzyWhere, GapFill, IronWhere, Ironing, Pattern, Raft, ScarfSeam,
    ScarfType, Seam, Support, Tree,
};
use crate::geom::{self, Point, Shapes, to_units};
use crate::paint::{ColorLayers, SeamHints};
use crate::regions::{self, LayerRegions};
use crate::slicer::Layer;
use crate::support::{Masks, SupportLayer};
use crate::toolpath;
use brixell_core::engine::{PlacedObject, Volume, VolumeKind};
use brixell_mesh::Mesh;
use std::hash::{Hash, Hasher};
use std::sync::Arc;

/// Bytes the stages may keep between slices. A small piece fits many times,
/// with a few of its settings each; of a dense one only the last slice stays.
const BUDGET: usize = 128 << 20;

/// Fast deterministic Fx-style hasher (no `unsafe`, no extra dependencies).
#[derive(Default)]
pub struct FastHash(u64);

const FX_K: u64 = 0x517c_c1b7_2722_0a95;

impl FastHash {
    #[inline]
    fn add_word(&mut self, word: u64) {
        self.0 = (self.0.rotate_left(5) ^ word).wrapping_mul(FX_K);
    }
}

impl Hasher for FastHash {
    #[inline]
    fn finish(&self) -> u64 {
        self.0
    }

    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        let (chunks, rem) = bytes.as_chunks::<8>();
        for &c in chunks {
            self.add_word(u64::from_ne_bytes(c));
        }
        if !rem.is_empty() {
            let mut tail = 0u64;
            for (i, &b) in rem.iter().enumerate() {
                tail |= u64::from(b) << (i * 8);
            }
            self.add_word(tail);
        }
    }

    #[inline]
    fn write_u8(&mut self, i: u8) {
        self.add_word(u64::from(i));
    }

    #[inline]
    fn write_u32(&mut self, i: u32) {
        self.add_word(u64::from(i));
    }

    #[inline]
    fn write_u64(&mut self, i: u64) {
        self.add_word(i);
    }

    #[inline]
    fn write_i32(&mut self, i: i32) {
        self.add_word(i as u64);
    }

    #[inline]
    fn write_usize(&mut self, i: usize) {
        self.add_word(i as u64);
    }
}

/// Cached Stage 1 output for a single object, normalized to `origin` (µm).
pub struct CachedCutObject {
    pub origin: (i32, i32),
    pub shape: Arc<Vec<Shapes>>,
    pub block: Arc<Vec<Shapes>>,
    pub enforce: Arc<Vec<Shapes>>,
    pub seams: Arc<Vec<SeamHints>>,
    pub colors: Arc<Option<ColorLayers>>,
    pub own: Arc<Option<ColorLayers>>,
}

/// Translated geometry payload returned from a Stage 1 cache entry.
pub struct TranslatedCut {
    pub shape: Arc<Vec<Shapes>>,
    pub block: Arc<Vec<Shapes>>,
    pub enforce: Arc<Vec<Shapes>>,
    pub seams: Arc<Vec<SeamHints>>,
    pub colors: Arc<Option<ColorLayers>>,
    pub own: Arc<Option<ColorLayers>>,
}

impl CachedCutObject {
    pub fn translate_to(&self, target_origin: (i32, i32)) -> TranslatedCut {
        let dx = target_origin.0 - self.origin.0;
        let dy = target_origin.1 - self.origin.1;
        if dx == 0 && dy == 0 {
            return TranslatedCut {
                shape: Arc::clone(&self.shape),
                block: Arc::clone(&self.block),
                enforce: Arc::clone(&self.enforce),
                seams: Arc::clone(&self.seams),
                colors: Arc::clone(&self.colors),
                own: Arc::clone(&self.own),
            };
        }
        let shift_layers = |layers: &[Shapes]| -> Arc<Vec<Shapes>> {
            if layers.iter().all(Vec::is_empty) {
                return Arc::new(vec![Vec::new(); layers.len()]);
            }
            Arc::new(
                layers
                    .iter()
                    .map(|s| geom::translate_shapes(s, dx, dy))
                    .collect(),
            )
        };
        let seams = if self.seams.is_empty() {
            Arc::clone(&self.seams)
        } else {
            Arc::new(
                self.seams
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
                        fuzzy: h
                            .fuzzy
                            .iter()
                            .map(|(p, q)| {
                                let at = |p: &Point| Point::new(p.x + dx, p.y + dy);
                                (at(p), at(q))
                            })
                            .collect(),
                    })
                    .collect(),
            )
        };
        let shift_colors = |colors: &Arc<Option<ColorLayers>>| match colors.as_ref() {
            None => Arc::clone(colors),
            Some(layers) => Arc::new(Some(
                layers
                    .iter()
                    .map(|l| {
                        l.iter()
                            .map(|(slot, s)| (*slot, geom::translate_shapes(s, dx, dy)))
                            .collect()
                    })
                    .collect(),
            )),
        };
        TranslatedCut {
            shape: shift_layers(&self.shape),
            block: shift_layers(&self.block),
            enforce: shift_layers(&self.enforce),
            seams,
            colors: shift_colors(&self.colors),
            own: shift_colors(&self.own),
        }
    }
}

type CachedRegionsObject = ((i32, i32), Arc<Vec<LayerRegions>>);

pub type PlateRegions = (Arc<Vec<LayerRegions>>, Arc<Vec<Config>>);

pub type CachedToolpaths = (Arc<Vec<toolpath::LayerPaths>>, colors::Plan);

/// What one stage made, with how much memory it takes and when it was last used.
struct Entry<V> {
    key: u64,
    value: V,
    bytes: usize,
    used: u64,
}

/// The kept outputs of one stage.
struct Stage<V>(Vec<Entry<V>>);

impl<V> Default for Stage<V> {
    fn default() -> Self {
        Self(Vec::new())
    }
}

impl<V> Stage<V> {
    fn get(&mut self, key: u64, now: u64) -> Option<&V> {
        let entry = self.0.iter_mut().find(|e| e.key == key)?;
        entry.used = now;
        Some(&entry.value)
    }

    fn insert(&mut self, key: u64, value: V, bytes: usize, now: u64) {
        self.0.retain(|e| e.key != key);
        self.0.push(Entry {
            key,
            value,
            bytes,
            used: now,
        });
    }

    fn bytes(&self) -> usize {
        self.0.iter().map(|e| e.bytes).sum()
    }

    fn oldest(&self) -> u64 {
        self.0.iter().map(|e| e.used).min().unwrap_or(u64::MAX)
    }

    fn drop_used_at(&mut self, slice: u64) {
        self.0.retain(|e| e.used != slice);
    }
}

#[derive(Default)]
pub struct SliceCache {
    /// Number of the slice under way: tells what the last ones used.
    slice: u64,
    cut: Stage<Arc<CachedCutObject>>,
    regions_obj: Stage<CachedRegionsObject>,
    regions_plate: Stage<PlateRegions>,
    supports: Stage<Arc<Vec<SupportLayer>>>,
    toolpaths: Stage<CachedToolpaths>,
}

impl SliceCache {
    /// Marks the start of a slice. What the slices before it used can go when
    /// the room runs out; what this one uses stays.
    pub fn begin(&mut self) {
        self.slice += 1;
    }

    pub fn get_cut(&mut self, key: u64) -> Option<Arc<CachedCutObject>> {
        self.cut.get(key, self.slice).cloned()
    }

    pub fn insert_cut(&mut self, key: u64, value: Arc<CachedCutObject>) {
        let bytes = cut_bytes(&value);
        self.cut.insert(key, value, bytes, self.slice);
        self.make_room();
    }

    pub fn get_regions_obj(
        &mut self,
        key: u64,
        target_origin: (i32, i32),
        object: usize,
    ) -> Option<Arc<Vec<LayerRegions>>> {
        let (origin, regions) = self.regions_obj.get(key, self.slice)?;
        let dx = target_origin.0 - origin.0;
        let dy = target_origin.1 - origin.1;
        Some(if dx == 0 && dy == 0 && object == 0 {
            Arc::clone(regions)
        } else {
            Arc::new(regions::translate_regions(regions, dx, dy, object))
        })
    }

    pub fn insert_regions_obj(
        &mut self,
        key: u64,
        origin: (i32, i32),
        regions: Arc<Vec<LayerRegions>>,
    ) {
        let bytes = regions_bytes(&regions);
        self.regions_obj
            .insert(key, (origin, regions), bytes, self.slice);
        self.make_room();
    }

    pub fn get_regions_plate(&mut self, key: u64) -> Option<PlateRegions> {
        self.regions_plate.get(key, self.slice).cloned()
    }

    pub fn insert_regions_plate(
        &mut self,
        key: u64,
        regions: Arc<Vec<LayerRegions>>,
        cfgs: Arc<Vec<Config>>,
    ) {
        // A plate with one object shares its regions with the entry above.
        let shared = self
            .regions_obj
            .0
            .iter()
            .any(|e| Arc::ptr_eq(&e.value.1, &regions));
        let bytes = if shared { 0 } else { regions_bytes(&regions) };
        self.regions_plate
            .insert(key, (regions, cfgs), bytes, self.slice);
        self.make_room();
    }

    pub fn get_supports(&mut self, key: u64) -> Option<Arc<Vec<SupportLayer>>> {
        self.supports.get(key, self.slice).cloned()
    }

    pub fn insert_supports(&mut self, key: u64, supports: Arc<Vec<SupportLayer>>) {
        let bytes = supports
            .iter()
            .map(|l| [&l.base, &l.interface, &l.bottom, &l.top].map(shapes_bytes))
            .map(|parts| parts.iter().sum::<usize>())
            .sum();
        self.supports.insert(key, supports, bytes, self.slice);
        self.make_room();
    }

    pub fn get_toolpaths(&mut self, key: u64) -> Option<CachedToolpaths> {
        self.toolpaths.get(key, self.slice).cloned()
    }

    pub fn insert_toolpaths(
        &mut self,
        key: u64,
        paths: Arc<Vec<toolpath::LayerPaths>>,
        plan: colors::Plan,
    ) {
        let bytes = paths.iter().flat_map(|l| &l.paths).map(path_bytes).sum();
        self.toolpaths.insert(key, (paths, plan), bytes, self.slice);
        self.make_room();
    }

    /// How much the stages keep, in bytes.
    fn bytes(&self) -> usize {
        self.cut.bytes()
            + self.regions_obj.bytes()
            + self.regions_plate.bytes()
            + self.supports.bytes()
            + self.toolpaths.bytes()
    }

    /// Lets go of what the oldest slices left until the rest fits [`BUDGET`].
    fn make_room(&mut self) {
        while self.bytes() > BUDGET {
            let oldest = self
                .cut
                .oldest()
                .min(self.regions_obj.oldest())
                .min(self.regions_plate.oldest())
                .min(self.supports.oldest())
                .min(self.toolpaths.oldest());
            if oldest >= self.slice {
                break;
            }
            self.cut.drop_used_at(oldest);
            self.regions_obj.drop_used_at(oldest);
            self.regions_plate.drop_used_at(oldest);
            self.supports.drop_used_at(oldest);
            self.toolpaths.drop_used_at(oldest);
        }
    }

    /// Drops every cached stage output and releases heap capacity.
    pub fn clear(&mut self) {
        *self = Self::default();
    }
}

fn points_bytes(points: &Vec<Point>) -> usize {
    size_of::<Vec<Point>>() + points.capacity() * size_of::<Point>()
}

fn shapes_bytes(shapes: &Shapes) -> usize {
    shapes
        .iter()
        .map(|s| size_of::<geom::Shape>() + s.iter().map(points_bytes).sum::<usize>())
        .sum()
}

fn cut_bytes(cut: &CachedCutObject) -> usize {
    let layers = |l: &Vec<Shapes>| l.iter().map(shapes_bytes).sum::<usize>();
    let seams = |h: &SeamHints| {
        points_bytes(&h.enforce)
            + points_bytes(&h.block)
            + h.fuzzy.len() * size_of::<(Point, Point)>()
    };
    layers(&cut.shape)
        + layers(&cut.block)
        + layers(&cut.enforce)
        + cut.seams.iter().map(seams).sum::<usize>()
        + cut
            .colors
            .iter()
            .chain(cut.own.iter())
            .flatten()
            .flatten()
            .map(|(_, s)| shapes_bytes(s))
            .sum::<usize>()
}

fn regions_bytes(regions: &[LayerRegions]) -> usize {
    regions
        .iter()
        .flat_map(|l| &l.islands)
        .map(|i| {
            let areas = [
                &i.fill_area,
                &i.gaps,
                &i.thin,
                &i.var_inner,
                &i.top,
                &i.bottom,
                &i.bridge,
                &i.internal_bridge,
                &i.extra_bridge,
                &i.extra_internal_bridge,
                &i.overhang_fill,
                &i.overhang_anchor,
                &i.solid,
                &i.sparse,
                &i.sparse_thick,
            ];
            size_of::<regions::Island>()
                + i.walls.iter().map(shapes_bytes).sum::<usize>()
                + areas.map(shapes_bytes).iter().sum::<usize>()
                + points_bytes(&i.seam_enforce)
                + points_bytes(&i.seam_block)
        })
        .sum()
}

fn path_bytes(path: &toolpath::Path) -> usize {
    size_of::<toolpath::Path>()
        + path.points.capacity() * size_of::<Point>()
        + (path.widths.capacity() + path.scarf_z.capacity()) * size_of::<f64>()
}

#[inline]
fn hash_f64(h: &mut FastHash, v: f64) {
    h.add_word(v.to_bits());
}

#[inline]
fn hash_opt_f64(h: &mut FastHash, v: Option<f64>) {
    match v {
        Some(x) => {
            h.add_word(1);
            h.add_word(x.to_bits());
        }
        None => h.add_word(0),
    }
}

pub fn layers_signature(layers: &[Layer]) -> u64 {
    let mut h = FastHash::default();
    h.add_word(layers.len() as u64);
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

    let mut h = FastHash::default();
    h.add_word(layers_sig);
    h.add_word(tolerance as u64);
    h.add_word(u64::from(obj.filament));
    hash_mesh_normalized(&mut h, &obj.mesh, ox_f, oy_f);

    h.add_word(obj.extras.volumes.len() as u64);
    for v in &obj.extras.volumes {
        hash_volume(&mut h, v, ox_f, oy_f);
    }
    obj.extras.paint.support_enforce.hash(&mut h);
    obj.extras.paint.support_block.hash(&mut h);
    obj.extras.paint.seam_enforce.hash(&mut h);
    obj.extras.paint.seam_block.hash(&mut h);
    obj.extras.paint.fuzzy.hash(&mut h);
    obj.extras.paint.colors.hash(&mut h);
    obj.extras.paint.pieces.hash(&mut h);

    (h.finish(), origin)
}

#[inline]
fn hash_mesh_normalized(h: &mut FastHash, mesh: &Mesh, ox: f32, oy: f32) {
    use rayon::prelude::*;
    const PAR_THRESHOLD: usize = 65_536;
    const CHUNK: usize = 16_384;

    h.add_word(mesh.vertices.len() as u64);
    if mesh.vertices.len() >= PAR_THRESHOLD {
        let partials: Vec<u64> = mesh
            .vertices
            .par_chunks(CHUNK)
            .map(|chunk| {
                let mut ch = FastHash::default();
                for v in chunk {
                    let qx = ((v.x - ox) * 1000.0).round() as i32 as u32;
                    let qy = ((v.y - oy) * 1000.0).round() as i32 as u32;
                    ch.add_word((u64::from(qx) << 32) | u64::from(qy));
                    ch.add_word(u64::from(v.z.to_bits()));
                }
                ch.finish()
            })
            .collect();
        for p in partials {
            h.add_word(p);
        }
    } else {
        for v in &mesh.vertices {
            // Round to nearest µm so f32 placement shifts don't flip across truncation boundaries.
            let qx = ((v.x - ox) * 1000.0).round() as i32 as u32;
            let qy = ((v.y - oy) * 1000.0).round() as i32 as u32;
            h.add_word((u64::from(qx) << 32) | u64::from(qy));
            h.add_word(u64::from(v.z.to_bits()));
        }
    }

    h.add_word(mesh.triangles.len() as u64);
    if mesh.triangles.len() >= PAR_THRESHOLD {
        let partials: Vec<u64> = mesh
            .triangles
            .par_chunks(CHUNK)
            .map(|chunk| {
                let mut ch = FastHash::default();
                for t in chunk {
                    ch.add_word((u64::from(t[0]) << 32) | u64::from(t[1]));
                    ch.add_word(u64::from(t[2]));
                }
                ch.finish()
            })
            .collect();
        for p in partials {
            h.add_word(p);
        }
    } else {
        for t in &mesh.triangles {
            h.add_word((u64::from(t[0]) << 32) | u64::from(t[1]));
            h.add_word(u64::from(t[2]));
        }
    }
}

fn hash_volume(h: &mut FastHash, v: &Volume, ox: f32, oy: f32) {
    let disc: u64 = match v.kind {
        VolumeKind::Part => 0,
        VolumeKind::Negative => 1,
        VolumeKind::Modifier => 2,
        VolumeKind::SupportBlocker => 3,
        VolumeKind::SupportEnforcer => 4,
    };
    h.add_word(disc);
    h.add_word(u64::from(v.filament));
    hash_mesh_normalized(h, &v.mesh, ox, oy);
}

fn shapes_layers_hash(layers: &[Shapes]) -> u64 {
    let mut h = FastHash::default();
    h.add_word(layers.len() as u64);
    for shapes in layers {
        h.add_word(shapes.len() as u64);
        for shape in shapes {
            h.add_word(shape.len() as u64);
            for c in shape {
                h.add_word(c.len() as u64);
                for p in c {
                    h.add_word((u64::from(p.x as u32) << 32) | u64::from(p.y as u32));
                }
            }
        }
    }
    h.finish()
}

pub fn masks_hash(masks: &Masks) -> u64 {
    let mut h = FastHash::default();
    h.add_word(u64::from(masks.only_enforced));
    if masks.block.iter().all(Vec::is_empty) && masks.enforce.iter().all(Vec::is_empty) {
        h.add_word(0);
        return h.finish();
    }
    h.add_word(1);
    h.add_word(shapes_layers_hash(&masks.block));
    h.add_word(shapes_layers_hash(&masks.enforce));
    h.finish()
}

/// The settings that change the cut layers themselves (see `adjust`).
fn hash_adjust(h: &mut FastHash, cfg: &Config) {
    h.add_word(u64::from(cfg.close_holes));
    hash_f64(h, cfg.closing_radius);
    format!("{:?}{:?}", cfg.polyholes, cfg.printable_overhang).hash(h);
}

pub fn regions_cfg_hash(cfg: &Config) -> u64 {
    let mut h = FastHash::default();
    hash_adjust(&mut h, cfg);
    hash_f64(&mut h, cfg.paint_max_width);
    hash_f64(&mut h, cfg.paint_interlock_depth);
    h.add_word(u64::from(cfg.alternate_extra_wall));
    h.add_word(u64::from(cfg.one_wall_top));
    hash_f64(&mut h, cfg.min_top_width);
    h.add_word(u64::from(cfg.detect_thin_wall));
    hash_f64(&mut h, cfg.layer_height);
    hash_f64(&mut h, cfg.first_layer_height);
    hash_f64(&mut h, cfg.first_layer_width);
    hash_f64(&mut h, cfg.outer_wall_width);
    hash_f64(&mut h, cfg.inner_wall_width);
    hash_f64(&mut h, cfg.sparse_width);
    hash_f64(&mut h, cfg.solid_width);
    hash_f64(&mut h, cfg.top_width);
    h.add_word(cfg.wall_loops as u64);
    if let Some(tw) = cfg.thin_walls {
        h.add_word(1);
        hash_f64(&mut h, tw.min_feature);
        hash_f64(&mut h, tw.min_bead);
        hash_f64(&mut h, tw.transition_length);
        hash_f64(&mut h, tw.transition_angle);
        hash_f64(&mut h, tw.transition_filter);
        hash_f64(&mut h, tw.first_layer_min_bead);
    } else {
        h.add_word(0);
    }
    h.add_word(cfg.top_layers as u64);
    h.add_word(cfg.bottom_layers as u64);
    hash_f64(&mut h, cfg.infill_overlap);
    hash_f64(&mut h, cfg.solid_overlap);
    hash_f64(&mut h, cfg.elephant_foot);
    h.add_word(cfg.elephant_foot_layers as u64);
    hash_f64(&mut h, cfg.xy_contour);
    hash_f64(&mut h, cfg.xy_hole);
    h.add_word(u64::from(cfg.one_wall_first_layer));
    h.add_word(u64::from(cfg.precise_outer_wall));
    hash_f64(&mut h, cfg.resolution);
    h.add_word(u64::from(cfg.extra_bridge.0) | u64::from(cfg.extra_bridge.1) << 1);
    h.add_word(u64::from(cfg.overhang_perimeters));
    h.add_word(u64::from(cfg.supportless) | u64::from(cfg.pillars) << 1);
    hash_f64(&mut h, cfg.infill_combination.unwrap_or(0.0));
    format!("{:?}", cfg.interlock).hash(&mut h);
    hash_f64(&mut h, cfg.bridge_angle);
    hash_f64(&mut h, cfg.internal_bridge_angle);
    hash_f64(&mut h, cfg.solid_angle);
    h.add_word(u64::from(cfg.rotate_solid));
    h.add_word(u64::from(cfg.density > 0.0));
    hash_f64(&mut h, cfg.min_sparse_area);
    h.add_word(cfg.vertical_shell as u64);
    let gf: u64 = match cfg.gap_fill {
        GapFill::Everywhere => 0,
        GapFill::TopBottom => 1,
        GapFill::Nowhere => 2,
    };
    h.add_word(gf);
    h.finish()
}

/// Every part of the plate and where it stands.
pub fn plate_cut_key(cut_keys: &[u64], origins: &[(i32, i32)]) -> u64 {
    let mut h = FastHash::default();
    cut_keys.hash(&mut h);
    origins.hash(&mut h);
    h.finish()
}

pub fn regions_obj_key(cut_key: u64, cfg: &Config, layers_sig: u64) -> u64 {
    let mut h = FastHash::default();
    h.add_word(cut_key);
    h.add_word(regions_cfg_hash(cfg));
    h.add_word(layers_sig);
    h.finish()
}

pub fn regions_plate_key(
    cut_keys: &[u64],
    origins: &[(i32, i32)],
    cfg: &Config,
    layers_sig: u64,
    extras_sig: u64,
) -> u64 {
    let mut h = FastHash::default();
    cut_keys.hash(&mut h);
    origins.hash(&mut h);
    h.add_word(regions_cfg_hash(cfg));
    h.add_word(layers_sig);
    h.add_word(extras_sig);
    h.finish()
}

pub fn object_extras_signature(objects: &[PlacedObject]) -> u64 {
    let mut h = FastHash::default();
    h.add_word(objects.len() as u64);
    for o in objects {
        h.add_word(u64::from(o.filament));
        if !o.extras.settings.is_empty() {
            format!("{:?}", o.extras.settings).hash(&mut h);
        }
        if !o.extras.ranges.is_empty() {
            format!("{:?}", o.extras.ranges).hash(&mut h);
        }
        for v in &o.extras.volumes {
            if !v.settings.is_empty() {
                format!("{:?}", v.settings).hash(&mut h);
            }
        }
    }
    h.finish()
}

fn hash_support(h: &mut FastHash, s: &Support) {
    hash_f64(h, s.threshold_angle);
    hash_f64(h, s.top_z_distance);
    hash_f64(h, s.bottom_z_distance);
    hash_f64(h, s.xy_distance);
    h.add_word(s.top_interface_layers as u64);
    h.add_word(s.bottom_interface_layers as u64);
    hash_f64(h, s.base_spacing);
    hash_f64(h, s.interface_spacing);
    hash_f64(h, s.width);
    hash_f64(h, s.angle);
    hash_f64(h, s.expansion);
    h.add_word(u64::from(s.plate_only));
    h.add_word(u64::from(s.remove_small));
    hash_f64(h, s.threshold_overlap);
    hash_f64(h, s.first_layer_gap);
    hash_f64(h, s.bottom_interface_spacing);
    s.style.hash(h);
    s.base_pattern.hash(h);
    s.interface_pattern.hash(h);
    h.add_word(u64::from(s.interface_loops));
    h.add_word(u64::from(s.critical_only) | u64::from(s.everything) << 1 | u64::from(s.auto) << 2);
    hash_f64(h, s.stretch);
    h.add_word(u64::from(s.bridge_no_support));
    hash_f64(h, s.max_bridge_length);
    h.add_word(s.enforce_layers as u64);
    h.add_word(s.walls as u64);
    if let Some(t) = &s.tree {
        h.add_word(1);
        hash_tree(h, t);
    } else {
        h.add_word(0);
    }
}

fn hash_tree(h: &mut FastHash, t: &Tree) {
    hash_f64(h, t.tip_diameter);
    hash_f64(h, t.branch_distance);
    hash_f64(h, t.branch_angle);
    hash_f64(h, t.diameter_angle);
    hash_f64(h, t.branch_radius);
    hash_f64(h, t.max_radius);
    hash_f64(h, t.slow_angle.unwrap_or(-1.0));
    hash_f64(h, t.tip_pitch);
    hash_f64(h, t.brim);
    h.add_word(u64::from(t.hybrid));
}

fn hash_raft(h: &mut FastHash, r: &Raft) {
    h.add_word(r.layers as u64);
    hash_f64(h, r.contact);
    hash_f64(h, r.expansion);
    hash_f64(h, r.first_expansion);
    hash_f64(h, r.first_density);
    hash_support(h, &r.support);
}

pub fn supports_key(
    cfg: &Config,
    cut_keys: &[u64],
    origins: &[(i32, i32)],
    layers_sig: u64,
    masks: &Masks,
) -> u64 {
    let mut h = FastHash::default();
    cut_keys.hash(&mut h);
    origins.hash(&mut h);
    h.add_word(layers_sig);
    h.add_word(masks_hash(masks));
    hash_adjust(&mut h, cfg);
    hash_f64(&mut h, cfg.layer_height);
    hash_f64(&mut h, cfg.first_layer_height);
    hash_f64(&mut h, cfg.first_layer_width);
    if let Some(sup) = &cfg.support {
        h.add_word(1);
        hash_support(&mut h, sup);
    } else {
        h.add_word(0);
    }
    if let Some(raft) = &cfg.raft {
        h.add_word(1);
        hash_raft(&mut h, raft);
    } else {
        h.add_word(0);
    }
    h.finish()
}

fn hash_pattern(h: &mut FastHash, p: Pattern) {
    h.add_word(p as u64);
}

fn hash_fuzzy(h: &mut FastHash, f: Option<Fuzzy>) {
    if let Some(f) = f {
        h.add_word(1);
        let w: u64 = match f.walls {
            FuzzyWhere::Outside => 0,
            FuzzyWhere::Outer => 1,
            FuzzyWhere::All => 2,
        };
        h.add_word(w);
        hash_f64(h, f.thickness);
        hash_f64(h, f.point_distance);
        h.add_word(u64::from(f.first_layer));
        f.noise.hash(h);
        hash_f64(h, f.scale);
        h.add_word(f.octaves as u64);
        hash_f64(h, f.persistence);
    } else {
        h.add_word(0);
    }
}

fn hash_scarf(h: &mut FastHash, s: Option<ScarfSeam>) {
    if let Some(s) = s {
        h.add_word(1);
        let k: u64 = match s.kind {
            ScarfType::Contour => 0,
            ScarfType::ContourAndHole => 1,
        };
        h.add_word(k);
        h.add_word(u64::from(s.conditional));
        h.add_word(u64::from(s.entire_loop));
        h.add_word(u64::from(s.inner_walls));
        hash_f64(h, s.length);
        hash_f64(h, s.start_height);
        h.add_word(s.steps as u64);
        hash_f64(h, s.angle_threshold);
        hash_f64(h, s.overhang_threshold);
        hash_f64(h, s.flow_ratio);
    } else {
        h.add_word(0);
    }
}

fn hash_ironing(h: &mut FastHash, iron: Option<&Ironing>) {
    if let Some(ir) = iron {
        h.add_word(1);
        let w: u64 = match ir.surfaces {
            IronWhere::Top => 0,
            IronWhere::Topmost => 1,
            IronWhere::Solid => 2,
        };
        h.add_word(w);
        hash_f64(h, ir.flow);
        hash_f64(h, ir.spacing);
        hash_f64(h, ir.inset);
        hash_opt_f64(h, ir.angle);
        h.add_word(u64::from(ir.concentric));
    } else {
        h.add_word(0);
    }
}

fn hash_toolpath_cfg(h: &mut FastHash, cfg: &Config) {
    format!("{:?}", cfg.overhang_reverse).hash(h);
    hash_f64(h, cfg.spiral_smooth.unwrap_or(-1.0));
    h.add_word(u64::from(cfg.slow_curled));
    h.add_word(u64::from(cfg.supportless) | u64::from(cfg.pillars) << 1);
    h.add_word(u64::from(cfg.staggered_seams));
    h.add_word(u64::from(cfg.thick_bridges));
    h.add_word(u64::from(cfg.thick_internal_bridges));
    hash_f64(h, cfg.nozzle);
    hash_f64(h, cfg.filter_gap_fill);
    h.add_word(u64::from(cfg.narrow_solid_loops));
    hash_f64(h, cfg.min_length_factor);
    h.add_word(u64::from(cfg.detect_thin_wall));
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
    h.add_word(cfg.wall_loops as u64);
    hash_f64(h, cfg.bridge_angle);
    hash_f64(h, cfg.internal_bridge_angle);
    hash_f64(h, cfg.bridge_density);
    hash_f64(h, cfg.internal_bridge_density);
    h.add_word(u64::from(cfg.infill_first));
    hash_f64(h, cfg.seam_gap);
    cfg.wall_ccw.hash(h);
    h.add_word(u64::from(cfg.one_wall_first_layer));
    hash_fuzzy(h, cfg.fuzzy);
    hash_fuzzy(h, Some(cfg.fuzzy_paint));
    h.add_word(u64::from(cfg.spiral));
    hash_f64(h, cfg.resolution);
    h.add_word(u64::from(cfg.outer_wall_first));
    let seam: u64 = match cfg.seam {
        Seam::Aligned => 0,
        Seam::Back => 1,
        Seam::Random => 2,
    };
    h.add_word(seam);
    hash_scarf(h, cfg.scarf);
    hash_f64(h, cfg.density);
    hash_pattern(h, cfg.sparse_pattern);
    hash_f64(h, cfg.infill_angle);
    hash_f64(h, cfg.solid_angle);
    hash_pattern(h, cfg.top_pattern);
    hash_pattern(h, cfg.bottom_pattern);
    hash_pattern(h, cfg.solid_pattern);
    h.add_word(u64::from(cfg.detect_overhangs));
    let gf: u64 = match cfg.gap_fill {
        GapFill::Everywhere => 0,
        GapFill::TopBottom => 1,
        GapFill::Nowhere => 2,
    };
    h.add_word(gf);
    h.add_word(u64::from(cfg.by_object));
    h.add_word(u64::from(cfg.color_blocks));
    h.add_word(cfg.prime_in as u64);
    hash_f64(h, cfg.nozzle_height);
    hash_f64(h, cfg.clearance_radius);
    hash_f64(h, cfg.clearance_height);
    h.add_word(cfg.skirt_loops as u64);
    hash_f64(h, cfg.skirt_distance);
    h.add_word(cfg.skirt_height as u64);
    hash_f64(h, cfg.min_skirt_length);
    h.add_word(u64::from(cfg.skirt_per_object));
    hash_f64(h, cfg.skirt_start_angle);
    h.add_word(u64::from(cfg.draft_shield));
    h.add_word(u64::from(cfg.draft_single_loop));
    h.add_word(u64::from(cfg.rotate_solid));
    hash_f64(h, cfg.solid_overlap);
    h.add_word(u64::from(cfg.objects_as_listed));
    let brim: u64 = match cfg.brim {
        Brim::None => 0,
        Brim::Outer => 1,
        Brim::Inner => 2,
        Brim::Both => 3,
        Brim::Auto => 4,
        Brim::Ears => 5,
    };
    h.add_word(brim);
    hash_f64(h, cfg.brim_ears_angle);
    hash_f64(h, cfg.brim_ears_detection);
    for ears in &cfg.brim_ears {
        h.add_word(ears.len() as u64);
        for e in ears {
            hash_f64(h, e.x);
            hash_f64(h, e.y);
            hash_f64(h, e.radius);
        }
    }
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
        h.add_word(1);
        hash_support(h, sup);
    } else {
        h.add_word(0);
    }
    if let Some(raft) = &cfg.raft {
        h.add_word(1);
        hash_raft(h, raft);
    } else {
        h.add_word(0);
    }
    if let Some(pt) = &cfg.prime_tower {
        h.add_word(1);
        hash_f64(h, pt.x);
        hash_f64(h, pt.y);
        hash_f64(h, pt.width);
        hash_f64(h, pt.volume);
        hash_f64(h, pt.brim_width);
        hash_f64(h, pt.purge_gap);
        h.add_word(pt.tool.map_or(0, |t| u64::from(t) + 1));
        if let Some(r) = pt.rib {
            hash_f64(h, r.width);
            hash_f64(h, r.extra_length);
            h.add_word(u64::from(r.fillet) + 1);
        }
    } else {
        h.add_word(0);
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
    let mut h = FastHash::default();
    h.add_word(regions_sig);
    h.add_word(supports_sig);
    h.add_word(layers_sig);
    hash_toolpath_cfg(&mut h, cfg);
    h.add_word(region_cfgs.len() as u64);
    for rc in region_cfgs.iter().skip(1) {
        hash_toolpath_cfg(&mut h, rc);
        for t in rc.role_tools {
            h.add_word(t.map_or(0, |t| u64::from(t) + 1));
        }
    }
    for t in [cfg.support_tool, cfg.support_interface_tool] {
        h.add_word(t.map_or(0, |t| u64::from(t) + 1));
    }
    h.add_word(u64::from(cfg.interface_not_for_body));
    cfg.nozzle_of.hash(&mut h);
    for v in [
        cfg.reach_min.0,
        cfg.reach_min.1,
        cfg.reach_max.0,
        cfg.reach_max.1,
    ] {
        hash_f64(&mut h, v);
    }
    object_tool.hash(&mut h);
    h.add_word(color_changes.len() as u64);
    for &(z, slot) in color_changes {
        hash_f64(&mut h, z);
        h.add_word(u64::from(slot));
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
    use std::time::Instant;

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

    #[test]
    fn bench_incremental_benchy() {
        let benchy_path =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../bench-modelos/benchy.stl");
        if !benchy_path.exists() {
            return;
        }
        let loaded = brixell_mesh::load(&benchy_path).expect("benchy loads");
        let base_mesh = loaded[0].mesh.clone();
        let b = base_mesh.bounds().expect("bounds");
        let c = b.center();
        let make_job = |dx: f32, dy: f32| {
            let mut t = Transform::IDENTITY;
            t.m[0][3] = 130.0 - c.x + dx;
            t.m[1][3] = 130.0 - c.y + dy;
            t.m[2][3] = -b.min.z;
            SliceJob {
                objects: vec![PlacedObject {
                    name: "benchy".into(),
                    mesh: base_mesh.transformed(&t),
                    filament: 1,
                    extras: Default::default(),
                }],
                machine: profile("machine", "Anycubic Kobra 4 0.4 nozzle"),
                process: profile("process", "0.20mm Standard @Anycubic Kobra 4 0.4 nozzle"),
                filaments: vec![profile(
                    "filament",
                    "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle",
                )],
                work_dir: std::env::temp_dir().join("brixell-inc-benchy"),
                plate: Default::default(),
            }
        };

        let engine = BrixellEngine::new();
        let cancel = CancelToken::default();
        let print_run = |label: &str, job: &SliceJob| {
            let t0 = Instant::now();
            let (_, stats) = engine.slice_to_string(job, &cancel).unwrap();
            let total = t0.elapsed().as_secs_f64() * 1000.0;
            println!(
                "{label:<22} total {:>6.1} ms | slice {:>5.1} | regions {:>5.1} | sup {:>4.1} | tp {:>5.1} | gcode {:>5.1} | {:.2} g",
                total,
                timing(&stats, "slice"),
                timing(&stats, "regions"),
                timing(&stats, "supports"),
                timing(&stats, "toolpaths"),
                timing(&stats, "gcode"),
                stats.grams,
            );
        };

        let j0 = make_job(0.0, 0.0);
        print_run("cold", &j0);

        let j_move = make_job(35.0, 20.0);
        print_run("move XY (+35,+20)", &j_move);

        let mut j_infill = j0.clone();
        j_infill
            .process
            .insert("sparse_infill_density".into(), Value::String("35%".into()));
        print_run("infill 15%->35%", &j_infill);

        let mut j_seam = j_infill.clone();
        j_seam
            .process
            .insert("seam_position".into(), Value::String("random".into()));
        print_run("seam aligned->random", &j_seam);

        let mut j_speed = j_seam.clone();
        j_speed
            .process
            .insert("outer_wall_speed".into(), Value::String("120".into()));
        print_run("speed 200->120", &j_speed);

        let mut j_walls = j0.clone();
        j_walls
            .process
            .insert("wall_loops".into(), Value::String("4".into()));
        print_run("wall_loops 2->4", &j_walls);
    }
}
