//! Reads the print settings the engine needs from the Orca-format profiles.
//!
//! Profiles keep every value as text ("0.2", "15%", ["205"]), so this module
//! turns them into plain numbers once, with sane defaults for anything missing.

use brixell_core::engine::{BrimEar, Progress, SliceJob};
use serde_json::{Map, Value};

/// Infill patterns the engine draws.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pattern {
    /// Parallel lines, turning 90° each layer (Orca's zig-zag and line).
    Lines,
    /// Parallel lines in the same direction on every layer.
    Aligned,
    /// Two crossing directions on every layer.
    Grid,
    /// Three directions 60° apart crossing at the same points.
    Triangles,
    /// Like triangles, with one direction moved half a pitch (stars).
    Stars,
    /// Three directions that slide with height, making cubes standing on
    /// a corner.
    Cubic,
    /// Wavy lines of a gyroid surface, shifting with height.
    Gyroid,
    /// Zig-zags meeting into hexagons, the same on every layer.
    Honeycomb,
    /// Straight lines that slowly turn 90° with height.
    CrossHatch,
    /// Honeycomb cells closed at the top and bottom.
    Honeycomb3d,
    /// Cubic, dense near the surface and sparse deep inside.
    AdaptiveCubic,
    /// Branches that only hold the roofs.
    Lightning,
    /// Loops following the outline inward.
    Concentric,
    /// Solid lines printed side by side in one direction.
    Monotonic,
    /// Like `Monotonic`, with every line on its own.
    MonotonicLine,
    /// A pattern the engine does not draw yet.
    Unsupported,
}

impl Pattern {
    /// Solid skins only come as lines or loops.
    fn parse_solid(s: &str) -> Self {
        match Self::parse(s) {
            p @ (Self::Monotonic
            | Self::MonotonicLine
            | Self::Lines
            | Self::Aligned
            | Self::Concentric) => p,
            _ => Self::Unsupported,
        }
    }

    fn parse(s: &str) -> Self {
        match s {
            "zig-zag" | "line" | "rectilinear" => Self::Lines,
            "alignedrectilinear" => Self::Aligned,
            "grid" => Self::Grid,
            "triangles" => Self::Triangles,
            "tri-hexagon" => Self::Stars,
            "cubic" => Self::Cubic,
            "gyroid" => Self::Gyroid,
            "honeycomb" => Self::Honeycomb,
            "crosshatch" => Self::CrossHatch,
            "3dhoneycomb" => Self::Honeycomb3d,
            "adaptivecubic" => Self::AdaptiveCubic,
            "lightning" => Self::Lightning,
            "concentric" => Self::Concentric,
            "monotonic" => Self::Monotonic,
            "monotonicline" => Self::MonotonicLine,
            _ => Self::Unsupported,
        }
    }
}

/// Which walls the fuzzy skin roughens.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FuzzyWhere {
    /// Outer walls of the part, not around holes.
    Outside,
    /// Every outer wall, holes too.
    Outer,
    /// All walls.
    All,
}

/// The fan beside the part (`M106 P2`), percent.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AuxFan {
    pub speed: f64,
    /// Speed of the first `first_layers` layers.
    pub first_speed: f64,
    pub first_layers: usize,
    /// It climbs from one to the other until this layer.
    pub full_at: usize,
}

impl AuxFan {
    /// Its speed on layer `index`, 0 to 255.
    pub fn at(&self, index: usize) -> u8 {
        let percent = if index < self.first_layers {
            self.first_speed
        } else if index + 1 < self.full_at && self.full_at > self.first_layers {
            let share =
                (index + 1 - self.first_layers) as f64 / (self.full_at - self.first_layers) as f64;
            self.first_speed + (self.speed - self.first_speed) * share
        } else {
            self.speed
        };
        (percent.clamp(0.0, 100.0) * 2.55).floor() as u8
    }
}

/// Fuzzy skin: wall points jittered sideways at random.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Fuzzy {
    pub walls: FuzzyWhere,
    /// Total sideways range, mm.
    pub thickness: f64,
    /// Mean distance between jittered points, mm.
    pub point_distance: f64,
    pub first_layer: bool,
    pub noise: FuzzyNoise,
    /// Feature size of the noise, mm.
    pub scale: f64,
    pub octaves: usize,
    pub persistence: f64,
}

/// `fuzzy_skin_noise_type`: random jitter or a coherent texture.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum FuzzyNoise {
    Classic,
    Perlin,
    Billow,
    Ridged,
    Voronoi,
}

/// Where thin gaps get a filling line.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GapFill {
    Everywhere,
    TopBottom,
    Nowhere,
}

/// How far the solid shell follows walls that lean (Orca's "ensure vertical
/// shell thickness").
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum VerticalShell {
    /// Only what tops and bottoms ask for.
    None,
    /// Under and over the walls of the next layer.
    Critical,
    /// Half of the shell layers.
    Moderate,
    /// All of the shell layers.
    All,
}

impl VerticalShell {
    /// How many layers away the walls count, for a shell of `shell` layers.
    pub fn reach(self, shell: usize) -> usize {
        match self {
            _ if shell == 0 => 0,
            Self::None => 0,
            Self::Critical => 1,
            Self::Moderate => (shell / 2).max(1),
            Self::All => (shell - 1).max(1),
        }
    }
}

/// Which brim loops go around the first layer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Brim {
    None,
    Outer,
    Inner,
    Both,
    /// Outer brim only on parts tall for their footprint.
    Auto,
    /// Round pieces on the sharp corners only.
    Ears,
}

/// Support settings; `None` in [`Config::support`] when supports are off.
#[derive(Debug, Clone)]
pub struct Support {
    /// Surfaces flatter than this (degrees from horizontal) get support;
    /// 0 means "use [`Support::threshold_overlap`]".
    pub threshold_angle: f64,
    /// With a 0° threshold: a line needs support when less than this share
    /// of its width rests on the layer below.
    pub threshold_overlap: f64,
    pub top_z_distance: f64,
    pub bottom_z_distance: f64,
    pub xy_distance: f64,
    /// XY gap to the part on the first layer only.
    pub first_layer_gap: f64,
    pub top_interface_layers: usize,
    pub bottom_interface_layers: usize,
    pub base_spacing: f64,
    pub interface_spacing: f64,
    /// Line gap of the interface layers that stand on the part.
    pub bottom_interface_spacing: f64,
    pub width: f64,
    pub speed: f64,
    pub interface_speed: f64,
    pub angle: f64,
    pub expansion: f64,
    pub plate_only: bool,
    pub remove_small: bool,
    pub style: SupportStyle,
    pub base_pattern: SupportBase,
    pub interface_pattern: SupportInterface,
    /// The top contact layer is printed as loops.
    pub interface_loops: bool,
    /// Only floating islands and long cantilevers get support.
    pub critical_only: bool,
    /// Support under all that leans past the threshold, as Orca does, also
    /// where the part holds itself (`brixell_support_everything`).
    pub everything: bool,
    /// The engine decides by itself (`brixell_support_auto`): only under what
    /// would fall, with branches that stand on the plate whenever there is a
    /// way to it.
    pub auto: bool,
    /// How far the filament reaches over air (see [`crate::hold::stretch`]).
    pub stretch: f64,
    /// Bridges (held at both ends) shorter than [`Support::max_bridge_length`]
    /// get no support.
    pub bridge_no_support: bool,
    pub max_bridge_length: f64,
    /// Everything that hangs in the first N layers gets support.
    pub enforce_layers: usize,
    /// Loops around each base island.
    pub walls: usize,
    /// Branches instead of columns (`tree(auto)`).
    pub tree: Option<Tree>,
}

impl Default for Support {
    fn default() -> Self {
        Self {
            threshold_angle: 30.0,
            threshold_overlap: 0.5,
            top_z_distance: 0.2,
            bottom_z_distance: 0.2,
            xy_distance: 0.35,
            first_layer_gap: 0.35,
            top_interface_layers: 2,
            bottom_interface_layers: 2,
            base_spacing: 2.5,
            interface_spacing: 0.5,
            bottom_interface_spacing: 0.5,
            width: 0.42,
            speed: 150.0,
            interface_speed: 80.0,
            angle: 0.0,
            expansion: 0.0,
            plate_only: false,
            remove_small: true,
            style: SupportStyle::Default,
            base_pattern: SupportBase::Default,
            interface_pattern: SupportInterface::Auto,
            interface_loops: false,
            everything: true,
            auto: false,
            stretch: 1.0,
            critical_only: false,
            bridge_no_support: false,
            max_bridge_length: 0.0,
            enforce_layers: 0,
            walls: 1,
            tree: None,
        }
    }
}

/// `support_style`: how columns or branches are shaped.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SupportStyle {
    Default,
    /// Columns closed into blocks that follow the support grid.
    Grid,
    /// Columns that follow the overhang's outline.
    Snug,
    TreeSlim,
    TreeStrong,
    /// Columns under wide flat overhangs, branches elsewhere.
    TreeHybrid,
    Organic,
}

impl SupportStyle {
    fn parse(s: &str) -> Self {
        match s {
            "grid" => Self::Grid,
            "snug" => Self::Snug,
            "tree_slim" => Self::TreeSlim,
            "tree_strong" => Self::TreeStrong,
            "tree_hybrid" => Self::TreeHybrid,
            "organic" => Self::Organic,
            _ => Self::Default,
        }
    }
}

/// `support_base_pattern`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SupportBase {
    Default,
    Rectilinear,
    /// Lines that cross every other layer.
    RectilinearGrid,
    Honeycomb,
    /// Sparse lines, half as many.
    Lightning,
    /// Only the loops around each island.
    Hollow,
}

impl SupportBase {
    fn parse(s: &str) -> Self {
        match s {
            "rectilinear" => Self::Rectilinear,
            "rectilinear-grid" => Self::RectilinearGrid,
            "honeycomb" => Self::Honeycomb,
            "lightning" => Self::Lightning,
            "hollow" => Self::Hollow,
            _ => Self::Default,
        }
    }
}

/// `support_interface_pattern`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SupportInterface {
    /// Lines turning 90° each layer (rectilinear interlaced).
    Auto,
    /// Lines in the same direction on every layer.
    Rectilinear,
    Concentric,
    RectilinearInterlaced,
    /// Lines both ways on every layer.
    Grid,
}

impl SupportInterface {
    fn parse(s: &str) -> Self {
        match s {
            "rectilinear" => Self::Rectilinear,
            "concentric" => Self::Concentric,
            "rectilinear_interlaced" => Self::RectilinearInterlaced,
            "grid" => Self::Grid,
            _ => Self::Auto,
        }
    }
}

