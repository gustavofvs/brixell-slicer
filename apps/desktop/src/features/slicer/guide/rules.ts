import type { Why } from "@/i18n";
import type { FilamentInfo, MachineInfo, SettingValue } from "../types";
import type { PartFacts } from "./facts";
import { isFilled, SHRINKS, SOFT, STICKY, windShy } from "./materials";
import type { Answers } from "./recipe";
import { wants, works } from "./wishes";

/** Everything a rule may look at. */
export interface Case extends Answers {
  facts: PartFacts;
  machine: MachineInfo;
  /** Layer height of the chosen preset. */
  h: number;
  nozzle: number;
  /** The preset's own value. */
  own: (id: string) => SettingValue | undefined;
  /** The value so far: what the answers, the plate and earlier prints decided, else the preset's. */
  now: (id: string) => SettingValue | undefined;
  /** Already changed because of how an earlier print came out. */
  learned: (id: string) => boolean;
  /** Filaments that will be printed. */
  filaments: readonly FilamentInfo[];
  spools: number;
}

/** What Brix gives a setting and why; without a value, the one it has stays. */
export interface Verdict {
  value?: SettingValue;
  why: Why;
}
export type Rule = (c: Case) => Verdict;

const family = (re: RegExp) => (c: Pick<Case, "filaments">) => c.filaments.some((f) => re.test(f.material));
export const shrinks = family(SHRINKS);
export const sticky = family(STICKY);
export const soft = family(SOFT);

const pretty = (c: Case) => c.taste === "beautiful" || c.taste === "extreme";
const extreme = (c: Case) => c.taste === "extreme";
const fast = (c: Case) => c.taste === "fast";
/** Its measures matter: something goes into it or it goes into something. */
const exact = (c: Case) => c.purpose === "use" || wants(c, "fits");
/** Not one gap may stay between the lines. */
const tight = (c: Case) => works(c) || wants(c, "water");
/** Crosses the air on enough layers for its threads to be seen. */
const strings = (c: Case) => c.facts.apart > 0.2;
const small = (c: Case) => c.facts.largestMm < 35;
const slender = (c: Case) => c.facts.slender;
const supports = (c: Case) => c.now("enable_support") === true;
const tree = (c: Case) => supports(c) && (c.now("brixell_support_auto") === true || String(c.now("support_type")).startsWith("tree"));
const organic = (c: Case) => tree(c) && c.now("support_style") === "organic";
const colors = (c: Case) => c.spools > 1;
const mixed = (c: Case) => new Set(c.filaments.map((f) => f.material)).size > 1;
const brim = (c: Case) => c.now("brim_type") !== "no_brim";
const ironing = (c: Case) => c.now("ironing_type") !== "no ironing";
const ramp = (c: Case) => c.now("seam_slope_type") !== "none";
/** The person's own: a single wall that climbs, and a rough skin. */
export const vase = (c: Case) => c.now("spiral_mode") === true;
export const fuzzy = (c: Case) => ![undefined, "none"].includes(c.now("fuzzy_skin") as string | undefined);
/** Stands on something so small that a tug of the nozzle takes it along. */
const SMALL_FOOT_MM2 = 80;
const tippy = (c: Case) => c.facts.footMm2 > 0 && c.facts.footMm2 < SMALL_FOOT_MM2 && c.facts.heightMm > 20;
const thinLines = (c: Case) => c.now("wall_generator") === "arachne";
/** A start the bed may not hold. */
const gentle = (c: Case) => c.facts.lowAdhesion || slender(c) || tippy(c) || (shrinks(c) && c.facts.largestMm > 60);
/** Corners that lift as it cools. */
const warps = (c: Case) => shrinks(c) && gentle(c);
/** A flat face this large in the air prints better on straight supports. */
const FLAT_UNDER_MM2 = 400;
const flatUnder = (c: Case) => c.facts.flatUnderMm2 >= FLAT_UNDER_MM2;
const TALL_SUPPORT_MM = 100;
/** Thickest line of infill, as a share of the nozzle: over it the nozzle no longer presses the plastic down. */
const COMBINED = 0.75;
/** Two or more layers fit in one line of infill. Lightning changes from layer to layer, so there is nothing to join. */
const combines = (c: Case) => Math.floor((c.nozzle * COMBINED) / c.h + 1e-6) >= 2 && c.now("sparse_infill_pattern") !== "lightning";

