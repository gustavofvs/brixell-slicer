import type { SettingDef, SettingValue } from "./types";

/**
 * Where each process setting lives, page by page and group by group, in the order Bambu
 * Studio uses, so nobody who comes from there has to look for anything. Settings only
 * OrcaSlicer has sit right after their closest relative, or in a group of their own
 * ("bridging", "overhangs"). Settings Bambu Studio has and our engine does not are left out
 * rather than shown doing nothing.
 */
export type SettingPage = "quality" | "strength" | "speed" | "support" | "others";

interface LayoutGroup {
  id: string;
  settings: readonly string[];
}

export const SETTINGS_LAYOUT: readonly { page: SettingPage; groups: readonly LayoutGroup[] }[] = [
  {
    page: "quality",
    groups: [
      { id: "layerHeight", settings: ["layer_height", "initial_layer_print_height"] },
      {
        id: "lineWidth",
        settings: [
          "line_width",
          "initial_layer_line_width",
          "outer_wall_line_width",
          "inner_wall_line_width",
          "top_surface_line_width",
          "sparse_infill_line_width",
          "internal_solid_infill_line_width",
          "support_line_width",
        ],
      },
      {
        id: "seam",
        settings: [
          "seam_position",
          "staggered_inner_seams",
          "seam_gap",
          "seam_slope_type",
          "seam_slope_conditional",
          "scarf_angle_threshold",
          "scarf_overhang_threshold",
          "seam_slope_entire_loop",
          "seam_slope_steps",
          "seam_slope_inner_walls",
          "seam_slope_start_height",
          "seam_slope_min_length",
          "scarf_joint_speed",
          "scarf_joint_flow_ratio",
          "wipe_speed",
          "role_based_wipe_speed",
          "wipe_on_loops",
          "wipe_before_external_loop",
        ],
      },
      {
        id: "precision",
        settings: [
          "slice_closing_radius",
          "resolution",
          "enable_arc_fitting",
          "xy_hole_compensation",
          "xy_contour_compensation",
          "elefant_foot_compensation",
          "elefant_foot_compensation_layers",
          "precise_outer_wall",
          "precise_z_height",
          "hole_to_polyhole",
          "hole_to_polyhole_threshold",
          "hole_to_polyhole_twisted",
        ],
      },
      { id: "ironing", settings: ["ironing_type", "ironing_pattern", "ironing_speed", "ironing_flow", "ironing_spacing", "ironing_inset", "ironing_angle"] },
      {
        id: "wallGenerator",
        settings: [
          "wall_generator",
          "wall_transition_filter_deviation",
          "wall_transition_length",
          "min_bead_width",
          "min_feature_size",
          "min_length_factor",
        ],
      },
      {
        id: "advanced",
        settings: [
          "wall_sequence",
          "is_infill_first",
          "wall_direction",
          "bridge_flow",
          "thick_bridges",
          "print_flow_ratio",
          "top_solid_infill_flow_ratio",
          "bottom_solid_infill_flow_ratio",
          "only_one_wall_top",
          "min_width_top_surface",
          "only_one_wall_first_layer",
          "detect_overhang_wall",
          "reduce_crossing_wall",
          "max_travel_detour_distance",
        ],
      },
      { id: "bridging", settings: ["internal_bridge_flow", "bridge_density", "internal_bridge_density", "thick_internal_bridges", "enable_extra_bridge_layer"] },
      {
        id: "overhangs",
        settings: [
          "make_overhang_printable",
          "make_overhang_printable_angle",
          "make_overhang_printable_hole_size",
          "extra_perimeters_on_overhangs",
          "overhang_reverse",
          "overhang_reverse_internal_only",
          "overhang_reverse_threshold",
        ],
      },
    ],
  },
  {
    page: "strength",
    groups: [
      { id: "walls", settings: ["wall_loops", "alternate_extra_wall", "detect_thin_wall"] },
      {
        id: "shells",
        settings: [
          "top_surface_pattern",
          "top_shell_layers",
          "top_shell_thickness",
          "bottom_surface_pattern",
          "bottom_shell_layers",
          "bottom_shell_thickness",
          "internal_solid_infill_pattern",
        ],
      },
      {
        id: "infill",
        settings: ["sparse_infill_density", "sparse_infill_pattern", "infill_anchor", "infill_anchor_max", "filter_out_gap_fill", "gap_fill_target"],
      },
      {
        id: "advanced",
        settings: [
          "infill_wall_overlap",
          "top_bottom_infill_wall_overlap",
          "infill_direction",
          "solid_infill_direction",
          "rotate_solid_infill_direction",
          "bridge_angle",
          "internal_bridge_angle",
          "minimum_sparse_infill_area",
          "infill_combination",
          "infill_combination_max_layer_height",
          "detect_narrow_internal_solid_infill",
          "ensure_vertical_shell_thickness",
          "small_area_infill_flow_compensation",
          "sparse_infill_filament",
          "solid_infill_filament",
          "wall_filament",
        ],
      },
    ],
  },
  {
    page: "speed",
    groups: [
      { id: "firstLayerSpeed", settings: ["initial_layer_speed", "initial_layer_infill_speed", "initial_layer_travel_speed", "slow_down_layers"] },
      {
        id: "otherLayersSpeed",
        settings: [
          "outer_wall_speed",
          "inner_wall_speed",
          "small_perimeter_speed",
          "small_perimeter_threshold",
          "sparse_infill_speed",
          "internal_solid_infill_speed",
          "top_surface_speed",
          "enable_overhang_speed",
          "overhang_1_4_speed",
          "overhang_2_4_speed",
          "overhang_3_4_speed",
          "overhang_4_4_speed",
          "overhang_totally_speed",
          "overhang_speed_classic",
          "slowdown_for_curled_perimeters",
          "bridge_speed",
          "internal_bridge_speed",
          "gap_infill_speed",
          "support_speed",
          "support_interface_speed",
        ],
      },
      { id: "travelSpeed", settings: ["travel_speed", "travel_speed_z"] },
      {
        id: "acceleration",
        settings: [
          "default_acceleration",
          "travel_acceleration",
          "initial_layer_acceleration",
          "outer_wall_acceleration",
          "inner_wall_acceleration",
          "top_surface_acceleration",
          "sparse_infill_acceleration",
          "internal_solid_infill_acceleration",
          "bridge_acceleration",
          "accel_to_decel_enable",
          "accel_to_decel_factor",
        ],
      },
      {
        id: "jerk",
        settings: ["default_jerk", "outer_wall_jerk", "inner_wall_jerk", "infill_jerk", "top_surface_jerk", "initial_layer_jerk", "travel_jerk"],
      },
      { id: "advanced", settings: ["max_volumetric_extrusion_rate_slope", "max_volumetric_extrusion_rate_slope_segment_length"] },
    ],
  },
  {
    page: "support",
    groups: [
      {
        id: "support",
        settings: [
          "enable_support",
          "brixell_support_auto",
          "brixell_support_everything",
          "brixell_supportless",
          "brixell_supportless_pillars",
          "support_type",
          "support_style",
          "support_threshold_angle",
          "support_threshold_overlap",
          "support_on_build_plate_only",
          "support_critical_regions_only",
          "support_remove_small_overhang",
          "enforce_support_layers",
        ],
      },
      { id: "raft", settings: ["raft_layers", "raft_contact_distance", "raft_expansion"] },
      { id: "supportFilament", settings: ["support_filament", "support_interface_filament"] },
      {
        id: "advanced",
        settings: [
          "raft_first_layer_density",
          "raft_first_layer_expansion",
          "tree_support_wall_count",
          "support_top_z_distance",
          "support_bottom_z_distance",
          "support_base_pattern",
          "support_base_pattern_spacing",
          "support_angle",
          "support_interface_top_layers",
          "support_interface_bottom_layers",
          "support_interface_pattern",
          "support_interface_loop_pattern",
          "support_interface_spacing",
          "support_bottom_interface_spacing",
          "support_expansion",
          "support_object_xy_distance",
          "support_object_first_layer_gap",
          "bridge_no_support",
          "max_bridge_length",
        ],
      },
      {
        id: "treeSupport",
        settings: [
          "tree_support_branch_distance",
          "tree_support_branch_distance_organic",
          "tree_support_branch_diameter",
          "tree_support_branch_diameter_organic",
          "tree_support_branch_angle",
          "tree_support_branch_angle_organic",
          "tree_support_angle_slow",
          "tree_support_branch_diameter_angle",
          "tree_support_tip_diameter",
          "tree_support_top_rate",
          "tree_support_auto_brim",
          "tree_support_brim_width",
        ],
      },
    ],
  },
  {
    page: "others",
    groups: [
      {
        id: "bedAdhesion",
        settings: [
          "skirt_loops",
          "skirt_height",
          "skirt_distance",
          "skirt_type",
          "skirt_start_angle",
          "skirt_speed",
          "min_skirt_length",
          "draft_shield",
          "single_loop_draft_shield",
          "brim_type",
          "brim_width",
          "brim_object_gap",
        ],
      },
      {
        id: "primeTower",
        settings: [
          "enable_prime_tower",
          "brixell_prime_in",
          "prime_tower_width",
          "prime_tower_max_speed",
          "prime_tower_brim_width",
          "prime_tower_infill_gap",
          "prime_tower_rib_wall",
          "prime_tower_extra_rib_length",
          "prime_tower_rib_width",
          "prime_tower_fillet_wall",
          "prime_volume",
          "wipe_tower_extra_flow",
          "wipe_tower_filament",
        ],
      },
      { id: "flush", settings: ["brixell_color_blocks", "flush_into_infill"] },
      {
        id: "specialMode",
        settings: [
          "slicing_mode",
          "print_sequence",
          "print_order",
          "spiral_mode",
          "spiral_mode_smooth",
          "spiral_mode_max_xy_smoothing",
          "spiral_starting_flow_ratio",
          "spiral_finishing_flow_ratio",
          "timelapse_type",
          "fuzzy_skin",
          "fuzzy_skin_noise_type",
          "fuzzy_skin_point_distance",
          "fuzzy_skin_thickness",
          "fuzzy_skin_scale",
          "fuzzy_skin_octaves",
          "fuzzy_skin_persistence",
          "fuzzy_skin_first_layer",
        ],
      },
      {
        id: "advanced",
        settings: [
          "interlocking_beam",
          "mmu_segmented_region_max_width",
          "mmu_segmented_region_interlocking_depth",
          "interlocking_beam_width",
          "interlocking_orientation",
          "interlocking_beam_layer_count",
          "interlocking_depth",
          "interlocking_boundary_avoidance",
        ],
      },
      { id: "gcodeOutput", settings: ["reduce_infill_retraction", "gcode_add_line_number", "gcode_comments", "gcode_label_objects", "exclude_object"] },
    ],
  },
];