#[derive(Debug, Clone)]
pub struct Tree {
    pub tip_diameter: f64,
    /// Branches farther apart than this do not merge.
    pub branch_distance: f64,
    /// Steepest lean of a branch from vertical (degrees).
    pub branch_angle: f64,
    /// How fast a branch thickens going down (degrees).
    pub diameter_angle: f64,
    /// Radius a branch takes right below its slender neck, mm.
    pub branch_radius: f64,
    /// Thickest a branch gets (radius), mm.
    pub max_radius: f64,
    /// Lean allowed when a branch only gathers with others, not dodging the
    /// part (degrees); `None` = the branch angle.
    pub slow_angle: Option<f64>,
    /// Tip grid pitch as a share of half the branch distance.
    pub tip_pitch: f64,
    /// Extra radius of each trunk on the first layer, mm.
    pub brim: f64,
    /// Columns under wide flat overhangs.
    pub hybrid: bool,
}

impl Default for Tree {
    fn default() -> Self {
        Self {
            tip_diameter: 0.8,
            branch_distance: 5.0,
            branch_angle: 45.0,
            diameter_angle: 5.0,
            branch_radius: 0.4,
            max_radius: 3.0,
            slow_angle: None,
            tip_pitch: 1.0,
            brim: 0.6,
            hybrid: false,
        }
    }
}

/// A raft: support-like layers under the parts, which then start a small
/// gap above it.
#[derive(Debug, Clone)]
pub struct Raft {
    pub layers: usize,
    /// Gap between the raft's top and the part, mm.
    pub contact: f64,
    /// How far the raft reaches past the part's first layer, mm.
    pub expansion: f64,
    /// More of it on the raft's own first layer, mm.
    pub first_expansion: f64,
    /// Density of the raft's first layer, 1 = solid.
    pub first_density: f64,
    /// The support settings it is drawn with.
    pub support: Support,
}

/// `brixell_prime_in`: what a new colour prints first (see `prime.rs`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PrimeIn {
    Tower,
    Inside,
    Brix,
}

/// The tower beside the print where a new colour primes after a change.
#[derive(Debug, Clone)]
pub struct PrimeTower {
    /// Front-left corner on the bed.
    pub x: f64,
    pub y: f64,
    pub width: f64,
    /// Filament primed into the tower after each change, mm³.
    pub volume: f64,
    pub brim_width: f64,
    /// Purge speed, mm/s.
    pub speed: f64,
    /// Speed of the walls and the light part, mm/s.
    pub max_speed: f64,
    /// Flow of the tower's lines, 1 = as computed.
    pub extra_flow: f64,
    /// Gap of the purge lines, in line widths.
    pub purge_gap: f64,
    /// Filament of the outline and the light part (`None`: the first one
    /// that reaches the tower on each layer).
    pub tool: Option<u8>,
    /// Ribs along the diagonals that brace a tall tower.
    pub rib: Option<Rib>,
}

#[derive(Debug, Clone, Copy)]
pub struct Rib {
    pub width: f64,
    /// How far the ribs reach past the corners, mm.
    pub extra_length: f64,
    /// Rounded corners.
    pub fillet: bool,
}

#[derive(Debug, Clone, Copy)]
pub struct ThinWalls {
    /// Thinner parts are left out, mm.
    pub min_feature: f64,
    /// A thin part prints at least this wide, mm.
    pub min_bead: f64,
    /// Distance over which bead width transitions smoothly, mm.
    pub transition_length: f64,
    /// Threshold angle for transitioning between wall counts, degrees.
    pub transition_angle: f64,
    /// Deviation filter for minor width fluctuations, mm.
    pub transition_filter: f64,
    /// [`ThinWalls::min_bead`] on the first layer, mm.
    pub first_layer_min_bead: f64,
}

/// Which surfaces get ironed: the nozzle passes again over them with a
/// trickle of plastic to smooth them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IronWhere {
    /// Every top surface.
    Top,
    /// Only the top of each part.
    Topmost,
    /// Every solid surface.
    Solid,
}

#[derive(Debug, Clone)]
pub struct Ironing {
    pub surfaces: IronWhere,
    /// Share of a normal line's plastic (0–1).
    pub flow: f64,
    pub spacing: f64,
    pub speed: f64,
    /// Kept away from the edges by this much; 0 means half a top line.
    pub inset: f64,
    /// Fixed direction, or `None` for across the top lines.
    pub angle: Option<f64>,
    /// Loops going in from the edge instead of lines.
    pub concentric: bool,
}

/// Where wall loops start (`seam_position`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Seam {
    /// Hidden in corners, lined up layer after layer.
    Aligned,
    /// At the back of each part.
    Back,
    /// Somewhere different on every layer.
    Random,
}

/// Which contours receive a scarf seam ramp (`seam_slope_type`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScarfType {
    Contour,
    ContourAndHole,
}

/// Progressive Z + E ramp along wall seams to eliminate visible vertical scars.
#[derive(Debug, Clone, Copy)]
pub struct ScarfSeam {
    pub kind: ScarfType,
    /// Skip scarf when the seam already sits in a sharp corner (> 45°).
    pub conditional: bool,
    /// Ramp over the full loop perimeter instead of `length`.
    pub entire_loop: bool,
    pub inner_walls: bool,
    /// Target ramp length, mm.
    pub length: f64,
    /// Starting height/flow share of the layer (0.0..=0.5).
    pub start_height: f64,
    pub steps: usize,
    /// Fastest the ramps print, mm/s; 0 keeps the wall's speed.
    pub speed: f64,
    /// Conditional: a seam corner sharper than this (degrees, inside angle)
    /// already hides the seam.
    pub angle_threshold: f64,
    /// Conditional: loops hanging more than this share of a line skip it.
    pub overhang_threshold: f64,
    /// Flow of the ramps, 1 = as computed.
    pub flow_ratio: f64,
}

/// Cornering speed (jerk) per kind of line, mm/s; written only when the
/// profile sets a default (`default_jerk > 0`), as Orca does.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Jerks {
    pub default: f64,
    pub outer: f64,
    pub inner: f64,
    pub infill: f64,
    pub top: f64,
    pub first_layer: f64,
    pub travel: f64,
}

/// Holes and loops this small print at their own speed.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SmallPerimeter {
    /// Loops up to this radius count as small, mm.
    pub radius: f64,
    /// mm/s.
    pub speed: f64,
}

/// Round holes printed as polygons with few sides (Nophead's polyholes),
/// which come out closer to their size.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Polyholes {
    /// How far points may stray from the circle and still count, mm, or a
    /// share of the radius when `relative`.
    pub threshold: f64,
    pub relative: bool,
    /// Turn the polygon a little on every layer.
    pub twisted: bool,
}

/// Fills what hangs too far with a cone of plastic below it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PrintableOverhang {
    /// Steepest overhang left alone, degrees from vertical.
    pub angle: f64,
    /// Holes in the base up to this area stay open, mm² (0 fills them all).
    pub hole_area: f64,
}