const stay = (why: Why): Rule => () => ({ why });
type Value = SettingValue | ((c: Case) => SettingValue | undefined);
const give = (value: Value, c: Case) => (typeof value === "function" ? value(c) : value);
/** This value in that case; otherwise the setting stays, for the other reason. */
const when = (test: (c: Case) => boolean, value: Value, why: Why, other: Why | Rule = "profile"): Rule => (c) => {
  const v = test(c) ? give(value, c) : undefined;
  if (v !== undefined) return { value: v, why };
  return typeof other === "string" ? { why: other } : other(c);
};
/** Counts only with something else on. */
const needs = (test: (c: Case) => boolean, off: Why, on: Why | Rule = "profile"): Rule => (c) =>
  !test(c) ? { why: off } : typeof on === "string" ? { why: on } : on(c);
/** No faster than this. 0 follows another setting and stays. */
const atMost = (id: string, limit: number) => (c: Case) => {
  const v = c.now(id);
  return typeof v === "number" && v > limit ? limit : undefined;
};
/** This share of the printer's own speed, between the two limits: 60 mm/s is slow for one and full speed for another. */
const share = (id: string, part: number, low: number, high: number) => (c: Case) => {
  const [v, own] = [c.now(id), Number(c.own(id))];
  const limit = Math.min(high, Math.max(low, Math.round((own * part) / 5) * 5));
  return typeof v === "number" && v > limit ? limit : undefined;
};
const atLeast = (id: string, limit: number) => (c: Case) => {
  const v = c.now(id);
  return typeof v === "number" && v < limit ? limit : undefined;
};

const forSupports = (on: Why | Rule = "profile") => needs(supports, "offSupports", on);
const forTree = (on: Why | Rule = "profile") => forSupports(needs(tree, "offTree", needs((c) => !organic(c), "offTree", on)));
const forOrganic = forSupports(needs(organic, "offTree"));
const forColors = (on: Why | Rule = "yours") => needs(colors, "offColors", on);
const forRamp = needs(ramp, "offRamp");
const forIroning = needs(ironing, "offIroning");
const forThinLines = needs(thinLines, "offThinLines");
const steadyOr = (id: string, limit: number, other: Rule | Why = "profile"): Rule => (c) =>
  // Not `when`: at the limit already, the other rule must not take it back up.
  slender(c) ? { value: atMost(id, limit)(c), why: "steady" } : typeof other === "string" ? { why: other } : other(c);

/** The answers, the plate and earlier prints decide these in `recipeFor`; here is only why. */
const decided = (why: (c: Case) => Why): Rule => (c) => ({ why: why(c) });

const PATTERN_WHY: Record<string, Why> = { lightning: "lightning", adaptivecubic: "adaptive", gyroid: "gyroid", cubic: "cubic" };

/**
 * A rule for every setting of the slicer, in the order of the settings screen.
 * A test fails when one of `crates/core/src/settings.rs` has none.
 */