/** Settings that only mean something with several filaments; a printer with one does not list them. */
const SEVERAL_FILAMENTS = new Set([
  ...SETTINGS_LAYOUT.find((p) => p.page === "others")!
    .groups.filter((g) => ["primeTower", "flush", "advanced"].includes(g.id))
    .flatMap((g) => g.settings),
  "support_filament",
  "support_interface_filament",
  "sparse_infill_filament",
  "solid_infill_filament",
  "wall_filament",
]);

/** One line with a box for each amount of overhang, as in Bambu Studio: which setting and the share of the line in the air. */
export const OVERHANG_ROW = [
  { id: "overhang_1_4_speed", from: "10%" },
  { id: "overhang_2_4_speed", from: "25%" },
  { id: "overhang_3_4_speed", from: "50%" },
  { id: "overhang_4_4_speed", from: "75%" },
  { id: "overhang_totally_speed", from: "100%" },
] as const;

const HOME = new Map(SETTINGS_LAYOUT.flatMap(({ page, groups }) => groups.flatMap((g) => g.settings.map((id) => [id, { page, group: g.id }] as const))));

/** The page and group of a setting; one with no place goes to the end of "Others". */
export function settingHome(id: string): { page: SettingPage; group: string } {
  return HOME.get(id) ?? { page: "others", group: "more" };
}