#[derive(Debug, Clone)]
pub struct Config {
    /// Not a setting: where the steps of this slice are counted.
    pub progress: Progress,
    // Layers
    pub layer_height: f64,
    pub first_layer_height: f64,
    pub max_height: f64,
    // Widths (mm)
    pub first_layer_width: f64,
    pub outer_wall_width: f64,
    pub inner_wall_width: f64,
    pub sparse_width: f64,
    /// Sparse infill ends follow the wall this far (mm) when they cannot
    /// join a neighbour (`infill_anchor`).
    pub infill_anchor: f64,
    /// Longest stretch of wall (mm) used to join two sparse lines.
    pub infill_anchor_max: f64,
    pub solid_width: f64,
    pub top_width: f64,
    // Walls and shells
    pub wall_loops: usize,
    /// Variable-width walls (`wall_generator = arachne`): parts thinner
    /// than a wall still print, as one line as wide as the part.
    pub thin_walls: Option<ThinWalls>,
    pub top_layers: usize,
    pub bottom_layers: usize,
    pub infill_overlap: f64,
    pub elephant_foot: f64,
    /// Layers the elephant foot compensation fades out over.
    pub elephant_foot_layers: usize,
    /// Grow outlines (`contour`) and holes (`hole`) by this much, mm.
    pub xy_contour: f64,
    pub xy_hole: f64,
    /// Flow of the top and bottom skins.
    pub top_flow: f64,
    pub bottom_flow: f64,
    /// Layers the speed climbs over, from the first layer's to normal.
    pub slow_down_layers: usize,
    /// Fixed bridge directions (0 = pick the best), degrees.
    pub bridge_angle: f64,
    pub internal_bridge_angle: f64,
    /// Bridge line density, 1 = solid.
    pub bridge_density: f64,
    pub internal_bridge_density: f64,
    /// How much each wall loop stops short of closing, so the seam does not bulge, mm.
    pub seam_gap: f64,
    /// Inner walls keep clear of the outer one, which then keeps its exact size.
    pub precise_outer_wall: bool,
    /// Print the infill of an island before its walls.
    pub infill_first: bool,
    /// Which way walls go round: None keeps outlines counter-clockwise
    /// and holes clockwise.
    pub wall_ccw: Option<bool>,
    /// The first layer gets a single wall.
    pub one_wall_first_layer: bool,
    /// One wall more on every other layer, interlocking the walls.
    pub alternate_extra_wall: bool,
    /// Parts of a layer that nothing covers get one wall, so the top skin
    /// has room; only top areas at least `min_top_width` wide count.
    pub one_wall_top: bool,
    pub min_top_width: f64,
    /// Parts too thin for two lines print as one line (classic walls).
    pub detect_thin_wall: bool,
    /// On odd layers, walls over an overhang go the other way round, when
    /// more of their width hangs than this (%); `.1` only holes.
    pub overhang_reverse: Option<(u8, bool)>,
    /// Inner wall seams step back a little more for each wall going in.
    pub staggered_seams: bool,
    /// Bridges as round strands one nozzle wide.
    pub thick_bridges: bool,
    pub thick_internal_bridges: bool,
    /// `enable_extra_bridge_layer`: a second bridge layer, across the first,
    /// over external bridges and over internal ones.
    pub extra_bridge: (bool, bool),
    /// `extra_perimeters_on_overhangs`: overhang skin held on one side only
    /// is printed as curves growing out from what holds it.
    pub overhang_perimeters: bool,
    /// `brixell_supportless`: print without any support. Supports are off,
    /// and skin over air is printed as arcs grown from what holds it (see
    /// `supportless.rs`).
    pub supportless: bool,
    /// `brixell_supportless_pillars`: thin pillars under what starts in mid
    /// air, where nothing else can begin.
    pub pillars: bool,
    /// `infill_combination`: sparse infill is printed once every few layers,
    /// as thick as those layers together, up to this height (mm).
    pub infill_combination: Option<f64>,
    /// `reduce_crossing_wall`: travels go around outer walls.
    pub avoid_walls: bool,
    /// `max_travel_detour_distance`: how much longer such a travel may be,
    /// mm, or a share of the straight travel when the bool is set; 0 is any.
    pub max_detour: (f64, bool),
    pub nozzle: f64,
    /// Gap fill lines shorter than this are left out, mm.
    pub filter_gap_fill: f64,
    /// Narrow internal solid areas print as loops (`detect_narrow_internal_solid_infill`).
    pub narrow_solid_loops: bool,
    /// Variable-width beads shorter than this many widths are dropped.
    pub min_length_factor: f64,
    /// Holes are filled (`slicing_mode = close_holes`).
    pub close_holes: bool,
    /// Cracks narrower than twice this close when slicing, mm.
    pub closing_radius: f64,
    pub polyholes: Option<Polyholes>,
    pub printable_overhang: Option<PrintableOverhang>,
    /// The last layers stretch or shrink so the top lands at the model's height.
    pub precise_z: bool,
    /// Rough outer surface, when on.
    pub fuzzy: Option<Fuzzy>,
    /// How walls painted to print rough do it.
    pub fuzzy_paint: Fuzzy,
    /// Vase mode: the single wall spirals up above the bottom layers.
    pub spiral: bool,
    pub resolution: f64,
    /// `enable_arc_fitting`: curves written as G2/G3.
    pub arc_fitting: bool,
    pub outer_wall_first: bool,
    pub seam: Seam,
    /// Progressive scarf seam ramp, when enabled (`seam_slope_type != "none"`).
    pub scarf: Option<ScarfSeam>,
    // Infill
    pub density: f64,
    pub sparse_pattern: Pattern,
    /// The profile's name for it, to say which one is not drawn yet.
    pub sparse_pattern_name: String,
    pub infill_angle: f64,
    pub solid_angle: f64,
    /// Patterns of the top skin, the bottom skin and the solid inside.
    pub top_pattern: Pattern,
    pub bottom_pattern: Pattern,
    pub solid_pattern: Pattern,
    pub min_sparse_area: f64,
    pub vertical_shell: VerticalShell,
    // Speeds (mm/s)
    pub outer_wall_speed: f64,
    pub inner_wall_speed: f64,
    pub sparse_speed: f64,
    pub solid_speed: f64,
    pub top_speed: f64,
    pub first_layer_speed: f64,
    pub first_layer_infill_speed: f64,
    pub travel_speed: f64,
    pub first_layer_travel_speed: f64,
    pub max_volumetric: f64,
    pub detect_overhangs: bool,
    pub gap_fill: GapFill,
    pub support: Option<Support>,
    /// Limits of a variable layer height (the machine's).
    pub min_layer_height: f64,
    pub max_layer_height: f64,
    /// The support settings even when supports are off (support enforcers
    /// still ask for them).
    pub support_rules: Support,
    /// Raft under the parts, when on.
    pub raft: Option<Raft>,
    /// Print each object whole, one after another.
    pub by_object: bool,
    /// Room the print head needs around and above a finished object, mm.
    pub clearance_radius: f64,
    pub clearance_height: f64,
    /// `brixell_color_blocks`: parts of different colours grow in turns, a
    /// few layers each, to change filament less (see `sequence.rs`).
    pub color_blocks: bool,
    /// How far the bare nozzle sticks out of the print head, mm.
    pub nozzle_height: f64,
    // Skirt and brim
    pub skirt_loops: usize,
    pub skirt_distance: f64,
    pub skirt_height: usize,
    pub skirt_speed: f64,
    pub min_skirt_length: f64,
    /// One skirt around each object instead of one around everything.
    pub skirt_per_object: bool,
    /// Where each skirt loop starts, degrees around its middle (0 = +X).
    pub skirt_start_angle: f64,
    /// The skirt goes up the whole print as a wall against drafts.
    pub draft_shield: bool,
    /// Above the skirt height, the draft shield is one loop.
    pub draft_single_loop: bool,
    /// Speed of walls with nothing at all under them, mm/s (0: bridge speed).
    pub overhang_totally_speed: f64,
    /// Overhang speeds in steps, without blending between them.
    pub overhang_classic: bool,
    /// Solid infill turns 90° every layer.
    pub rotate_solid: bool,
    /// How far solid infill reaches into the walls, mm.
    pub solid_overlap: f64,
    /// Objects print in their list order on each layer.
    pub objects_as_listed: bool,
    /// Flow of short solid lines: (length mm, factor) going up.
    pub small_area_flow: Vec<(f64, f64)>,
    /// Vase mode: flow at the start of the spiral and at its end (0–1).
    pub spiral_start_flow: f64,
    /// `spiral_mode_smooth`: each spiral loop slides from the loop below to
    /// its own outline, moving points at most this far (mm).
    pub spiral_smooth: Option<f64>,
    pub spiral_end_flow: f64,
    pub brim: Brim,
    pub brim_width: f64,
    pub brim_gap: f64,
    /// Corners sharper than this (degrees) get an ear.
    pub brim_ears_angle: f64,
    /// How far along the outline a corner is looked at, mm: a rounded one
    /// counts as one corner.
    pub brim_ears_detection: f64,
    /// Ears put by hand on each object, filled in by the slicer.
    pub brim_ears: Vec<Vec<BrimEar>>,
    pub gap_speed: f64,
    /// Wall speed by overhang, ¼ to 4/4 of the width in the air (0 = normal).
    pub overhang_speeds: [f64; 4],
    pub bridge_speed: f64,
    pub bridge_flow: f64,
    pub bridge_accel: f64,
    pub internal_bridge_speed: f64,
    pub internal_bridge_flow: f64,
    /// Fan (%) while printing overhangs and bridges.
    pub overhang_fan: Option<f64>,
    /// The hang (see [`crate::overhang::Support::hang`]) from
    /// which walls get that fan.
    pub overhang_fan_from: u8,
    // Accelerations (mm/s²)
    pub outer_wall_accel: f64,
    pub inner_wall_accel: f64,
    pub sparse_accel: f64,
    pub solid_accel: f64,
    pub top_accel: f64,
    pub travel_accel: f64,
    /// For lines without their own setting (supports).
    pub default_accel: f64,
    pub first_layer_accel: f64,
    pub max_accel: f64,
    pub square_corner_velocity: f64,
    /// What each axis can do, on Marlin-like firmware; Klipper has only the
    /// cornering speed above.
    pub axes: Option<crate::planner::Limits>,
    /// Heating, homing and levelling before the start code's own moves, s.
    pub prepare_seconds: f64,
    /// Share of the acceleration the printer may use to reach cruise speed
    /// on short moves (Klipper's accel-to-decel / minimum cruise ratio);
    /// `None` leaves the printer's own.
    pub accel_to_decel: Option<f64>,
    // Retraction
    pub retract_length: f64,
    pub retract_speed: f64,
    pub deretract_speed: f64,
    pub retract_min_travel: f64,
    pub retract_on_layer_change: bool,
    pub z_hop: f64,
    /// Slope of the lift when hopping (degrees); 0 lifts straight up.
    pub travel_slope: f64,
    /// Wipe: retract while moving back over the line just printed.
    pub wipe: bool,
    pub wipe_distance: f64,
    pub wipe_speed: f64,
    /// Share of the retraction done before the wipe starts (0–1).
    pub retract_before_wipe: f64,
    pub z_speed: f64,
    // Filament
    pub filament_diameter: f64,
    pub density_g_cm3: f64,
    pub flow_ratio: f64,
    pub nozzle_temp: f64,
    pub first_layer_nozzle_temp: f64,
    pub bed_temp: f64,
    pub first_layer_bed_temp: f64,
    pub filament_type: String,
    // Cooling
    pub fan_off_layers: usize,
    pub fan_min: f64,
    pub fan_max: f64,
    pub fan_cooling_layer_time: f64,
    pub slow_down: bool,
    pub slow_down_layer_time: f64,
    pub slow_down_min_speed: f64,
    // Machine
    /// The bed, its front left at zero.
    pub bed_min: (f64, f64),
    pub bed_max: (f64, f64),
    /// Where the printer's own zero puts that front left (a delta has its
    /// zero in the middle). Added to every X and Y of the G-code.
    pub origin: (f64, f64),
    /// Bambu Lab's firmware: its start code heats and loads the filament by
    /// itself, and its screen reads marks of its own.
    pub bambu: bool,
    /// Nozzles on the head, and the one this filament prints with (0 is the
    /// left one).
    pub extruders: usize,
    pub nozzle_at: usize,
    /// The part of the bed, as `bed_min` and `bed_max`, that every nozzle
    /// this print uses reaches: where its tower may stand.
    pub reach_min: (f64, f64),
    pub reach_max: (f64, f64),
    /// The nozzle of every filament of the plate; empty with one nozzle.
    pub nozzle_of: Vec<usize>,
    /// Run after each layer change for the printer's timelapse camera.
    pub timelapse_gcode: String,
    /// `timelapse_type` smooth: the head leaves the part for each picture,
    /// to the prime tower or the back right corner, so the part shows whole.
    pub timelapse_smooth: bool,
    /// `max_volumetric_extrusion_rate_slope`: how fast the flow may change,
    /// mm³/s², and the longest piece a ramp is drawn with, mm.
    pub flow_slope: Option<(f64, f64)>,
    /// `slowdown_for_curled_perimeters`: walls over the edge of an overhang
    /// on the layer below, which curls up as it cools, slow down as over a
    /// half-hanging line.
    pub slow_curled: bool,
    /// `interlocking_beam`: parts of different filaments that touch reach
    /// into each other in beams (see `interlock.rs`).
    pub interlock: Option<crate::interlock::Beams>,
    pub aux_fan: Option<AuxFan>,
    /// Chamber fan, percent: while printing and once done.
    pub exhaust_fan: Option<(f64, f64)>,
    /// Chamber temperature to ask for, when nothing in the start code does.
    pub chamber_temp: f64,
    /// Filament the printer pushes while it feels for a new one, mm.
    pub grab_length: f64,
    pub start_gcode: String,
    pub end_gcode: String,
    pub before_layer_gcode: String,
    pub layer_gcode: String,
    pub emit_m73: bool,
    pub klipper: bool,
    /// Label objects so Klipper can skip one mid-print.
    pub exclude_object: bool,
    /// The same for Bambu Lab's printers, which have marks of their own.
    pub skip_marks: bool,
    /// `; printing object` comments around each object (`gcode_label_objects`).
    pub label_objects: bool,
    /// A short note after moves that are not lines (`gcode_comments`).
    pub gcode_comments: bool,
    /// `N1 ` before each command (`gcode_add_line_number`).
    pub line_numbers: bool,
    pub jerk: Option<Jerks>,
    /// Kind of firmware, for the jerk command.
    pub flavor: String,
    /// Moves inside the infill skip the retraction (`reduce_infill_retraction`).
    pub reduce_infill_retraction: bool,
    /// Wipe at the speed of the line just printed (`role_based_wipe_speed`).
    pub role_wipe_speed: bool,
    /// After a closed wall, the nozzle glides on over its start (`wipe_on_loops`).
    pub wipe_on_loops: bool,
    /// The outer wall's filament comes back a little inside the part
    /// (`wipe_before_external_loop`).
    pub wipe_before_outer: bool,
    pub small_perimeter: Option<SmallPerimeter>,
    /// `M201`…`M205` lines with the printer's limits, when the profile asks.
    pub machine_limits: Option<String>,
    pub pressure_advance: Option<f64>,
    pub filament_start_gcode: String,
    pub filament_end_gcode: String,
    // Several colours
    pub change_filament_gcode: String,
    pub prime_tower: Option<PrimeTower>,
    pub prime_in: PrimeIn,
    pub ironing: Option<Ironing>,
    /// Pictures for the printer's screen, such as `230x110/PNG`.
    pub thumbnails: String,
    /// Purge between filaments, mm³, row = from, column = to.
    pub flush_volumes: Vec<f64>,
    pub flush_multiplier: f64,
    /// Filament (slot from 0) of walls, sparse infill and solid infill where
    /// an object's or modifier's own settings choose one.
    pub role_tools: [Option<u8>; 3],
    /// Filament of supports and of their interface (`None`: whatever is
    /// loaded).
    pub support_tool: Option<u8>,
    pub support_interface_tool: Option<u8>,
    /// Keep the interface filament out of the support body when another one
    /// is loaded.
    pub interface_not_for_body: bool,
    /// Painted colours reach this far in from the outline, mm (0: all the way).
    pub paint_max_width: f64,
    /// Every other layer the paint goes this much deeper, mm.
    pub paint_interlock_depth: f64,
}