export const RULES: Record<string, Rule> = {
  // Quality
  layer_height: decided(() => "layer"),
  initial_layer_print_height: stay("profile"),
  line_width: stay("nozzleWidth"),
  initial_layer_line_width: stay("nozzleWidth"),
  outer_wall_line_width: stay("nozzleWidth"),
  inner_wall_line_width: stay("nozzleWidth"),
  top_surface_line_width: stay("nozzleWidth"),
  sparse_infill_line_width: stay("nozzleWidth"),
  internal_solid_infill_line_width: stay("nozzleWidth"),
  support_line_width: stay("nozzleWidth"),
  seam_position: when((c) => c.facts.roundWalls && !ramp(c), "back", "seamBack"),
  seam_gap: stay("profile"),
  seam_slope_type: decided((c) => (ramp(c) ? "ramp" : "profile")),
  scarf_angle_threshold: forRamp,
  scarf_overhang_threshold: forRamp,
  scarf_joint_flow_ratio: forRamp,
  scarf_joint_speed: forRamp,
  seam_slope_conditional: forRamp,
  seam_slope_entire_loop: forRamp,
  seam_slope_inner_walls: forRamp,
  seam_slope_start_height: forRamp,
  seam_slope_min_length: forRamp,
  seam_slope_steps: forRamp,
  wipe_on_loops: when(pretty, true, "cleanSeam"),
  wipe_before_external_loop: stay("profile"),
  resolution: stay("profile"),
  enable_arc_fitting: stay("machine"),
  precise_outer_wall: decided((c) => (c.now("precise_outer_wall") === true ? "preciseWall" : "profile")),
  xy_hole_compensation: stay("measured"),
  xy_contour_compensation: stay("measured"),
  elefant_foot_compensation: stay("measured"),
  elefant_foot_compensation_layers: stay("measured"),
  precise_z_height: when(exact, true, "exactHeight"),
  hole_to_polyhole: when(exact, true, "holes", "profile"),
  hole_to_polyhole_threshold: needs(exact, "offHoles"),
  hole_to_polyhole_twisted: needs(exact, "offHoles"),
  slice_closing_radius: stay("profile"),
  slicing_mode: stay("yours"),
  ironing_type: decided((c) => (ironing(c) ? "ironing" : "profile")),
  ironing_pattern: forIroning,
  ironing_flow: forIroning,
  ironing_spacing: forIroning,
  ironing_inset: forIroning,
  ironing_speed: forIroning,
  ironing_angle: forIroning,
  wall_generator: decided((c) => (c.facts.thinWallMm !== null ? "thinLines" : "profile")),
  min_bead_width: forThinLines,
  min_feature_size: forThinLines,
  min_length_factor: forThinLines,
  wall_transition_length: forThinLines,
  wall_transition_filter_deviation: forThinLines,
  wall_sequence: stay("innerFirst"),
  wall_direction: stay("profile"),
  is_infill_first: stay("wallsFirst"),
  reduce_crossing_wall: when((c) => pretty(c) || sticky(c), true, "noCross"),
  max_travel_detour_distance: stay("profile"),
  only_one_wall_first_layer: stay("enoughWalls"),
  only_one_wall_top: stay("profile"),
  min_width_top_surface: needs((c) => c.now("only_one_wall_top") === true, "offOneWall"),
  staggered_inner_seams: when(works, true, "staggered"),
  detect_overhang_wall: stay("profile"),
  extra_perimeters_on_overhangs: when((c) => c.facts.slopedShare >= 0.04, true, "overhangWalls"),
  overhang_reverse: stay("overhangSpeed"),
  overhang_reverse_internal_only: stay("offReverse"),
  overhang_reverse_threshold: stay("offReverse"),
  make_overhang_printable: stay("shapeStays"),
  make_overhang_printable_angle: stay("offShape"),
  make_overhang_printable_hole_size: stay("offShape"),
  thick_bridges: stay("profile"),
  thick_internal_bridges: stay("profile"),
  enable_extra_bridge_layer: when(
    // One more bridge over a large top takes longer than thicker layers save.
    (c) => pretty(c) || (!fast(c) && Number(c.now("sparse_infill_density")) <= 12),
    (c) => (c.now("enable_extra_bridge_layer") === "apply_to_all" ? undefined : "internal_bridge_only"),
    "bridgeLayer",
  ),
  gap_fill_target: when(tight, "everywhere", "solid"),
  filter_out_gap_fill: stay("profile"),
  print_flow_ratio: stay("measured"),
  top_solid_infill_flow_ratio: stay("flowIsRight"),
  bottom_solid_infill_flow_ratio: stay("flowIsRight"),
  bridge_flow: stay("flowIsRight"),
  internal_bridge_flow: stay("flowIsRight"),

  // Strength
  wall_loops: decided(() => "strength"),
  alternate_extra_wall: stay("enoughWalls"),
  detect_thin_wall: needs((c) => !thinLines(c), "oldWay"),
  top_shell_layers: decided(() => "closedShell"),
  top_shell_thickness: stay("profile"),
  top_surface_pattern: when(pretty, "monotonicline", "topLines"),
  bottom_shell_layers: decided(() => "closedShell"),
  bottom_shell_thickness: stay("profile"),
  bottom_surface_pattern: stay("profile"),
  sparse_infill_density: decided(() => "strength"),
  sparse_infill_pattern: decided((c) => PATTERN_WHY[String(c.now("sparse_infill_pattern"))] ?? "profile"),
  infill_combination: when((c) => combines(c) && !tight(c), true, "combine"),
  infill_combination_max_layer_height: when((c) => combines(c) && !tight(c), COMBINED * 100, "combine", "offCombine"),
  infill_direction: stay("profile"),
  infill_wall_overlap: when(works, atLeast("infill_wall_overlap", 20), "bond"),
  top_bottom_infill_wall_overlap: stay("profile"),
  rotate_solid_infill_direction: stay("profile"),
  small_area_infill_flow_compensation: stay("measured"),
  infill_anchor: stay("profile"),
  infill_anchor_max: stay("profile"),
  minimum_sparse_infill_area: stay("profile"),
  ensure_vertical_shell_thickness: stay("shellIsClosed"),
  internal_solid_infill_pattern: stay("profile"),
  detect_narrow_internal_solid_infill: stay("profile"),
  solid_infill_direction: stay("profile"),
  bridge_angle: stay("profile"),
  internal_bridge_angle: stay("profile"),
  bridge_density: stay("profile"),
  internal_bridge_density: stay("profile"),

  // Speed
  initial_layer_speed: when(gentle, atMost("initial_layer_speed", 35), "gentleStart"),
  initial_layer_infill_speed: when(gentle, atMost("initial_layer_infill_speed", 60), "gentleStart"),
  initial_layer_travel_speed: stay("profile"),
  slow_down_layers: when(gentle, atLeast("slow_down_layers", 3), "gentleStart"),
  outer_wall_speed: decided((c) => (pretty(c) ? "calmWall" : "profile")),
  inner_wall_speed: when(extreme, share("inner_wall_speed", 0.7, 40, 150), "calmInside"),
  small_perimeter_speed: stay("profile"),
  small_perimeter_threshold: when((c) => exact(c) || extreme(c), atLeast("small_perimeter_threshold", 6.5), "smallHoles"),
  sparse_infill_speed: stay("profile"),
  internal_solid_infill_speed: stay("profile"),
  top_surface_speed: when(extreme, share("top_surface_speed", 0.7, 25, 60), "slowTop"),
  gap_infill_speed: when(extreme, share("gap_infill_speed", 0.7, 25, 100), "calmInside"),
  bridge_speed: stay("bridgeSpeed"),
  internal_bridge_speed: stay("bridgeSpeed"),
  enable_overhang_speed: when((c) => c.now("enable_overhang_speed") === false, true, "curled", "overhangSpeed"),
  slowdown_for_curled_perimeters: when((c) => c.facts.slopedShare > 0.18 || shrinks(c), true, "curled"),
  overhang_1_4_speed: stay("overhangSpeed"),
  overhang_2_4_speed: stay("overhangSpeed"),
  overhang_3_4_speed: stay("overhangSpeed"),
  overhang_4_4_speed: stay("overhangSpeed"),
  overhang_totally_speed: stay("overhangSpeed"),
  overhang_speed_classic: stay("oldWay"),
  travel_speed: steadyOr(
    "travel_speed",
    200,
    when(
      fast,
      // A fifth under what the printer says it can do.
      (c) => atLeast("travel_speed", Math.min(500, Math.floor(((c.machine.maxSpeed ?? 0) * 0.8) / 10) * 10))(c),
      "fastTravel",
    ),
  ),
  travel_speed_z: stay("machine"),
  default_acceleration: steadyOr("default_acceleration", 3000),
  outer_wall_acceleration: when((c) => extreme(c) || slender(c), atMost("outer_wall_acceleration", 1000), "smoothMoves"),
  inner_wall_acceleration: steadyOr("inner_wall_acceleration", 2000, when(extreme, atMost("inner_wall_acceleration", 2500), "smoothMoves")),
  top_surface_acceleration: when(extreme, atMost("top_surface_acceleration", 1000), "smoothMoves"),
  sparse_infill_acceleration: steadyOr("sparse_infill_acceleration", 2500),
  internal_solid_infill_acceleration: steadyOr("internal_solid_infill_acceleration", 2500),
  bridge_acceleration: steadyOr("bridge_acceleration", 2500),
  initial_layer_acceleration: stay("profile"),
  travel_acceleration: steadyOr("travel_acceleration", 4000),
  accel_to_decel_enable: stay("machine"),
  accel_to_decel_factor: needs((c) => c.now("accel_to_decel_enable") === true, "offAccelBrake", "machine"),
  default_jerk: stay("jerk"),
  outer_wall_jerk: stay("jerk"),
  inner_wall_jerk: stay("jerk"),
  infill_jerk: stay("jerk"),
  top_surface_jerk: stay("jerk"),
  initial_layer_jerk: stay("jerk"),
  travel_jerk: stay("jerk"),
  max_volumetric_extrusion_rate_slope: stay("profile"),
  max_volumetric_extrusion_rate_slope_segment_length: needs((c) => Number(c.now("max_volumetric_extrusion_rate_slope")) > 0, "offSlope"),
  reduce_infill_retraction: stay("profile"),
  wipe_speed: stay("profile"),
  role_based_wipe_speed: stay("profile"),

  // Support
  enable_support: decided((c) => (c.now("brixell_supportless") === true ? "supportless" : supports(c) ? "supportsOn" : "supportsOff")),
  brixell_support_auto: forSupports(() => ({ value: true, why: "supportNeeded" })),
  brixell_support_everything: forSupports(() => ({ value: false, why: "supportNeeded" })),
  brixell_supportless: stay("yours"),
  brixell_supportless_pillars: needs((c) => c.now("brixell_supportless") === true, "offSupportless", "supportless"),
  support_type: forSupports((c) => ({ why: tree(c) ? "treeSupport" : "profile" })),
  support_threshold_angle: forSupports(),
  support_style: forSupports(
    // The styles of tree supports: the others have no such mix.
    when((c) => tree(c) && flatUnder(c), "tree_hybrid", "flatUnder"),
  ),
  support_threshold_overlap: forSupports(),
  support_on_build_plate_only: forSupports(),
  support_critical_regions_only: forSupports(),
  support_remove_small_overhang: forSupports("smallOverhang"),
  support_expansion: forSupports(),
  support_top_z_distance: forSupports(
    when(
      (c) => (sticky(c) || wants(c, "release")) && !c.learned("support_top_z_distance"),
      (c) => {
        const own = Number(c.own("support_top_z_distance"));
        const more = (sticky(c) ? 0.05 : 0) + (wants(c, "release") ? 0.05 : 0);
        // At 0 the supports are of another material, which lets go by itself.
        return own > 0 ? Math.round((own + more) * 100) / 100 : undefined;
      },
      "easyRelease",
    ),
  ),
  support_bottom_z_distance: forSupports(),
  support_object_xy_distance: forSupports(),
  support_object_first_layer_gap: forSupports(),
  bridge_no_support: forSupports(when(() => true, true, "shortBridges")),
  max_bridge_length: forSupports((c) => ({ value: Math.min(10, Number(c.own("max_bridge_length") ?? 10)), why: "shortBridges" })),
  enforce_support_layers: forSupports(),
  support_base_pattern_spacing: forSupports(),
  support_base_pattern: forSupports(),
  support_angle: forSupports(),
  support_speed: forSupports(),
  support_interface_top_layers: forSupports(when(pretty, atLeast("support_interface_top_layers", 3), "smoothUnder")),
  support_interface_pattern: forSupports(),
  support_interface_loop_pattern: forSupports(),
  support_bottom_interface_spacing: forSupports(),
  support_interface_bottom_layers: forSupports(),
  support_interface_spacing: forSupports(when((c) => pretty(c) && !wants(c, "release"), atMost("support_interface_spacing", 0.2), "smoothUnder")),
  support_interface_speed: forSupports(),
  tree_support_branch_angle: forTree(),
  tree_support_branch_distance: forTree(),
  tree_support_branch_diameter_angle: forTree(),
  tree_support_tip_diameter: forTree(),
  tree_support_branch_diameter: forTree(when((c) => c.facts.heightMm > TALL_SUPPORT_MM, atLeast("tree_support_branch_diameter", 3), "tallTree")),
  tree_support_branch_angle_organic: forOrganic,
  tree_support_angle_slow: forOrganic,
  tree_support_branch_diameter_organic: forOrganic,
  tree_support_branch_distance_organic: forOrganic,
  tree_support_top_rate: forTree(),
  tree_support_wall_count: forTree(when((c) => c.facts.heightMm > TALL_SUPPORT_MM, atLeast("tree_support_wall_count", 2), "tallTree")),
  tree_support_auto_brim: forTree(),
  tree_support_brim_width: forTree(),

  // Adhesion
  brim_type: (c) => {
    if (c.now("brim_type") === "outer_only") return { why: warps(c) ? "warpBrim" : "brim" };
    if (warps(c)) return { value: "outer_only", why: "warpBrim" };
    return tippy(c) ? { value: "outer_only", why: "brim" } : { why: "noBrim" };
  },
  brim_width: when(warps, atLeast("brim_width", 8), "warpBrim", (c) => ({ why: c.now("brim_type") === "outer_only" ? "brim" : "noBrim" })),
  brim_object_gap: needs(brim, "offBrim"),
  skirt_loops: stay("noSkirt"),
  skirt_distance: stay("offSkirt"),
  skirt_height: stay("offSkirt"),
  skirt_type: stay("offSkirt"),
  skirt_start_angle: stay("offSkirt"),
  skirt_speed: stay("offSkirt"),
  min_skirt_length: stay("offSkirt"),
  draft_shield: stay("noShield"),
  single_loop_draft_shield: stay("noShield"),
  raft_layers: stay("noRaft"),
  raft_contact_distance: stay("offRaft"),
  raft_expansion: stay("offRaft"),
  raft_first_layer_density: stay("offRaft"),
  raft_first_layer_expansion: stay("offRaft"),

  // Several filaments
  brixell_color_blocks: forColors(),
  enable_prime_tower: forColors(),
  brixell_prime_in: forColors(),
  prime_tower_width: forColors("profile"),
  prime_tower_brim_width: forColors("profile"),
  prime_volume: forColors("spool"),
  prime_tower_max_speed: forColors("profile"),
  wipe_tower_extra_flow: forColors("profile"),
  prime_tower_infill_gap: forColors("profile"),
  prime_tower_rib_wall: forColors("profile"),
  prime_tower_rib_width: forColors("profile"),
  prime_tower_extra_rib_length: forColors("profile"),
  prime_tower_fillet_wall: forColors("profile"),
  wipe_tower_filament: forColors(),
  wall_filament: forColors(),
  sparse_infill_filament: forColors(),
  solid_infill_filament: forColors(),
  support_filament: forColors(),
  support_interface_filament: forColors(),
  mmu_segmented_region_max_width: forColors(),
  mmu_segmented_region_interlocking_depth: forColors(),
  interlocking_beam: forColors(when((c) => mixed(c) && works(c), true, "interlock")),
  interlocking_beam_width: needs((c) => mixed(c) && works(c), "offInterlock"),
  interlocking_orientation: needs((c) => mixed(c) && works(c), "offInterlock"),
  interlocking_beam_layer_count: needs((c) => mixed(c) && works(c), "offInterlock"),
  interlocking_depth: needs((c) => mixed(c) && works(c), "offInterlock"),
  interlocking_boundary_avoidance: needs((c) => mixed(c) && works(c), "offInterlock"),
  flush_into_infill: forColors(),

  // Special
  spiral_mode: stay("yours"),
  spiral_mode_smooth: stay("yours"),
  spiral_mode_max_xy_smoothing: stay("yours"),
  spiral_starting_flow_ratio: stay("yours"),
  spiral_finishing_flow_ratio: stay("yours"),
  timelapse_type: stay("yours"),
  print_order: stay("yours"),
  print_sequence: stay("yours"),
  fuzzy_skin: stay("yours"),
  fuzzy_skin_thickness: stay("yours"),
  fuzzy_skin_point_distance: stay("yours"),
  fuzzy_skin_first_layer: stay("yours"),
  fuzzy_skin_noise_type: stay("yours"),
  fuzzy_skin_scale: stay("yours"),
  fuzzy_skin_octaves: stay("yours"),
  fuzzy_skin_persistence: stay("yours"),
  exclude_object: stay("file"),
  gcode_label_objects: stay("file"),
  gcode_comments: stay("file"),
  gcode_add_line_number: stay("file"),
};