/** Pages with the settings this printer has, in order; empty groups and pages are dropped. */
export function settingPages(defs: readonly SettingDef[], multiMaterial: boolean): { page: SettingPage; groups: { id: string; defs: SettingDef[] }[] }[] {
  const byId = new Map(defs.filter((d) => multiMaterial || !SEVERAL_FILAMENTS.has(d.id)).map((d) => [d.id, d]));
  const strays = defs.filter((d) => !HOME.has(d.id));
  return SETTINGS_LAYOUT.map(({ page, groups }) => ({
    page,
    groups: [
      ...groups.map((g) => ({ id: g.id, defs: g.settings.map((id) => byId.get(id)).filter((d): d is SettingDef => d !== undefined) })),
      ...(page === "others" ? [{ id: "more", defs: strays }] : []),
    ].filter((g) => g.defs.length > 0),
  })).filter((p) => p.groups.length > 0);
}

type Values = Record<string, SettingValue | undefined>;

interface Rule {
  /** The setting it hangs on. */
  on: string;
  /** Whether that setting gives this one something to do. */
  when: (value: SettingValue) => boolean;
  /** Bambu Studio takes some lines away and only dims others. */
  dim?: boolean;
}

const on = (value: SettingValue) => value === true;
const some = (value: SettingValue) => Number(value) > 0;
const not = (...options: string[]) => (value: SettingValue) => !options.includes(String(value));
const oneOf = (...options: string[]) => (value: SettingValue) => options.includes(String(value));
const tree = (value: SettingValue) => String(value).startsWith("tree");

