import type { SettingDef } from "./types";

/**
 * Where each process setting lives, page by page and group by group, in the order
 * OrcaSlicer uses (Bambu Studio and Anycubic Slicer Next follow it), so nobody who comes
 * from those has to look for anything. Setting ids are Orca's own. Settings Orca has and
 * our engine does not are left out rather than shown doing nothing.
 */
export type OrcaPage = "quality" | "strength" | "speed" | "support" | "multimaterial" | "others";

interface OrcaGroup {
  id: string;
  settings: readonly string[];
}

export const ORCA_LAYOUT: readonly { page: OrcaPage; groups: readonly OrcaGroup[] }[] = [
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
          "seam_gap",
          "staggered_inner_seams",
          "seam_slope_type",
          "seam_slope_conditional",
          "scarf_angle_threshold",
          "scarf_overhang_threshold",
          "seam_slope_entire_loop",
          "seam_slope_min_length",
          "seam_slope_steps",
          "scarf_joint_speed",
          "scarf_joint_flow_ratio",
          "seam_slope_start_height",
          "seam_slope_inner_walls",
          "role_based_wipe_speed",
          "wipe_speed",
          "wipe_on_loops",
          "wipe_before_external_loop",
        ],
      },
      {
        id: "precision",
        settings: [
          "resolution",
          "enable_arc_fitting",
          "xy_hole_compensation",
          "xy_contour_compensation",
          "elefant_foot_compensation",
          "elefant_foot_compensation_layers",
          "precise_outer_wall",
          "precise_z_height",
          "slice_closing_radius",
          "hole_to_polyhole",
          "hole_to_polyhole_threshold",
          "hole_to_polyhole_twisted",
        ],
      },
      { id: "ironing", settings: ["ironing_type", "ironing_pattern", "ironing_flow", "ironing_spacing", "ironing_inset", "ironing_angle"] },
      {
        id: "wallGenerator",
        settings: [
          "wall_generator",
          "wall_transition_filter_deviation",
          "wall_transition_length",
          "min_feature_size",
          "min_length_factor",
          "min_bead_width",
        ],
      },
      {
        id: "wallsAndSurfaces",
        settings: [
          "wall_sequence",
          "is_infill_first",
          "wall_direction",
          "reduce_crossing_wall",
          "max_travel_detour_distance",
          "print_flow_ratio",
          "top_solid_infill_flow_ratio",
          "bottom_solid_infill_flow_ratio",
          "only_one_wall_top",
          "min_width_top_surface",
          "only_one_wall_first_layer",
        ],
      },
      { id: "bridging", settings: ["bridge_flow", "internal_bridge_flow", "bridge_density", "internal_bridge_density", "thick_bridges", "thick_internal_bridges", "enable_extra_bridge_layer"] },
      {
        id: "overhangs",
        settings: [
          "detect_overhang_wall",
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
        settings: ["top_shell_layers", "top_shell_thickness", "top_surface_pattern", "bottom_shell_layers", "bottom_shell_thickness", "bottom_surface_pattern"],
      },
      {
        id: "infill",
        settings: [
          "sparse_infill_density",
          "sparse_infill_pattern",
          "infill_direction",
          "infill_anchor",
          "infill_anchor_max",
          "infill_combination",
          "infill_combination_max_layer_height",
          "internal_solid_infill_pattern",
          "solid_infill_direction",
          "rotate_solid_infill_direction",
          "gap_fill_target",
          "infill_wall_overlap",
          "top_bottom_infill_wall_overlap",
          "small_area_infill_flow_compensation",
        ],
      },
      {
        id: "advanced",
        settings: [
          "bridge_angle",
          "internal_bridge_angle",
          "minimum_sparse_infill_area",
          "ensure_vertical_shell_thickness",
          "detect_narrow_internal_solid_infill",
          "filter_out_gap_fill",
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
          "small_perimeter_speed",
          "small_perimeter_threshold",
          "inner_wall_speed",
          "sparse_infill_speed",
          "internal_solid_infill_speed",
          "top_surface_speed",
          "gap_infill_speed",
          "ironing_speed",
          "support_speed",
          "support_interface_speed",
        ],
      },
      {
        id: "overhangSpeed",
        settings: [
          "enable_overhang_speed",
          "slowdown_for_curled_perimeters",
          "overhang_1_4_speed",
          "overhang_2_4_speed",
          "overhang_3_4_speed",
          "overhang_4_4_speed",
          "overhang_totally_speed",
          "overhang_speed_classic",
          "bridge_speed",
          "internal_bridge_speed",
        ],
      },
      { id: "travelSpeed", settings: ["travel_speed", "travel_speed_z"] },
      {
        id: "acceleration",
        settings: [
          "default_acceleration",
          "outer_wall_acceleration",
          "inner_wall_acceleration",
          "bridge_acceleration",
          "sparse_infill_acceleration",
          "internal_solid_infill_acceleration",
          "initial_layer_acceleration",
          "top_surface_acceleration",
          "travel_acceleration",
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
        ],
      },
      { id: "raft", settings: ["raft_layers", "raft_contact_distance", "raft_first_layer_density", "raft_first_layer_expansion", "raft_expansion", "enforce_support_layers"] },
      {
        id: "advanced",
        settings: [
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
          "tree_support_tip_diameter",
          "tree_support_branch_distance",
          "tree_support_branch_distance_organic",
          "tree_support_top_rate",
          "tree_support_branch_diameter",
          "tree_support_branch_diameter_organic",
          "tree_support_branch_angle",
          "tree_support_branch_angle_organic",
          "tree_support_angle_slow",
          "tree_support_branch_diameter_angle",
          "tree_support_wall_count",
          "tree_support_auto_brim",
          "tree_support_brim_width",
        ],
      },
    ],
  },
  {
    page: "multimaterial",
    groups: [
      {
        id: "primeTower",
        settings: [
          "enable_prime_tower",
          "brixell_prime_in",
          "prime_tower_width",
          "prime_volume",
          "prime_tower_brim_width",
          "prime_tower_infill_gap",
          "prime_tower_max_speed",
          "wipe_tower_extra_flow",
          "prime_tower_rib_wall",
          "prime_tower_rib_width",
          "prime_tower_extra_rib_length",
          "prime_tower_fillet_wall",
        ],
      },
      {
        id: "filamentForFeatures",
        settings: [
          "wall_filament",
          "sparse_infill_filament",
          "solid_infill_filament",
          "support_filament",
          "support_interface_filament",
          "wipe_tower_filament",
        ],
      },
      { id: "painting", settings: [
          "mmu_segmented_region_max_width",
          "mmu_segmented_region_interlocking_depth",
          "interlocking_beam",
          "interlocking_beam_width",
          "interlocking_orientation",
          "interlocking_beam_layer_count",
          "interlocking_depth",
          "interlocking_boundary_avoidance",
        ] },
      { id: "flush", settings: ["brixell_color_blocks", "flush_into_infill"] },
    ],
  },
  {
    page: "others",
    groups: [
      { id: "skirt", settings: [
          "skirt_loops",
          "skirt_type",
          "min_skirt_length",
          "skirt_distance",
          "skirt_start_angle",
          "skirt_height",
          "skirt_speed",
          "draft_shield",
          "single_loop_draft_shield",
        ],
      },
      { id: "brim", settings: ["brim_type", "brim_width", "brim_object_gap"] },
      { id: "specialMode", settings: [
          "slicing_mode",
          "print_sequence",
          "print_order",
          "spiral_mode",
          "spiral_mode_smooth",
          "spiral_mode_max_xy_smoothing",
          "timelapse_type",
          "spiral_starting_flow_ratio",
          "spiral_finishing_flow_ratio",
        ],
      },
      { id: "fuzzySkin", settings: ["fuzzy_skin", "fuzzy_skin_point_distance", "fuzzy_skin_thickness", "fuzzy_skin_first_layer", "fuzzy_skin_noise_type", "fuzzy_skin_scale", "fuzzy_skin_octaves", "fuzzy_skin_persistence"] },
      { id: "gcodeOutput", settings: ["reduce_infill_retraction", "gcode_add_line_number", "gcode_comments", "gcode_label_objects", "exclude_object"] },
    ],
  },
];