/// One profile value as text: the first item when it is a list.
fn text<'a>(map: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    match map.get(key)? {
        Value::String(s) => Some(s.as_str()),
        Value::Array(items) => items.first().and_then(Value::as_str),
        _ => None,
    }
}

fn number(map: &Map<String, Value>, key: &str) -> Option<f64> {
    match map.get(key)? {
        Value::Number(n) => n.as_f64(),
        Value::Array(items) => match items.first()? {
            Value::Number(n) => n.as_f64(),
            Value::String(s) => s.trim().trim_end_matches('%').parse().ok(),
            _ => None,
        },
        Value::String(s) => s.trim().trim_end_matches('%').parse().ok(),
        _ => None,
    }
}

/// The three profile layers, looked up filament → process → machine, the way
/// Orca lets the filament override print values.
struct Lookup<'a> {
    process: &'a Map<String, Value>,
    machine: &'a Map<String, Value>,
    filament: Option<&'a Map<String, Value>>,
}

impl Lookup<'_> {
    fn maps(&self) -> impl Iterator<Item = &Map<String, Value>> {
        self.filament
            .into_iter()
            .chain([self.process, self.machine])
    }

    fn num(&self, key: &str, default: f64) -> f64 {
        self.maps().find_map(|m| number(m, key)).unwrap_or(default)
    }

    fn is_percent(&self, key: &str) -> bool {
        self.maps()
            .find_map(|m| text(m, key))
            .is_some_and(|s| s.trim().ends_with('%'))
    }

    /// A value that may be given as a percentage of `base`.
    fn num_or_percent(&self, key: &str, base: f64, default: f64) -> f64 {
        let v = self.num(key, default);
        if self.is_percent(key) {
            base * v / 100.0
        } else {
            v
        }
    }

    /// "a,b" pairs of a list value, such as a flow model.
    fn pairs(&self, key: &str) -> Vec<(f64, f64)> {
        let Some(v) = self.maps().find_map(|m| m.get(key)) else {
            return Vec::new();
        };
        let items: Vec<&str> = match v {
            Value::Array(items) => items.iter().filter_map(Value::as_str).collect(),
            Value::String(s) => s.split(['\n', ';']).collect(),
            _ => Vec::new(),
        };
        let mut out: Vec<(f64, f64)> = items
            .iter()
            .filter_map(|t| {
                let (a, b) = t.trim().split_once(',')?;
                Some((a.trim().parse().ok()?, b.trim().parse().ok()?))
            })
            .collect();
        out.sort_by(|a, b| a.0.total_cmp(&b.0));
        out
    }

    /// Every number of a list value, such as a matrix.
    fn list(&self, key: &str) -> Vec<f64> {
        let Some(v) = self.maps().find_map(|m| m.get(key)) else {
            return Vec::new();
        };
        let item = |v: &Value| match v {
            Value::Number(n) => n.as_f64(),
            Value::String(s) => s.trim().parse().ok(),
            _ => None,
        };
        match v {
            Value::Array(items) => items.iter().filter_map(item).collect(),
            Value::String(s) => s.split(',').filter_map(|p| p.trim().parse().ok()).collect(),
            _ => Vec::new(),
        }
    }

    fn str(&self, key: &str) -> Option<&str> {
        self.maps().find_map(|m| text(m, key))
    }

    fn flag(&self, key: &str, default: bool) -> bool {
        match self.str(key) {
            Some(s) => matches!(s.trim(), "1" | "true"),
            None => self
                .maps()
                .find_map(|m| m.get(key).and_then(Value::as_bool))
                .unwrap_or(default),
        }
    }

    fn count(&self, key: &str, default: usize) -> usize {
        let v = self.num(key, default as f64);
        if v.is_finite() && v > 0.0 {
            v.round() as usize
        } else {
            0
        }
    }
}

/// The filament's own value wins when it is set ("nil" means "use the printer's").
fn filament_override(f: Option<&Map<String, Value>>, key: &str) -> Option<f64> {
    let f = f?;
    if text(f, key).is_some_and(|s| s.trim() == "nil") {
        return None;
    }
    number(f, key)
}

/// Feature filaments, in [`Config::role_tools`] order. They count only in an
/// object's or modifier's own settings.
pub const ROLE_FILAMENT_KEYS: [&str; 3] = [
    "wall_filament",
    "sparse_infill_filament",
    "solid_infill_filament",
];

/// Settings the engine does not follow yet, with the value that changes
/// nothing. A job that sets one of them otherwise is refused, so the app
/// slices it with Orca instead of quietly printing something else.
const NOT_YET: &[(&str, &str)] = &[];

/// The first setting of `job` the engine cannot follow yet, if any.
pub fn not_followed(job: &SliceJob) -> Option<String> {
    let l = Lookup {
        process: &job.process,
        machine: &job.machine,
        filament: job.filaments.first(),
    };
    for &(key, neutral) in NOT_YET {
        let Some(value) = l.str(key) else { continue };
        let same = match (
            value.trim().trim_end_matches('%').parse::<f64>(),
            neutral.parse::<f64>(),
        ) {
            (Ok(a), Ok(b)) => (a - b).abs() < 1e-9,
            _ => value.trim() == neutral,
        };
        if !same {
            return Some(format!("{key} = {value}"));
        }
    }
    if l.str("slicing_mode") == Some("even_odd") {
        return Some("slicing_mode = even_odd".into());
    }
    let scripts = job.process.get("post_process").and_then(Value::as_array);
    if scripts.is_some_and(|s| {
        s.iter()
            .any(|v| v.as_str().is_some_and(|t| !t.trim().is_empty()))
    }) {
        return Some("post_process".into());
    }
    None
}

impl Config {
    /// Leaves the tower only what the nozzle of `other` reaches as well.
    pub fn share_reach(&mut self, other: &Self) {
        let (lo, hi) = (other.reach_min, other.reach_max);
        self.reach_min = (self.reach_min.0.max(lo.0), self.reach_min.1.max(lo.1));
        self.reach_max = (self.reach_max.0.min(hi.0), self.reach_max.1.min(hi.1));
    }