const rules = (ids: string[], rule: Rule): [string, Rule][] => ids.map((id) => [id, rule]);

/** What each line depends on, checked against what the Brixell engine reads. */
const RULES = new Map<string, Rule>([
  // Quality
  ...rules(
    [
      "seam_slope_conditional",
      "scarf_overhang_threshold",
      "seam_slope_entire_loop",
      "seam_slope_steps",
      "seam_slope_inner_walls",
      "seam_slope_start_height",
      "seam_slope_min_length",
      "scarf_joint_speed",
      "scarf_joint_flow_ratio",
    ],
    { on: "seam_slope_type", when: not("none") },
  ),
  ["scarf_angle_threshold", { on: "seam_slope_conditional", when: on }],
  ...rules(["hole_to_polyhole_threshold", "hole_to_polyhole_twisted"], { on: "hole_to_polyhole", when: on }),
  ...rules(["ironing_pattern", "ironing_speed", "ironing_flow", "ironing_spacing", "ironing_inset", "ironing_angle"], {
    on: "ironing_type",
    when: not("no ironing"),
  }),
  ...rules(["wall_transition_filter_deviation", "wall_transition_length", "min_bead_width", "min_feature_size", "min_length_factor"], {
    on: "wall_generator",
    when: oneOf("arachne"),
  }),
  ["min_width_top_surface", { on: "only_one_wall_top", when: on }],
  ["max_travel_detour_distance", { on: "reduce_crossing_wall", when: on }],
  ...rules(["make_overhang_printable_angle", "make_overhang_printable_hole_size"], { on: "make_overhang_printable", when: on }),
  ...rules(["overhang_reverse_internal_only", "overhang_reverse_threshold"], { on: "overhang_reverse", when: on }),
  // Strength
  ["detect_thin_wall", { on: "wall_generator", when: not("arachne"), dim: true }],
  ...rules(["top_surface_pattern", "top_shell_thickness"], { on: "top_shell_layers", when: some, dim: true }),
  ...rules(["bottom_surface_pattern", "bottom_shell_thickness"], { on: "bottom_shell_layers", when: some, dim: true }),
  ...rules(["sparse_infill_pattern", "infill_anchor_max", "minimum_sparse_infill_area", "infill_combination", "sparse_infill_filament"], {
    on: "sparse_infill_density",
    when: some,
  }),
  ["infill_anchor", { on: "infill_anchor_max", when: some }],
  ["infill_combination_max_layer_height", { on: "infill_combination", when: on }],
  // Speed
  ...rules([...OVERHANG_ROW.map((o) => o.id), "overhang_speed_classic"], { on: "enable_overhang_speed", when: on }),
  ["accel_to_decel_factor", { on: "accel_to_decel_enable", when: on, dim: true }],
  ...rules(["outer_wall_jerk", "inner_wall_jerk", "infill_jerk", "top_surface_jerk", "initial_layer_jerk", "travel_jerk"], {
    on: "default_jerk",
    when: some,
    dim: true,
  }),
  ["max_volumetric_extrusion_rate_slope_segment_length", { on: "max_volumetric_extrusion_rate_slope", when: some }],
  // Support. Only dimmed: painted supports and the raft use them with supports off.
  ...rules(
    [
      "support_type",
      "support_style",
      "support_threshold_angle",
      "support_on_build_plate_only",
      "support_remove_small_overhang",
      "support_top_z_distance",
      "support_bottom_z_distance",
      "support_base_pattern",
      "support_base_pattern_spacing",
      "support_angle",
      "support_interface_top_layers",
      "support_interface_bottom_layers",
      "support_interface_pattern",
      "support_interface_loop_pattern",
      "support_interface_spacing",
      "support_bottom_interface_spacing",
      "support_expansion",
      "support_object_xy_distance",
      "support_object_first_layer_gap",
      "bridge_no_support",
      "brixell_support_auto",
      "brixell_support_everything",
    ],
    { on: "enable_support", when: on, dim: true },
  ),
  ["support_threshold_overlap", { on: "support_threshold_angle", when: (v) => Number(v) === 0, dim: true }],
  ["max_bridge_length", { on: "bridge_no_support", when: on }],
  ["brixell_supportless_pillars", { on: "brixell_supportless", when: on }],
  ...rules(["raft_contact_distance", "raft_expansion"], { on: "raft_layers", when: some }),
  ...rules(
    [
      "tree_support_wall_count",
      "tree_support_branch_diameter_angle",
      "tree_support_tip_diameter",
      "tree_support_top_rate",
      "tree_support_auto_brim",
    ],
    { on: "support_type", when: tree },
  ),
  ["tree_support_brim_width", { on: "tree_support_auto_brim", when: (v) => v === false }],
  // Others
  ...rules(["skirt_height", "skirt_distance", "skirt_type", "skirt_start_angle", "skirt_speed", "draft_shield"], {
    on: "skirt_loops",
    when: some,
    dim: true,
  }),
  ["single_loop_draft_shield", { on: "draft_shield", when: oneOf("enabled") }],
  ...rules(["brim_width", "brim_object_gap"], { on: "brim_type", when: not("no_brim"), dim: true }),
  ...rules(
    [
      "brixell_prime_in",
      "prime_tower_width",
      "prime_tower_max_speed",
      "prime_tower_brim_width",
      "prime_tower_infill_gap",
      "prime_tower_rib_wall",
      "prime_volume",
      "wipe_tower_extra_flow",
      "wipe_tower_filament",
    ],
    { on: "enable_prime_tower", when: on },
  ),
  ...rules(["prime_tower_extra_rib_length", "prime_tower_rib_width", "prime_tower_fillet_wall"], { on: "prime_tower_rib_wall", when: on }),
  ...rules(["spiral_mode_smooth", "spiral_starting_flow_ratio", "spiral_finishing_flow_ratio"], { on: "spiral_mode", when: on }),
  ["spiral_mode_max_xy_smoothing", { on: "spiral_mode_smooth", when: on }],
  ...rules(["fuzzy_skin_noise_type", "fuzzy_skin_point_distance", "fuzzy_skin_thickness", "fuzzy_skin_first_layer"], { on: "fuzzy_skin", when: not("none") }),
  ["fuzzy_skin_scale", { on: "fuzzy_skin_noise_type", when: not("classic") }],
  ["fuzzy_skin_octaves", { on: "fuzzy_skin_noise_type", when: not("classic", "voronoi") }],
  ["fuzzy_skin_persistence", { on: "fuzzy_skin_noise_type", when: oneOf("perlin", "billow") }],
  ["mmu_segmented_region_interlocking_depth", { on: "interlocking_beam", when: (v) => v === false }],
  ...rules(["interlocking_beam_width", "interlocking_orientation", "interlocking_beam_layer_count", "interlocking_depth", "interlocking_boundary_avoidance"], {
    on: "interlocking_beam",
    when: on,
  }),
]);