const HOME = new Map(ORCA_LAYOUT.flatMap(({ page, groups }) => groups.flatMap((g) => g.settings.map((id) => [id, { page, group: g.id }] as const))));

/** The page and group of a setting; one Orca does not place goes to the end of "Others". */
export function orcaHome(id: string): { page: OrcaPage; group: string } {
  return HOME.get(id) ?? { page: "others", group: "more" };
}

/** Pages with the settings this printer has, in Orca's order; empty groups and pages are dropped. */
export function orcaPages(defs: readonly SettingDef[], multiMaterial: boolean): { page: OrcaPage; groups: { id: string; defs: SettingDef[] }[] }[] {
  const byId = new Map(defs.map((d) => [d.id, d]));
  const strays = defs.filter((d) => !HOME.has(d.id));
  return ORCA_LAYOUT.filter(({ page }) => page !== "multimaterial" || multiMaterial)
    .map(({ page, groups }) => ({
      page,
      groups: [
        ...groups.map((g) => ({ id: g.id, defs: g.settings.map((id) => byId.get(id)).filter((d): d is SettingDef => d !== undefined) })),
        ...(page === "others" ? [{ id: "more", defs: strays }] : []),
      ].filter((g) => g.defs.length > 0),
    }))
    .filter((p) => p.groups.length > 0);
}