    pub fn from_job(job: &SliceJob) -> Self {
        let filament = job.filaments.first();
        let l = Lookup {
            process: &job.process,
            machine: &job.machine,
            filament,
        };
        let fuzzy_paint = Fuzzy {
            walls: FuzzyWhere::Outer,
            thickness: l.num("fuzzy_skin_thickness", 0.3).max(0.0),
            point_distance: l.num("fuzzy_skin_point_distance", 0.8).max(0.05),
            first_layer: l.flag("fuzzy_skin_first_layer", false),
            noise: match l.str("fuzzy_skin_noise_type").unwrap_or("classic") {
                "perlin" => FuzzyNoise::Perlin,
                "billow" => FuzzyNoise::Billow,
                "ridgedmulti" => FuzzyNoise::Ridged,
                "voronoi" => FuzzyNoise::Voronoi,
                _ => FuzzyNoise::Classic,
            },
            scale: l.num("fuzzy_skin_scale", 1.0).clamp(0.05, 100.0),
            octaves: l.count("fuzzy_skin_octaves", 4).clamp(1, 10),
            persistence: l.num("fuzzy_skin_persistence", 0.5).clamp(0.0, 1.0),
        };
        let fuzzy = match l.str("fuzzy_skin") {
            Some("external") => Some(FuzzyWhere::Outside),
            Some("all") => Some(FuzzyWhere::Outer),
            Some("allwalls") => Some(FuzzyWhere::All),
            _ => None,
        }
        .map(|walls| Fuzzy {
            walls,
            ..fuzzy_paint
        });

        let nozzle = l.num("nozzle_diameter", 0.4);
        let line_width = {
            let w = l.num_or_percent("line_width", nozzle, nozzle * 1.05);
            if w > 0.0 { w } else { nozzle * 1.05 }
        };
        let width = |key: &str| {
            let w = l.num_or_percent(key, nozzle, 0.0);
            if w > 0.0 { w } else { line_width }
        };
        let layer_height = l.num("layer_height", 0.2).clamp(0.02, nozzle * 0.9);
        let first_layer_height = {
            let h = l.num("initial_layer_print_height", layer_height);
            if h > 0.0 { h } else { layer_height }
        };

        let inner_wall_width = width("inner_wall_line_width");
        let shell_layers = |layers: &str, thickness: &str| {
            let n = l.count(layers, 3);
            let t = l.num(thickness, 0.0);
            if n == 0 {
                return 0;
            }
            let by_thickness = if t > 0.0 {
                (t / layer_height - 1e-6).ceil() as usize
            } else {
                0
            };
            n.max(by_thickness)
        };

        let (origin, far) = bed_box(job.machine.get("printable_area"));
        let (bed_min, bed_max) = ((0.0, 0.0), (far.0 - origin.0, far.1 - origin.1));
        let nozzle_at = filament.map_or_else(
            || brixell_core::vendor::main_extruder(&job.machine),
            |f| brixell_core::vendor::nozzle_of(&job.machine, f),
        );
        let (reach_min, reach_max) = brixell_core::profiles::nozzle_reach(&job.machine, nozzle_at)
            .map_or((bed_min, bed_max), |[x0, y0, x1, y1]| {
                (
                    (x0 - origin.0, y0 - origin.1),
                    (x1 - origin.0, y1 - origin.1),
                )
            });
        // The app shows and edits one bed temperature, `hot_plate_temp`.
        let bed_key = l
            .str("curr_bed_type")
            .map_or("hot_plate_temp", bed_temp_key);
        let bed_temp = l.num(bed_key, l.num("textured_plate_temp", 60.0));
        let first_layer_bed_temp = l.num(&format!("{bed_key}_initial_layer"), bed_temp);

        let vendor = l.str(brixell_core::vendor::VENDOR_KEY).unwrap_or("");
        let bambu = vendor == "Bambu Lab"
            || l.str("printer_model")
                .is_some_and(|m| m.starts_with("Bambu Lab"));
        // Some filaments bring slower overhangs than the process.
        let own_overhangs = filament
            .and_then(|f| number(f, "override_process_overhang_speed"))
            .is_some_and(|v| v > 0.5);
        let overhang = |key: &str, default: f64| {
            let own = format!("filament_{key}");
            filament
                .filter(|_| own_overhangs)
                .and_then(|f| number(f, &own))
                .unwrap_or_else(|| l.num(key, default))
        };
        let slow_overhangs = if own_overhangs {
            filament
                .and_then(|f| number(f, "filament_enable_overhang_speed"))
                .is_none_or(|v| v > 0.5)
        } else {
            l.flag("enable_overhang_speed", true)
        };

        let default_accel = l.num("default_acceleration", 4000.0);
        let accel = |key: &str| {
            let a = l.num(key, 0.0);
            if a > 0.0 { a } else { default_accel }
        };
        let first_layer_speed = l.num("initial_layer_speed", 30.0);
        let travel_speed = l.num("travel_speed", 200.0);

        // Support settings, also used by the raft when supports are off.
        let supportless = l.flag("brixell_supportless", false);
        // On "automatic" the person's own choices of kind and place wait: the
        // engine makes them for each place.
        let auto = l.flag("brixell_support_auto", false) && !supportless;
        // Without supports only thin pillars are left, and those are trees.
        let kind = if supportless || auto {
            "tree(auto)"
        } else {
            l.str("support_type").unwrap_or("normal(auto)")
        };
        let support_settings = {
            let top_layers = l.num("support_interface_top_layers", 2.0).max(0.0) as usize;
            let bottom = l.num("support_interface_bottom_layers", -1.0);
            let style = SupportStyle::parse(l.str("support_style").unwrap_or("default"));
            let sup_width = width("support_line_width");
            let xy = l.num("support_object_xy_distance", 0.35).max(0.0);
            let interface_spacing = l.num("support_interface_spacing", 0.5).max(0.0);
            let tree_walls = l.count("tree_support_wall_count", 0);
            let tree = kind.starts_with("tree").then(|| {
                let tip = l.num("tree_support_tip_diameter", 0.8).max(0.2);
                let branch = l.num("tree_support_branch_diameter", 2.0).clamp(0.4, 10.0);
                let brim = if l.flag("tree_support_auto_brim", true) {
                    0.6
                } else {
                    l.num("tree_support_brim_width", 3.0).clamp(0.0, 20.0)
                };
                let classic = Tree {
                    tip_diameter: tip,
                    branch_distance: l.num("tree_support_branch_distance", 5.0).max(1.0),
                    branch_angle: l.num("tree_support_branch_angle", 45.0).clamp(0.0, 75.0),
                    diameter_angle: l
                        .num("tree_support_branch_diameter_angle", 5.0)
                        .clamp(0.0, 15.0),
                    branch_radius: tip / 2.0,
                    max_radius: 3.0,
                    slow_angle: None,
                    tip_pitch: (0.3
                        / (l.num_or_percent("tree_support_top_rate", 1.0, 0.3)).clamp(0.05, 1.0))
                    .clamp(0.3, 6.0),
                    brim,
                    hybrid: false,
                };
                match style {
                    SupportStyle::Organic => Tree {
                        branch_distance: (l.num("tree_support_branch_distance_organic", 1.0) * 5.0)
                            .clamp(1.0, 50.0),
                        branch_angle: l
                            .num("tree_support_branch_angle_organic", 40.0)
                            .clamp(0.0, 75.0),
                        branch_radius: (l.num("tree_support_branch_diameter_organic", 2.0) / 2.0)
                            .clamp(tip / 2.0, 5.0),
                        slow_angle: Some(l.num("tree_support_angle_slow", 25.0).clamp(0.0, 75.0)),
                        ..classic
                    },
                    SupportStyle::TreeSlim => Tree {
                        tip_diameter: branch,
                        branch_radius: branch / 2.0,
                        diameter_angle: 0.0,
                        max_radius: (branch / 2.0).max(1.0),
                        ..classic
                    },
                    SupportStyle::TreeStrong => Tree {
                        tip_diameter: branch,
                        branch_radius: branch / 2.0,
                        diameter_angle: 8.0,
                        max_radius: 5.0,
                        ..classic
                    },
                    SupportStyle::TreeHybrid => Tree {
                        tip_diameter: branch,
                        branch_radius: branch / 2.0,
                        hybrid: true,
                        ..classic
                    },
                    _ => classic,
                }
            });
            Support {
                threshold_angle: l.num("support_threshold_angle", 30.0).clamp(0.0, 89.0),
                threshold_overlap: (l.num_or_percent("support_threshold_overlap", 1.0, 0.5))
                    .clamp(0.0, 1.0),
                top_z_distance: l.num("support_top_z_distance", 0.2).max(0.0),
                bottom_z_distance: l.num("support_bottom_z_distance", 0.2).max(0.0),
                xy_distance: xy,
                first_layer_gap: l.num("support_object_first_layer_gap", xy).max(0.0),
                top_interface_layers: top_layers,
                bottom_interface_layers: if bottom < 0.0 {
                    top_layers
                } else {
                    bottom as usize
                },
                base_spacing: l.num("support_base_pattern_spacing", 2.5).max(0.1),
                interface_spacing,
                bottom_interface_spacing: l
                    .num("support_bottom_interface_spacing", interface_spacing)
                    .max(0.0),
                width: sup_width,
                speed: l.num("support_speed", 150.0).max(1.0),
                interface_speed: l.num("support_interface_speed", 80.0).max(1.0),
                angle: l.num("support_angle", 0.0),
                expansion: l.num("support_expansion", 0.0),
                plate_only: !auto && l.flag("support_on_build_plate_only", false),
                remove_small: auto || l.flag("support_remove_small_overhang", true),
                style,
                base_pattern: SupportBase::parse(
                    l.str("support_base_pattern").unwrap_or("default"),
                ),
                interface_pattern: SupportInterface::parse(
                    l.str("support_interface_pattern").unwrap_or("auto"),
                ),
                interface_loops: l.flag("support_interface_loop_pattern", false),
                everything: !auto && l.flag("brixell_support_everything", false),
                auto,
                stretch: crate::hold::stretch(l.str("filament_type").unwrap_or("PLA")),
                critical_only: !auto && l.flag("support_critical_regions_only", false),
                bridge_no_support: !auto && l.flag("bridge_no_support", false),
                max_bridge_length: l.num("max_bridge_length", 10.0).max(0.0),
                enforce_layers: l.count("enforce_support_layers", 0),
                walls: match (tree.is_some(), tree_walls, style) {
                    (true, 0, SupportStyle::TreeStrong) => 2,
                    (true, 0, _) | (false, _, _) => 1,
                    (true, n, _) => n.min(10),
                },
                tree,
            }
        };

        // A filament number from 1; 0 means "whatever is loaded".
        let slot = |key: &str| {
            let n = l.num(key, 0.0);
            (n >= 1.0).then(|| (n.round() as u8).saturating_sub(1))
        };
        let mut c = Self {
            progress: Progress::default(),
            default_accel,
            layer_height,
            first_layer_height,
            max_height: {
                let whole = l.num("printable_height", 250.0);
                brixell_core::profiles::nozzle_height(&job.machine, nozzle_at)
                    .map_or(whole, |h| h.min(whole))
            },
            first_layer_width: width("initial_layer_line_width"),
            outer_wall_width: width("outer_wall_line_width"),
            inner_wall_width,
            sparse_width: width("sparse_infill_line_width"),
            infill_anchor: {
                let base = width("sparse_infill_line_width");
                let v = l.num_or_percent("infill_anchor", base, -1.0);
                if v < 0.0 { base * 4.0 } else { v }
            },
            infill_anchor_max: l.num("infill_anchor_max", 20.0).max(0.0),
            solid_width: width("internal_solid_infill_line_width"),
            top_width: width("top_surface_line_width"),
            wall_loops: l.count("wall_loops", 2).max(1),
            thin_walls: (l.str("wall_generator") == Some("arachne")).then(|| ThinWalls {
                min_feature: l.num_or_percent("min_feature_size", nozzle, nozzle * 0.25),
                min_bead: l.num_or_percent("min_bead_width", nozzle, nozzle * 0.85),
                transition_length: l
                    .num_or_percent("wall_transition_length", nozzle, nozzle)
                    .max(0.0),
                transition_angle: l.num("wall_transition_angle", 10.0).clamp(0.1, 89.0),
                transition_filter: l
                    .num_or_percent("wall_transition_filter_deviation", nozzle, nozzle * 0.25)
                    .max(0.0),
                first_layer_min_bead: l.num_or_percent(
                    "initial_layer_min_bead_width",
                    nozzle,
                    l.num_or_percent("min_bead_width", nozzle, nozzle * 0.85),
                ),
            }),
            top_layers: shell_layers("top_shell_layers", "top_shell_thickness"),
            bottom_layers: shell_layers("bottom_shell_layers", "bottom_shell_thickness"),
            infill_overlap: l.num_or_percent("infill_wall_overlap", inner_wall_width, 15.0),
            elephant_foot: l.num("elefant_foot_compensation", 0.0).max(0.0),
            elephant_foot_layers: l.num("elefant_foot_compensation_layers", 1.0).max(1.0) as usize,
            xy_contour: l.num("xy_contour_compensation", 0.0),
            xy_hole: l.num("xy_hole_compensation", 0.0),
            top_flow: l.num("top_solid_infill_flow_ratio", 1.0).max(0.0),
            bottom_flow: l.num("bottom_solid_infill_flow_ratio", 1.0).max(0.0),
            slow_down_layers: l.num("slow_down_layers", 1.0).max(0.0) as usize,
            bridge_angle: l.num("bridge_angle", 0.0),
            internal_bridge_angle: l.num("internal_bridge_angle", 0.0),
            bridge_density: (l.num("bridge_density", 100.0) / 100.0).clamp(0.1, 2.0),
            internal_bridge_density: (l.num("internal_bridge_density", 100.0) / 100.0)
                .clamp(0.1, 2.0),
            infill_first: l.flag("is_infill_first", false),
            wall_ccw: match l.str("wall_direction") {
                Some("ccw") => Some(true),
                Some("cw") => Some(false),
                _ => None,
            },
            one_wall_first_layer: l.flag("only_one_wall_first_layer", false),
            alternate_extra_wall: l.flag("alternate_extra_wall", false),
            one_wall_top: l.flag("only_one_wall_top", false),
            min_top_width: l
                .num_or_percent("min_width_top_surface", nozzle, nozzle * 3.0)
                .max(0.0),
            detect_thin_wall: l.flag("detect_thin_wall", false),
            overhang_reverse: l.flag("overhang_reverse", false).then(|| {
                (
                    l.num("overhang_reverse_threshold", 50.0).clamp(0.0, 100.0) as u8,
                    l.flag("overhang_reverse_internal_only", false),
                )
            }),
            staggered_seams: l.flag("staggered_inner_seams", false),
            thick_bridges: l.flag("thick_bridges", false),
            thick_internal_bridges: l.flag("thick_internal_bridges", false),
            overhang_perimeters: l.flag("extra_perimeters_on_overhangs", false),
            supportless,
            pillars: supportless && l.flag("brixell_supportless_pillars", true),
            infill_combination: l.flag("infill_combination", false).then(|| {
                let key = "infill_combination_max_layer_height";
                // Older profiles lack it: Orca reads that as 100% of the nozzle.
                let v = l.num(key, 100.0);
                let max = if l.is_percent(key) || l.str(key).is_none() {
                    nozzle * v / 100.0
                } else {
                    v
                };
                // 0: as thick as the nozzle allows.
                if max <= 0.0 { nozzle * 0.75 } else { max }
            }),
            avoid_walls: l.flag("reduce_crossing_wall", false),
            max_detour: {
                let text = l.str("max_travel_detour_distance").unwrap_or("0");
                let share = text.trim().ends_with('%');
                let v: f64 = text.trim().trim_end_matches('%').parse().unwrap_or(0.0);
                (v.max(0.0) / if share { 100.0 } else { 1.0 }, share)
            },
            extra_bridge: match l.str("enable_extra_bridge_layer").unwrap_or("disabled") {
                "external_bridge_only" => (true, false),
                "internal_bridge_only" => (false, true),
                "apply_to_all" => (true, true),
                _ => (false, false),
            },
            nozzle,
            filter_gap_fill: l.num("filter_out_gap_fill", 0.0).max(0.0),
            narrow_solid_loops: l.flag("detect_narrow_internal_solid_infill", true),
            min_length_factor: l.num("min_length_factor", 0.5).max(0.0),
            close_holes: l.str("slicing_mode") == Some("close_holes"),
            closing_radius: l.num("slice_closing_radius", 0.049).clamp(0.0, 2.0),
            polyholes: l.flag("hole_to_polyhole", false).then(|| Polyholes {
                threshold: l.num("hole_to_polyhole_threshold", 0.01).max(0.0),
                relative: l.is_percent("hole_to_polyhole_threshold"),
                twisted: l.flag("hole_to_polyhole_twisted", true),
            }),
            printable_overhang: l.flag("make_overhang_printable", false).then(|| {
                PrintableOverhang {
                    angle: l
                        .num("make_overhang_printable_angle", 55.0)
                        .clamp(0.0, 89.0),
                    hole_area: l.num("make_overhang_printable_hole_size", 0.0).max(0.0),
                }
            }),
            precise_z: l.flag("precise_z_height", false),
            fuzzy,
            fuzzy_paint,
            resolution: l.num("resolution", 0.012).max(0.001),
            arc_fitting: l.flag("enable_arc_fitting", false),
            seam: match l.str("seam_position").unwrap_or("aligned") {
                "back" => Seam::Back,
                "random" => Seam::Random,
                _ => Seam::Aligned,
            },
            scarf: {
                let kind = match l.str("seam_slope_type").unwrap_or("none") {
                    "external" | "contour" => Some(ScarfType::Contour),
                    "all" => Some(ScarfType::ContourAndHole),
                    _ => None,
                };
                kind.map(|kind| {
                    let start_raw = l.num("seam_slope_start_height", 10.0);
                    let start_height = if l.is_percent("seam_slope_start_height") {
                        start_raw / 100.0
                    } else if layer_height > 0.0 {
                        start_raw / layer_height
                    } else {
                        0.1
                    }
                    .clamp(0.0, 0.5);
                    ScarfSeam {
                        kind,
                        conditional: l.flag("seam_slope_conditional", true),
                        entire_loop: l.flag("seam_slope_entire_loop", false),
                        inner_walls: l.flag("seam_slope_inner_walls", true),
                        length: l.num("seam_slope_min_length", 10.0).clamp(1.0, 200.0),
                        start_height,
                        steps: l.count("seam_slope_steps", 10).clamp(2, 40),
                        speed: l
                            .num_or_percent(
                                "scarf_joint_speed",
                                l.num("outer_wall_speed", 0.0),
                                0.0,
                            )
                            .max(0.0),
                        angle_threshold: l.num("scarf_angle_threshold", 155.0).clamp(0.0, 180.0),
                        overhang_threshold: l
                            .num_or_percent("scarf_overhang_threshold", 1.0, 0.4)
                            .clamp(0.0, 1.0),
                        flow_ratio: l.num("scarf_joint_flow_ratio", 1.0).clamp(0.1, 2.0),
                    }
                })
            },
            seam_gap: l
                .num_or_percent("seam_gap", nozzle, nozzle * 0.1)
                .clamp(0.0, nozzle),
            // As in Orca, only with the inner walls printed first.
            precise_outer_wall: l.flag("precise_outer_wall", false)
                && l.str("wall_sequence")
                    .is_none_or(|s| s == "inner wall/outer wall"),
            outer_wall_first: l
                .str("wall_sequence")
                .is_some_and(|s| s.starts_with("outer")),
            density: (l.num("sparse_infill_density", 15.0) / 100.0).clamp(0.0, 1.0),
            sparse_pattern: Pattern::parse(l.str("sparse_infill_pattern").unwrap_or("grid")),
            sparse_pattern_name: l.str("sparse_infill_pattern").unwrap_or("grid").to_string(),
            infill_angle: l.num("infill_direction", 45.0),
            solid_angle: l.num("solid_infill_direction", 45.0),
            top_pattern: Pattern::parse_solid(
                l.str("top_surface_pattern").unwrap_or("monotonicline"),
            ),
            bottom_pattern: Pattern::parse_solid(
                l.str("bottom_surface_pattern").unwrap_or("monotonic"),
            ),
            solid_pattern: Pattern::parse_solid(
                l.str("internal_solid_infill_pattern")
                    .unwrap_or("monotonic"),
            ),
            min_sparse_area: l.num("minimum_sparse_infill_area", 15.0),
            vertical_shell: match l
                .str("ensure_vertical_shell_thickness")
                .unwrap_or("ensure_all")
            {
                "none" | "0" | "disabled" => VerticalShell::None,
                "ensure_critical_only" => VerticalShell::Critical,
                "ensure_moderate" => VerticalShell::Moderate,
                _ => VerticalShell::All,
            },
            outer_wall_speed: l.num("outer_wall_speed", 60.0),
            inner_wall_speed: l.num("inner_wall_speed", 100.0),
            sparse_speed: l.num("sparse_infill_speed", 150.0),
            solid_speed: l.num("internal_solid_infill_speed", 150.0),
            top_speed: l.num("top_surface_speed", 100.0),
            first_layer_speed,
            first_layer_infill_speed: l.num("initial_layer_infill_speed", first_layer_speed),
            travel_speed,
            first_layer_travel_speed: l.num_or_percent(
                "initial_layer_travel_speed",
                travel_speed,
                travel_speed,
            ),
            max_volumetric: l.num("filament_max_volumetric_speed", 0.0),
            detect_overhangs: l.flag("detect_overhang_wall", true),
            support: {
                // "manual" types only support painted areas, and nothing is
                // painted yet.
                let on =
                    l.flag("enable_support", false) && !kind.contains("manual") && !supportless;
                on.then(|| support_settings.clone())
            },
            support_rules: support_settings.clone(),
            min_layer_height: l.num("min_layer_height", 0.07).max(0.02),
            max_layer_height: l.num("max_layer_height", nozzle * 0.75).max(0.04),
            by_object: l.str("print_sequence") == Some("by object"),
            clearance_radius: l.num("extruder_clearance_radius", 40.0).max(0.0),
            clearance_height: l.num("extruder_clearance_height_to_rod", 40.0).max(0.0),
            color_blocks: l.flag("brixell_color_blocks", false),
            nozzle_height: l.num("nozzle_height", 2.5).clamp(0.0, 10.0),
            raft: {
                let layers = l.count("raft_layers", 0);
                (layers > 0).then(|| Raft {
                    layers,
                    contact: l.num("raft_contact_distance", 0.1).max(0.0),
                    expansion: l.num("raft_expansion", 1.5).max(0.0),
                    first_expansion: l.num("raft_first_layer_expansion", 2.0).max(0.0),
                    first_density: (l.num("raft_first_layer_density", 90.0) / 100.0)
                        .clamp(0.1, 1.0),
                    support: support_settings.clone(),
                })
            },
            skirt_loops: l.count("skirt_loops", 0),
            skirt_distance: l.num("skirt_distance", 2.0).max(0.0),
            skirt_height: l.count("skirt_height", 1).max(1),
            skirt_speed: l.num("skirt_speed", 0.0).max(0.0),
            min_skirt_length: l.num("min_skirt_length", 0.0).max(0.0),
            skirt_per_object: l.str("skirt_type") == Some("perobject"),
            skirt_start_angle: l.num("skirt_start_angle", -135.0),
            draft_shield: l.str("draft_shield") == Some("enabled"),
            draft_single_loop: l.flag("single_loop_draft_shield", false),
            overhang_totally_speed: overhang("overhang_totally_speed", 0.0).max(0.0),
            overhang_classic: l.flag("overhang_speed_classic", false),
            rotate_solid: l.flag("rotate_solid_infill_direction", true),
            solid_overlap: l.num_or_percent(
                "top_bottom_infill_wall_overlap",
                inner_wall_width,
                l.num_or_percent("infill_wall_overlap", inner_wall_width, 15.0),
            ),
            objects_as_listed: l.str("print_order") == Some("as_obj_list"),
            small_area_flow: if l.flag("small_area_infill_flow_compensation", false) {
                l.pairs("small_area_infill_flow_compensation_model")
            } else {
                Vec::new()
            },
            spiral_start_flow: l.num("spiral_starting_flow_ratio", 0.0).clamp(0.0, 1.0),
            spiral_smooth: l.flag("spiral_mode_smooth", false).then(|| {
                let key = "spiral_mode_max_xy_smoothing";
                let v = l.num(key, 200.0);
                // Older profiles lack it: Orca's 200% of the nozzle.
                if l.is_percent(key) || l.str(key).is_none() {
                    nozzle * v / 100.0
                } else {
                    v
                }
                .max(0.0)
            }),
            spiral_end_flow: l.num("spiral_finishing_flow_ratio", 0.0).clamp(0.0, 1.0),
            brim: match l.str("brim_type").unwrap_or("auto_brim") {
                "no_brim" => Brim::None,
                "outer_only" => Brim::Outer,
                "inner_only" => Brim::Inner,
                "outer_and_inner" => Brim::Both,
                "brim_ears" => Brim::Ears,
                _ => Brim::Auto,
            },
            brim_width: l.num("brim_width", 5.0).max(0.0),
            brim_gap: l.num("brim_object_gap", 0.1).max(0.0),
            brim_ears_angle: l.num("brim_ears_max_angle", 125.0).clamp(0.0, 180.0),
            brim_ears_detection: l.num("brim_ears_detection_length", 1.0).max(0.0),
            brim_ears: Vec::new(),
            gap_fill: match l.str("gap_fill_target").unwrap_or("everywhere") {
                "nowhere" => GapFill::Nowhere,
                "topbottom" => GapFill::TopBottom,
                _ => GapFill::Everywhere,
            },
            gap_speed: l.num("gap_infill_speed", 30.0),
            overhang_speeds: if slow_overhangs {
                [
                    overhang("overhang_1_4_speed", 0.0),
                    overhang("overhang_2_4_speed", 0.0),
                    overhang("overhang_3_4_speed", 0.0),
                    overhang("overhang_4_4_speed", 0.0),
                ]
            } else {
                [0.0; 4]
            },
            bridge_speed: overhang("bridge_speed", 25.0),
            bridge_flow: l.num("bridge_flow", 1.0),
            bridge_accel: accel("bridge_acceleration"),
            internal_bridge_speed: l.num_or_percent(
                "internal_bridge_speed",
                l.num("bridge_speed", 25.0),
                l.num("bridge_speed", 25.0),
            ),
            internal_bridge_flow: l.num("internal_bridge_flow", 1.0),
            overhang_fan: l
                .flag("enable_overhang_bridge_fan", true)
                .then(|| l.num("overhang_fan_speed", 100.0)),
            overhang_fan_from: l.num("overhang_fan_threshold", 95.0).clamp(0.0, 100.0) as u8,
            outer_wall_accel: accel("outer_wall_acceleration"),
            inner_wall_accel: accel("inner_wall_acceleration"),
            sparse_accel: accel("sparse_infill_acceleration"),
            solid_accel: accel("internal_solid_infill_acceleration"),
            top_accel: accel("top_surface_acceleration"),
            travel_accel: accel("travel_acceleration"),
            first_layer_accel: accel("initial_layer_acceleration"),
            max_accel: l.num("machine_max_acceleration_extruding", 20000.0),
            // Klipper's cornering limit; Orca sends the default jerk as it.
            square_corner_velocity: l.num("default_jerk", 5.0).clamp(1.0, 20.0),
            axes: (l.str("gcode_flavor") != Some("klipper")).then(|| axis_limits(&l)),
            prepare_seconds: l.num("machine_prepare_compensation_time", 0.0).max(0.0),
            accel_to_decel: l
                .flag("accel_to_decel_enable", false)
                .then(|| (l.num("accel_to_decel_factor", 50.0) / 100.0).clamp(0.05, 1.0)),
            retract_length: filament_override(filament, "filament_retraction_length")
                .unwrap_or_else(|| number(&job.machine, "retraction_length").unwrap_or(0.8)),
            retract_speed: filament_override(filament, "filament_retraction_speed")
                .unwrap_or_else(|| number(&job.machine, "retraction_speed").unwrap_or(30.0)),
            deretract_speed: {
                let d = filament_override(filament, "filament_deretraction_speed")
                    .or_else(|| number(&job.machine, "deretraction_speed"))
                    .unwrap_or(0.0);
                if d > 0.0 {
                    d
                } else {
                    number(&job.machine, "retraction_speed").unwrap_or(30.0)
                }
            },
            retract_min_travel: filament_override(filament, "filament_retraction_minimum_travel")
                .unwrap_or_else(|| {
                    number(&job.machine, "retraction_minimum_travel").unwrap_or(1.0)
                }),
            retract_on_layer_change: l.flag("retract_when_changing_layer", true),
            z_hop: filament_override(filament, "filament_z_hop")
                .unwrap_or_else(|| number(&job.machine, "z_hop").unwrap_or(0.0))
                .max(0.0),
            travel_slope: {
                let slope = l
                    .str("z_hop_types")
                    .is_some_and(|t| t.contains("Slope") || t.contains("Spiral"));
                if slope {
                    l.num("travel_slope", 3.0).clamp(0.0, 90.0)
                } else {
                    0.0
                }
            },
            wipe: filament_override(filament, "filament_wipe")
                .map_or_else(|| l.flag("wipe", false), |v| v > 0.5),
            wipe_distance: filament_override(filament, "filament_wipe_distance")
                .unwrap_or_else(|| number(&job.machine, "wipe_distance").unwrap_or(1.0))
                .max(0.0),
            wipe_speed: l.num_or_percent("wipe_speed", travel_speed, 80.0).max(1.0),
            retract_before_wipe: filament_override(filament, "filament_retract_before_wipe")
                .unwrap_or_else(|| number(&job.machine, "retract_before_wipe").unwrap_or(0.0))
                .clamp(0.0, 100.0)
                / 100.0,
            z_speed: {
                let z = l.num("travel_speed_z", 0.0);
                let max_z = l.num("machine_max_speed_z", 12.0);
                if z > 0.0 { z.min(max_z) } else { max_z }
            },
            filament_diameter: l.num("filament_diameter", 1.75),
            density_g_cm3: l.num("filament_density", 1.24),
            flow_ratio: l.num("filament_flow_ratio", 1.0) * l.num("print_flow_ratio", 1.0),
            nozzle_temp: l.num("nozzle_temperature", 210.0),
            first_layer_nozzle_temp: l.num(
                "nozzle_temperature_initial_layer",
                l.num("nozzle_temperature", 210.0),
            ),
            bed_temp,
            first_layer_bed_temp,
            filament_type: l.str("filament_type").unwrap_or("PLA").to_owned(),
            fan_off_layers: l.count("close_fan_the_first_x_layers", 1),
            fan_min: l.num("fan_min_speed", 100.0),
            fan_max: l.num("fan_max_speed", 100.0),
            fan_cooling_layer_time: l.num("fan_cooling_layer_time", 60.0),
            slow_down: l.flag("slow_down_for_layer_cooling", true),
            slow_down_layer_time: l.num("slow_down_layer_time", 5.0),
            slow_down_min_speed: l.num("slow_down_min_speed", 10.0).max(1.0),
            bed_min,
            bed_max,
            origin,
            bambu,
            extruders: brixell_core::vendor::nozzles(&job.machine),
            nozzle_at,
            reach_min,
            reach_max,
            nozzle_of: Vec::new(),
            timelapse_gcode: l.str("time_lapse_gcode").unwrap_or("").to_owned(),
            timelapse_smooth: l.str("timelapse_type") == Some("1"),
            slow_curled: l.flag("slowdown_for_curled_perimeters", false),
            interlock: l.flag("interlocking_beam", false).then(|| {
                let width = l.num("interlocking_beam_width", 0.8).max(nozzle);
                crate::interlock::Beams {
                    width,
                    layers: l.count("interlocking_beam_layer_count", 2).max(1),
                    // Counted in beams, like Orca.
                    depth: l.num("interlocking_depth", 2.0).max(1.0) * width,
                    avoid: l.num("interlocking_boundary_avoidance", 2.0).max(0.0) * width,
                    angle: l.num("interlocking_orientation", 22.5),
                }
            }),
            flow_slope: {
                let slope = l.num("max_volumetric_extrusion_rate_slope", 0.0);
                (slope > 0.0).then(|| {
                    let seg = l.num("max_volumetric_extrusion_rate_slope_segment_length", 5.0);
                    (slope, seg.max(0.5))
                })
            },
            aux_fan: l.flag("auxiliary_fan", false).then(|| AuxFan {
                speed: l.num("additional_cooling_fan_speed", 0.0),
                first_speed: l.num("first_x_layer_fan_speed", 0.0),
                first_layers: l.count("close_additional_fan_first_x_layers", 1),
                full_at: l.count("additional_fan_full_speed_layer", 0),
            }),
            exhaust_fan: (l.flag("support_air_filtration", false)
                && l.flag("activate_air_filtration", false))
            .then(|| {
                (
                    l.num("during_print_exhaust_fan_speed", 60.0),
                    l.num("complete_print_exhaust_fan_speed", 80.0),
                )
            }),
            chamber_temp: if l.flag("support_chamber_temp_control", false) {
                l.num("chamber_temperatures", l.num("chamber_temperature", 0.0))
            } else {
                0.0
            },
            grab_length: l.num("grab_length", 0.0).max(0.0),
            start_gcode: l.str("machine_start_gcode").unwrap_or("").to_owned(),
            end_gcode: l.str("machine_end_gcode").unwrap_or("").to_owned(),
            before_layer_gcode: l.str("before_layer_change_gcode").unwrap_or("").to_owned(),
            layer_gcode: l.str("layer_change_gcode").unwrap_or("").to_owned(),
            emit_m73: !l.flag("disable_m73", false),
            klipper: l.str("gcode_flavor").is_some_and(|f| f == "klipper"),
            exclude_object: l.str("gcode_flavor").is_some_and(|f| f == "klipper")
                && l.flag("exclude_object", false),
            skip_marks: bambu && l.flag("exclude_object", true),
            label_objects: l.flag("gcode_label_objects", true),
            gcode_comments: l.flag("gcode_comments", false),
            line_numbers: l.flag("gcode_add_line_number", false),
            jerk: {
                let default = l.num("default_jerk", 0.0);
                let max_xy = {
                    let m = l
                        .num("machine_max_jerk_x", 0.0)
                        .min(l.num("machine_max_jerk_y", 0.0));
                    if m > 0.0 { m } else { f64::MAX }
                };
                let j = |key: &str| {
                    let v = l.num(key, 0.0);
                    (if v > 0.0 { v } else { default }).min(max_xy)
                };
                (default > 0.0).then(|| Jerks {
                    default: default.min(max_xy),
                    outer: j("outer_wall_jerk"),
                    inner: j("inner_wall_jerk"),
                    infill: j("infill_jerk"),
                    top: j("top_surface_jerk"),
                    first_layer: j("initial_layer_jerk"),
                    travel: j("travel_jerk"),
                })
            },
            flavor: l.str("gcode_flavor").unwrap_or("marlin").to_owned(),
            reduce_infill_retraction: l.flag("reduce_infill_retraction", true),
            role_wipe_speed: l.flag("role_based_wipe_speed", true),
            wipe_on_loops: l.flag("wipe_on_loops", false),
            wipe_before_outer: l.flag("wipe_before_external_loop", false),
            small_perimeter: {
                let radius = l.num("small_perimeter_threshold", 0.0);
                let outer = l.num("outer_wall_speed", 60.0);
                let speed = l.num_or_percent("small_perimeter_speed", outer, 0.0);
                (radius > 0.0 && speed > 0.0).then_some(SmallPerimeter { radius, speed })
            },
            machine_limits: l
                .flag("emit_machine_limits_to_gcode", false)
                .then(|| machine_limits(&l)),
            pressure_advance: l
                .flag("enable_pressure_advance", false)
                .then(|| l.num("pressure_advance", 0.0))
                .filter(|k| *k > 0.0),
            filament_start_gcode: l.str("filament_start_gcode").unwrap_or("").to_owned(),
            filament_end_gcode: l.str("filament_end_gcode").unwrap_or("").to_owned(),
            change_filament_gcode: l.str("change_filament_gcode").unwrap_or("").to_owned(),
            prime_in: match l.str("brixell_prime_in") {
                Some("inside") => PrimeIn::Inside,
                Some("brix") => PrimeIn::Brix,
                _ => PrimeIn::Tower,
            },
            prime_tower: l.flag("enable_prime_tower", false).then(|| PrimeTower {
                x: l.num("wipe_tower_x", 15.0),
                y: l.num("wipe_tower_y", 220.0),
                width: l.num("prime_tower_width", 35.0).max(5.0),
                volume: l.num("prime_volume", 45.0).max(0.0),
                brim_width: l.num("prime_tower_brim_width", 3.0).max(0.0),
                speed: l.num("wipe_tower_max_purge_speed", 90.0).max(5.0),
                max_speed: l.num("prime_tower_max_speed", 90.0).max(5.0),
                extra_flow: (l.num_or_percent("wipe_tower_extra_flow", 1.0, 1.0)).clamp(0.5, 3.0),
                purge_gap: (l.num_or_percent("prime_tower_infill_gap", 1.0, 1.0)).clamp(1.0, 5.0),
                tool: slot("wipe_tower_filament"),
                rib: l.flag("prime_tower_rib_wall", false).then(|| Rib {
                    width: l.num("prime_tower_rib_width", 8.0).clamp(1.0, 50.0),
                    extra_length: l.num("prime_tower_extra_rib_length", 0.0).clamp(0.0, 100.0),
                    fillet: l.flag("prime_tower_fillet_wall", true),
                }),
            }),
            ironing: {
                let surfaces = match l.str("ironing_type").unwrap_or("no ironing") {
                    "top" => Some(IronWhere::Top),
                    "topmost" => Some(IronWhere::Topmost),
                    "solid" => Some(IronWhere::Solid),
                    _ => None,
                };
                surfaces.map(|surfaces| Ironing {
                    surfaces,
                    flow: (l.num("ironing_flow", 10.0) / 100.0).clamp(0.0, 1.0),
                    spacing: l.num("ironing_spacing", 0.1).max(0.02),
                    speed: l.num("ironing_speed", 20.0).max(1.0),
                    inset: l.num("ironing_inset", 0.0).max(0.0),
                    angle: Some(l.num("ironing_angle", -1.0)).filter(|a| *a >= 0.0),
                    concentric: l.str("ironing_pattern") == Some("concentric"),
                })
            },
            thumbnails: l.str("thumbnails").unwrap_or("").to_owned(),
            flush_volumes: l.list("flush_volumes_matrix"),
            flush_multiplier: l.num("flush_multiplier", 1.0).max(0.0),
            role_tools: [None; 3],
            support_tool: slot("support_filament"),
            support_interface_tool: slot("support_interface_filament"),
            interface_not_for_body: l.flag("support_interface_not_for_body", true),
            paint_max_width: l.num("mmu_segmented_region_max_width", 0.0).max(0.0),
            paint_interlock_depth: l
                .num("mmu_segmented_region_interlocking_depth", 0.0)
                .max(0.0),
            spiral: l.flag("spiral_mode", false),
        };
        if c.spiral {
            // Vase mode: one wall, open top, nothing inside; above the
            // bottom layers the wall climbs as one spiral.
            c.wall_loops = 1;
            c.top_layers = 0;
            c.density = 0.0;
            c.support = None;
            c.ironing = None;
        }
        c
    }