/** Branch sizes of the two families of tree supports: the organic ones have their own. */
const ORGANIC = new Set(["tree_support_branch_distance_organic", "tree_support_branch_diameter_organic", "tree_support_branch_angle_organic", "tree_support_angle_slow"]);
const BRANCHES = new Set(["tree_support_branch_distance", "tree_support_branch_diameter", "tree_support_branch_angle"]);

/** What the engine decides by itself on automatic supports. */
const BY_ITSELF = new Set([
  "support_type",
  "brixell_support_everything",
  "support_on_build_plate_only",
  "support_critical_regions_only",
  "support_remove_small_overhang",
  "bridge_no_support",
  "max_bridge_length",
]);

export interface SettingUse {
  /** "hidden" and "dim" lines do nothing with the values of now. */
  state: "on" | "dim" | "hidden";
  /** The setting to change for this one to work. */
  needs?: string;
}

/**
 * Whether a setting does something with these values, as Bambu Studio shows it: a line that
 * depends on another one goes away or gets dim. A value the profile does not have hides nothing.
 */
export function settingUse(id: string, all: Values): SettingUse {
  const auto = all.enable_support === true && all.brixell_support_auto === true;
  if (auto && BY_ITSELF.has(id)) return { state: "dim", needs: "brixell_support_auto" };
  // The automatic ones are always branches.
  const values = auto ? { ...all, support_type: "tree(auto)" } : all;
  if (ORGANIC.has(id) || BRANCHES.has(id)) {
    const type = values.support_type;
    if (type !== undefined && !tree(type)) return { state: "hidden", needs: "support_type" };
    const style = values.support_style;
    if (style !== undefined && (style === "organic") !== ORGANIC.has(id)) return { state: "hidden", needs: "support_style" };
    return auto ? { state: "on" } : settingUse("support_type", values);
  }
  const rule = RULES.get(id);
  if (!rule) return { state: "on" };
  const above = settingUse(rule.on, values);
  if (above.state === "hidden") return above;
  const value = values[rule.on];
  if (value === undefined || rule.when(value)) return above;
  // The raft is built with the support settings.
  if (rule.on === "enable_support" && Number(values.raft_layers ?? 0) > 0) return { state: "on" };
  return { state: rule.dim ? "dim" : "hidden", needs: rule.on };
}