/**
 * What the part looks like, its colours and what was measured on this printer
 * are the person's: a recipe keeps the value they gave these.
 */
export const PERSONS = new Set<string>([
  ...Object.keys(RULES).filter((id) => /^(fuzzy_skin|spiral_|gcode_|mmu_|prime_|wipe_tower_)|_filament$|_compensation(_layers)?$/.test(id)),
  "slicing_mode",
  "print_flow_ratio",
  "brixell_supportless",
  "brixell_supportless_pillars",
  "brixell_color_blocks",
  "enable_prime_tower",
  "brixell_prime_in",
  "flush_into_infill",
  "timelapse_type",
  "print_order",
  "print_sequence",
  "exclude_object",
]);

/** Settings a recipe decides: whatever they were before, its answer takes their place. */
export const GUIDED_SETTINGS: readonly string[] = Object.keys(RULES).filter((id) => !PERSONS.has(id));

/** A rule of one filament: its own value and what it is made of. */
type MaterialRule = (c: Case, own: number, f: FilamentInfo) => { value?: number; why: Why };

const warmer = (c: Case, own: number, f: FilamentInfo): ReturnType<MaterialRule> => {
  // Hotter plastic drips on the way from one piece to the next.
  if (tight(c) && strings(c)) return { why: "noStrings" };
  if (tight(c)) return { value: own + 5, why: "hotBond" };
  if (fast(c)) return { value: own + 5, why: "hotFlow" };
  // Shrinking materials crack between layers when cold, and filled ones block the nozzle.
  if (extreme(c) && !SHRINKS.test(f.material) && !isFilled(f)) return { value: own - 5, why: "coolDetail" };
  return { why: "material" };
};
const calmer = (c: Case, own: number, f: FilamentInfo): ReturnType<MaterialRule> =>
  tight(c) && windShy(f.material) && own > 0 ? { value: Math.round(own * 0.75), why: "lessFan" } : { why: "material" };