    /// Distance between the centres of two touching lines: a printed line is a
    /// rectangle with round sides, so neighbours overlap a little.
    pub fn spacing(width: f64, height: f64) -> f64 {
        (width - Self::rounding(height)).max(width * 0.5)
    }

    /// How much wider a line is than the room it fills beside others: its
    /// round edges sink into theirs.
    pub fn rounding(height: f64) -> f64 {
        height * (1.0 - std::f64::consts::FRAC_PI_4)
    }

    /// Cross-section of a printed line in mm².
    pub fn line_area(width: f64, height: f64) -> f64 {
        let h = height.min(width);
        (width - h) * h + std::f64::consts::PI * (h / 2.0).powi(2)
    }

    /// The width of a line `height` thick that holds as much plastic as
    /// lines `width` wide on every layer of `depth`: the infill keeps its
    /// weight when several layers print at once.
    pub fn width_for(width: f64, depth: f64, height: f64) -> f64 {
        let area = Self::line_area(width, height) * depth / height;
        (area - std::f64::consts::PI * (height / 2.0).powi(2)) / height + height
    }

    /// Filament (mm) to push per mm of line.
    pub fn e_per_mm(&self, width: f64, height: f64) -> f64 {
        let r = self.filament_diameter / 2.0;
        Self::line_area(width, height) * self.flow_ratio / (std::f64::consts::PI * r * r)
    }

    /// Caps a speed so the hotend can melt enough plastic.
    pub fn limit_flow(&self, speed: f64, width: f64, height: f64) -> f64 {
        if self.max_volumetric <= 0.0 {
            return speed;
        }
        speed.min(self.max_volumetric / Self::line_area(width, height))
    }
}

/// The axes' limits; what a profile leaves out does not limit.
fn axis_limits(l: &Lookup<'_>) -> crate::planner::Limits {
    let known = |key: &str, default: f64| {
        let v = l.num(key, 0.0);
        if v > 0.0 { v } else { default }
    };
    let axes = |what: &str, default: [f64; 4]| {
        let mut out = default;
        for (v, axis) in out.iter_mut().zip(["x", "y", "z", "e"]) {
            *v = known(&format!("machine_max_{what}_{axis}"), *v);
        }
        out
    };
    crate::planner::Limits {
        speed: axes("speed", [f64::MAX; 4]),
        accel: axes("acceleration", [f64::MAX; 4]),
        // Marlin's own.
        jerk: axes("jerk", [10.0, 10.0, 0.4, 5.0]),
        travel_accel: known("machine_max_acceleration_travel", f64::MAX),
    }
}

fn machine_limits(l: &Lookup<'_>) -> String {
    let n = |k: &str| crate::gcode::trim(l.num(k, 0.0), 2);
    format!(
        "M201 X{} Y{} Z{} E{}\nM203 X{} Y{} Z{} E{}\nM204 P{} R{} T{}\nM205 X{} Y{} Z{} E{}\n",
        n("machine_max_acceleration_x"),
        n("machine_max_acceleration_y"),
        n("machine_max_acceleration_z"),
        n("machine_max_acceleration_e"),
        n("machine_max_speed_x"),
        n("machine_max_speed_y"),
        n("machine_max_speed_z"),
        n("machine_max_speed_e"),
        n("machine_max_acceleration_extruding"),
        n("machine_max_acceleration_retracting"),
        n("machine_max_acceleration_travel"),
        n("machine_max_jerk_x"),
        n("machine_max_jerk_y"),
        n("machine_max_jerk_z"),
        n("machine_max_jerk_e"),
    )
}