/** The same for what belongs to the filament; Rust holds the values to its limits (`core::tuning`). */
export const MATERIAL_RULES: Record<string, MaterialRule> = {
  nozzle_temperature_initial_layer: (c, own) => (gentle(c) ? { value: own + 5, why: "hotStart" } : { why: "material" }),
  nozzle_temperature: warmer,
  hot_plate_temp_initial_layer: (c, own) => (gentle(c) ? { value: own + 5, why: "hotStart" } : { why: "material" }),
  hot_plate_temp: () => ({ why: "material" }),
  chamber_temperatures: () => ({ why: "material" }),
  fan_min_speed: calmer,
  fan_max_speed: calmer,
  overhang_fan_speed: () => ({ why: "material" }),
  close_fan_the_first_x_layers: () => ({ why: "material" }),
  fan_cooling_layer_time: () => ({ why: "material" }),
  slow_down_layer_time: (c, own) => (c.facts.pointed || (extreme(c) && (small(c) || slender(c))) ? { value: own + 3, why: "coolLayers" } : { why: "material" }),
  slow_down_min_speed: () => ({ why: "material" }),
  filament_flow_ratio: () => ({ why: "spool" }),
  filament_max_volumetric_speed: () => ({ why: "spool" }),
  pressure_advance: () => ({ why: "spool" }),
  filament_retraction_length: () => ({ why: "spool" }),
  filament_retraction_speed: () => ({ why: "spool" }),
  filament_retraction_minimum_travel: () => ({ why: "material" }),
  filament_z_hop: (c, own) => (slender(c) && own < 0.6 ? { value: 0.6, why: "clearTall" } : { why: "material" }),
  filament_wipe_distance: () => ({ why: "material" }),
};