/// Orca bed type name → the filament key with its temperature.
fn bed_temp_key(bed: &str) -> &'static str {
    let b = bed.to_ascii_lowercase();
    if b.contains("textured") && b.contains("cool") {
        "textured_cool_plate_temp"
    } else if b.contains("textured") || b.contains("pei") && !b.contains("smooth") {
        "textured_plate_temp"
    } else if b.contains("cool") {
        "cool_plate_temp"
    } else if b.contains("engineering") {
        "eng_plate_temp"
    } else if b.contains("supertack") {
        "supertack_plate_temp"
    } else {
        "hot_plate_temp"
    }
}

/// `["0x0", "260x0", "260x260", "0x260"]` → ((0, 0), (260, 260)).
pub(crate) fn bed_box(area: Option<&Value>) -> ((f64, f64), (f64, f64)) {
    let points: Vec<(f64, f64)> = area
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .filter_map(|p| {
                    let (x, y) = p.split_once('x')?;
                    Some((x.trim().parse().ok()?, y.trim().parse().ok()?))
                })
                .collect()
        })
        .unwrap_or_default();
    if points.is_empty() {
        return ((0.0, 0.0), (250.0, 250.0));
    }
    let min = points
        .iter()
        .fold((f64::MAX, f64::MAX), |a, p| (a.0.min(p.0), a.1.min(p.1)));
    let max = points
        .iter()
        .fold((f64::MIN, f64::MIN), |a, p| (a.0.max(p.0), a.1.max(p.1)));
    (min, max)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::PathBuf;

    fn job() -> SliceJob {
        SliceJob {
            objects: Vec::new(),
            machine: Map::from_iter([
                ("nozzle_diameter".into(), json!(["0.4"])),
                (
                    "printable_area".into(),
                    json!(["0x0", "260x0", "260x260", "0x260"]),
                ),
                ("retraction_length".into(), json!(["0.8"])),
            ]),
            process: Map::from_iter([
                ("layer_height".into(), json!("0.2")),
                ("sparse_infill_density".into(), json!("15%")),
                ("infill_wall_overlap".into(), json!("15%")),
                ("inner_wall_line_width".into(), json!("0.45")),
                ("outer_wall_line_width".into(), json!("0")),
                ("line_width".into(), json!("0.42")),
                ("top_shell_layers".into(), json!("5")),
                ("top_shell_thickness".into(), json!("1.2")),
            ]),
            filaments: vec![Map::from_iter([
                ("nozzle_temperature".into(), json!(["205"])),
                ("filament_retraction_length".into(), json!(["0.6"])),
                ("filament_z_hop".into(), json!(["nil"])),
                ("textured_plate_temp".into(), json!(["60"])),
            ])],
            work_dir: PathBuf::new(),
            plate: Default::default(),
        }
    }

    #[test]
    fn reads_orca_values() {
        let c = Config::from_job(&job());
        assert_eq!(c.layer_height, 0.2);
        assert!((c.density - 0.15).abs() < 1e-9);
        assert!((c.infill_overlap - 0.0675).abs() < 1e-9);
        // "0" width falls back to the default line width.
        assert_eq!(c.outer_wall_width, 0.42);
        // 1.2 mm of top shell at 0.2 mm needs 6 layers, more than the 5 asked.
        assert_eq!(c.top_layers, 6);
        // The filament's retraction wins; "nil" falls back to the printer.
        assert_eq!(c.retract_length, 0.6);
        assert_eq!(c.nozzle_temp, 205.0);
        assert_eq!(c.bed_temp, 60.0);
        assert_eq!(c.bed_max, (260.0, 260.0));
    }

    #[test]
    fn line_math() {
        // A 0.42 × 0.2 line: about 0.0754 mm², ~0.0313 mm of 1.75 filament per mm.
        let a = Config::line_area(0.42, 0.2);
        assert!((a - 0.0754).abs() < 0.001);
        assert!((Config::spacing(0.42, 0.2) - 0.377).abs() < 0.001);
    }
}
