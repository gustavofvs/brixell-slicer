//! The print settings the Brixell interface shows, with their limits.
//!
//! Each setting uses the same id as OrcaSlicer, so an override goes straight
//! into the process profile handed to the slicer. The text that explains each
//! setting (what it does, when to change it, what it costs) lives with the
//! interface strings, keyed by the same id.

use crate::profiles::Profile;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Group {
    Quality,
    Strength,
    Speed,
    Support,
    Adhesion,
    MultiColor,
    Special,
}

/// Simple settings are always visible; advanced ones only in advanced mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Level {
    Simple,
    Advanced,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Kind {
    #[serde(rename_all = "camelCase")]
    Number {
        min: f64,
        max: f64,
        step: f64,
        unit: &'static str,
        /// Stored by Orca as "15%".
        percent: bool,
    },
    Integer {
        min: i64,
        max: i64,
    },
    Toggle,
    Choice {
        options: &'static [&'static str],
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingDef {
    pub id: &'static str,
    pub group: Group,
    pub level: Level,
    pub kind: Kind,
    /// Sub-heading inside the group's tab (Orca's "Walls", "Top/bottom", ...).
    pub section: &'static str,
}

impl SettingDef {
    const fn sec(self, section: &'static str) -> Self {
        SettingDef { section, ..self }
    }
}

const fn num(
    id: &'static str,
    group: Group,
    level: Level,
    min: f64,
    max: f64,
    step: f64,
    unit: &'static str,
) -> SettingDef {
    SettingDef {
        id,
        group,
        level,
        kind: Kind::Number {
            min,
            max,
            step,
            unit,
            percent: false,
        },
        section: "",
    }
}

/// A number Orca stores as "15%".
const fn pct(
    id: &'static str,
    group: Group,
    level: Level,
    min: f64,
    max: f64,
    step: f64,
) -> SettingDef {
    SettingDef {
        id,
        group,
        level,
        kind: Kind::Number {
            min,
            max,
            step,
            unit: "%",
            percent: true,
        },
        section: "",
    }
}

const fn int(id: &'static str, group: Group, level: Level, min: i64, max: i64) -> SettingDef {
    SettingDef {
        id,
        group,
        level,
        kind: Kind::Integer { min, max },
        section: "",
    }
}

const fn toggle(id: &'static str, group: Group, level: Level) -> SettingDef {
    SettingDef {
        id,
        group,
        level,
        kind: Kind::Toggle,
        section: "",
    }
}

const fn choice(
    id: &'static str,
    group: Group,
    level: Level,
    options: &'static [&'static str],
) -> SettingDef {
    SettingDef {
        id,
        group,
        level,
        kind: Kind::Choice { options },
        section: "",
    }
}

use Group::*;
use Level::*;

/// Every setting the interface offers, in display order.
pub static SETTINGS: &[SettingDef] = &[
    num("layer_height", Quality, Simple, 0.04, 0.6, 0.01, "mm").sec("layers"),
    num(
        "initial_layer_print_height",
        Quality,
        Advanced,
        0.1,
        0.6,
        0.01,
        "mm",
    )
    .sec("layers"),
    num("line_width", Quality, Advanced, 0.2, 1.2, 0.01, "mm").sec("lineWidth"),
    num(
        "initial_layer_line_width",
        Quality,
        Advanced,
        0.2,
        1.2,
        0.01,
        "mm",
    )
    .sec("lineWidth"),
    num(
        "outer_wall_line_width",
        Quality,
        Advanced,
        0.2,
        1.2,
        0.01,
        "mm",
    )
    .sec("lineWidth"),
    num(
        "inner_wall_line_width",
        Quality,
        Advanced,
        0.2,
        1.2,
        0.01,
        "mm",
    )
    .sec("lineWidth"),
    num(
        "top_surface_line_width",
        Quality,
        Advanced,
        0.2,
        1.2,
        0.01,
        "mm",
    )
    .sec("lineWidth"),
    num(
        "sparse_infill_line_width",
        Quality,
        Advanced,
        0.2,
        1.2,
        0.01,
        "mm",
    )
    .sec("lineWidth"),
    num(
        "internal_solid_infill_line_width",
        Quality,
        Advanced,
        0.2,
        1.2,
        0.01,
        "mm",
    )
    .sec("lineWidth"),
    num(
        "support_line_width",
        Quality,
        Advanced,
        0.2,
        1.2,
        0.01,
        "mm",
    )
    .sec("lineWidth"),
    choice(
        "seam_position",
        Quality,
        Advanced,
        &["aligned", "nearest", "back", "random"],
    )
    .sec("seam"),
    pct("seam_gap", Quality, Advanced, 0.0, 50.0, 1.0).sec("seam"),
    num("resolution", Quality, Advanced, 0.001, 0.1, 0.001, "mm").sec("precision"),
    toggle("enable_arc_fitting", Quality, Advanced).sec("precision"),
    toggle("precise_outer_wall", Quality, Advanced).sec("precision"),
    num(
        "xy_hole_compensation",
        Quality,
        Advanced,
        -2.0,
        2.0,
        0.01,
        "mm",
    )
    .sec("precision"),
    num(
        "xy_contour_compensation",
        Quality,
        Advanced,
        -2.0,
        2.0,
        0.01,
        "mm",
    )
    .sec("precision"),
    num(
        "elefant_foot_compensation",
        Quality,
        Advanced,
        0.0,
        1.0,
        0.01,
        "mm",
    )
    .sec("precision"),
    int("elefant_foot_compensation_layers", Quality, Advanced, 1, 10).sec("precision"),
    choice(
        "ironing_type",
        Quality,
        Advanced,
        &["no ironing", "top", "topmost", "solid"],
    )
    .sec("ironing"),
    pct("ironing_flow", Quality, Advanced, 1.0, 100.0, 1.0).sec("ironing"),
    num("ironing_spacing", Quality, Advanced, 0.05, 1.0, 0.01, "mm").sec("ironing"),
    num("ironing_inset", Quality, Advanced, 0.0, 5.0, 0.05, "mm").sec("ironing"),
    num("ironing_speed", Quality, Advanced, 5.0, 300.0, 5.0, "mm/s").sec("ironing"),
    num("ironing_angle", Quality, Advanced, -1.0, 359.0, 1.0, "°").sec("ironing"),
    choice("wall_generator", Quality, Advanced, &["classic", "arachne"]).sec("wallGenerator"),
    pct("min_bead_width", Quality, Advanced, 5.0, 100.0, 1.0).sec("wallGenerator"),
    pct("min_feature_size", Quality, Advanced, 5.0, 100.0, 1.0).sec("wallGenerator"),
    choice(
        "wall_sequence",
        Quality,
        Advanced,
        &["inner wall/outer wall", "outer wall/inner wall"],
    )
    .sec("walls"),
    choice("wall_direction", Quality, Advanced, &["auto", "ccw", "cw"]).sec("walls"),
    toggle("is_infill_first", Quality, Advanced).sec("walls"),
    toggle("reduce_crossing_wall", Quality, Advanced).sec("walls"),
    num(
        "max_travel_detour_distance",
        Quality,
        Advanced,
        0.0,
        100.0,
        1.0,
        "mm",
    )
    .sec("walls"),
    toggle("only_one_wall_first_layer", Quality, Advanced).sec("walls"),
    toggle("detect_overhang_wall", Quality, Advanced).sec("walls"),
    choice(
        "gap_fill_target",
        Quality,
        Advanced,
        &["everywhere", "topbottom", "nowhere"],
    )
    .sec("walls"),
    num("print_flow_ratio", Quality, Advanced, 0.5, 1.5, 0.01, "").sec("flow"),
    num(
        "top_solid_infill_flow_ratio",
        Quality,
        Advanced,
        0.5,
        1.5,
        0.01,
        "",
    )
    .sec("flow"),
    num(
        "bottom_solid_infill_flow_ratio",
        Quality,
        Advanced,
        0.5,
        1.5,
        0.01,
        "",
    )
    .sec("flow"),
    num("bridge_flow", Quality, Advanced, 0.5, 2.0, 0.01, "").sec("flow"),
    num(
        "internal_bridge_flow",
        Quality,
        Advanced,
        0.5,
        2.0,
        0.01,
        "",
    )
    .sec("flow"),
    int("wall_loops", Strength, Simple, 1, 10).sec("walls"),
    int("top_shell_layers", Strength, Advanced, 0, 20).sec("topBottom"),
    num(
        "top_shell_thickness",
        Strength,
        Advanced,
        0.0,
        10.0,
        0.1,
        "mm",
    )
    .sec("topBottom"),
    choice(
        "top_surface_pattern",
        Strength,
        Advanced,
        &[
            "monotonicline",
            "monotonic",
            "rectilinear",
            "alignedrectilinear",
            "concentric",
        ],
    )
    .sec("topBottom"),
    int("bottom_shell_layers", Strength, Advanced, 0, 20).sec("topBottom"),
    num(
        "bottom_shell_thickness",
        Strength,
        Advanced,
        0.0,
        10.0,
        0.1,
        "mm",
    )
    .sec("topBottom"),
    choice(
        "bottom_surface_pattern",
        Strength,
        Advanced,
        &[
            "monotonic",
            "monotonicline",
            "rectilinear",
            "alignedrectilinear",
            "concentric",
        ],
    )
    .sec("topBottom"),
    pct("sparse_infill_density", Strength, Simple, 0.0, 100.0, 1.0).sec("infill"),
    toggle("infill_combination", Strength, Advanced).sec("infill"),
    pct(
        "infill_combination_max_layer_height",
        Strength,
        Advanced,
        0.0,
        100.0,
        1.0,
    )
    .sec("infill"),
    choice(
        "sparse_infill_pattern",
        Strength,
        Advanced,
        &[
            "grid",
            "gyroid",
            "cubic",
            "adaptivecubic",
            "lightning",
            "honeycomb",
            "3dhoneycomb",
            "triangles",
            "tri-hexagon",
            "line",
            "rectilinear",
            "alignedrectilinear",
            "concentric",
            "crosshatch",
        ],
    )
    .sec("infill"),
    num("infill_direction", Strength, Advanced, 0.0, 359.0, 1.0, "°").sec("infill"),
    pct("infill_wall_overlap", Strength, Advanced, 0.0, 100.0, 1.0).sec("infill"),
    pct(
        "top_bottom_infill_wall_overlap",
        Strength,
        Advanced,
        0.0,
        100.0,
        1.0,
    )
    .sec("infill"),
    toggle("rotate_solid_infill_direction", Strength, Advanced).sec("infill"),
    toggle("small_area_infill_flow_compensation", Strength, Advanced).sec("infill"),
    pct("infill_anchor", Strength, Advanced, 0.0, 1000.0, 10.0).sec("infill"),
    num(
        "infill_anchor_max",
        Strength,
        Advanced,
        0.0,
        100.0,
        1.0,
        "mm",
    )
    .sec("infill"),
    num(
        "minimum_sparse_infill_area",
        Strength,
        Advanced,
        0.0,
        500.0,
        1.0,
        "mm²",
    )
    .sec("infill"),
    choice(
        "ensure_vertical_shell_thickness",
        Strength,
        Advanced,
        &[
            "none",
            "ensure_critical_only",
            "ensure_moderate",
            "ensure_all",
        ],
    )
    .sec("infill"),
    choice(
        "internal_solid_infill_pattern",
        Strength,
        Advanced,
        &[
            "monotonic",
            "monotonicline",
            "rectilinear",
            "alignedrectilinear",
            "concentric",
        ],
    )
    .sec("solidInfill"),
    num(
        "solid_infill_direction",
        Strength,
        Advanced,
        0.0,
        359.0,
        1.0,
        "°",
    )
    .sec("solidInfill"),
    num("bridge_angle", Strength, Advanced, 0.0, 359.0, 1.0, "°").sec("bridges"),
    num(
        "internal_bridge_angle",
        Strength,
        Advanced,
        0.0,
        359.0,
        1.0,
        "°",
    )
    .sec("bridges"),
    pct("bridge_density", Strength, Advanced, 10.0, 200.0, 1.0).sec("bridges"),
    pct(
        "internal_bridge_density",
        Strength,
        Advanced,
        10.0,
        200.0,
        1.0,
    )
    .sec("bridges"),
    num(
        "initial_layer_speed",
        Speed,
        Advanced,
        10.0,
        200.0,
        5.0,
        "mm/s",
    )
    .sec("firstLayer"),
    num(
        "initial_layer_infill_speed",
        Speed,
        Advanced,
        10.0,
        300.0,
        5.0,
        "mm/s",
    )
    .sec("firstLayer"),
    pct(
        "initial_layer_travel_speed",
        Speed,
        Advanced,
        10.0,
        100.0,
        5.0,
    )
    .sec("firstLayer"),
    num(
        "outer_wall_speed",
        Speed,
        Advanced,
        10.0,
        600.0,
        5.0,
        "mm/s",
    )
    .sec("printSpeed"),
    num(
        "inner_wall_speed",
        Speed,
        Advanced,
        10.0,
        600.0,
        5.0,
        "mm/s",
    )
    .sec("printSpeed"),
    num(
        "sparse_infill_speed",
        Speed,
        Advanced,
        10.0,
        600.0,
        5.0,
        "mm/s",
    )
    .sec("printSpeed"),
    num(
        "internal_solid_infill_speed",
        Speed,
        Advanced,
        10.0,
        600.0,
        5.0,
        "mm/s",
    )
    .sec("printSpeed"),
    num(
        "top_surface_speed",
        Speed,
        Advanced,
        10.0,
        600.0,
        5.0,
        "mm/s",
    )
    .sec("printSpeed"),
    num(
        "gap_infill_speed",
        Speed,
        Advanced,
        10.0,
        600.0,
        5.0,
        "mm/s",
    )
    .sec("printSpeed"),
    num("bridge_speed", Speed, Advanced, 5.0, 300.0, 5.0, "mm/s").sec("printSpeed"),
    pct("internal_bridge_speed", Speed, Advanced, 10.0, 300.0, 5.0).sec("printSpeed"),
    toggle("enable_overhang_speed", Speed, Advanced).sec("overhangSpeed"),
    toggle("slowdown_for_curled_perimeters", Speed, Advanced).sec("overhangSpeed"),
    num(
        "overhang_1_4_speed",
        Speed,
        Advanced,
        0.0,
        300.0,
        5.0,
        "mm/s",
    )
    .sec("overhangSpeed"),
    num(
        "overhang_2_4_speed",
        Speed,
        Advanced,
        0.0,
        300.0,
        5.0,
        "mm/s",
    )
    .sec("overhangSpeed"),
    num(
        "overhang_3_4_speed",
        Speed,
        Advanced,
        0.0,
        300.0,
        5.0,
        "mm/s",
    )
    .sec("overhangSpeed"),
    num(
        "overhang_4_4_speed",
        Speed,
        Advanced,
        0.0,
        300.0,
        5.0,
        "mm/s",
    )
    .sec("overhangSpeed"),
    num(
        "overhang_totally_speed",
        Speed,
        Advanced,
        0.0,
        300.0,
        1.0,
        "mm/s",
    )
    .sec("overhangSpeed"),
    toggle("overhang_speed_classic", Speed, Advanced).sec("overhangSpeed"),
    num("travel_speed", Speed, Advanced, 50.0, 1500.0, 10.0, "mm/s").sec("travel"),
    num("travel_speed_z", Speed, Advanced, 0.0, 100.0, 1.0, "mm/s").sec("travel"),
    num(
        "default_acceleration",
        Speed,
        Advanced,
        0.0,
        30000.0,
        100.0,
        "mm/s²",
    )
    .sec("acceleration"),
    num(
        "outer_wall_acceleration",
        Speed,
        Advanced,
        0.0,
        30000.0,
        100.0,
        "mm/s²",
    )
    .sec("acceleration"),
    num(
        "inner_wall_acceleration",
        Speed,
        Advanced,
        0.0,
        30000.0,
        100.0,
        "mm/s²",
    )
    .sec("acceleration"),
    num(
        "top_surface_acceleration",
        Speed,
        Advanced,
        0.0,
        30000.0,
        100.0,
        "mm/s²",
    )
    .sec("acceleration"),
    num(
        "sparse_infill_acceleration",
        Speed,
        Advanced,
        0.0,
        30000.0,
        100.0,
        "mm/s²",
    )
    .sec("acceleration"),
    num(
        "internal_solid_infill_acceleration",
        Speed,
        Advanced,
        0.0,
        30000.0,
        100.0,
        "mm/s²",
    )
    .sec("acceleration"),
    num(
        "bridge_acceleration",
        Speed,
        Advanced,
        0.0,
        30000.0,
        100.0,
        "mm/s²",
    )
    .sec("acceleration"),
    num(
        "initial_layer_acceleration",
        Speed,
        Advanced,
        0.0,
        30000.0,
        100.0,
        "mm/s²",
    )
    .sec("acceleration"),
    num(
        "travel_acceleration",
        Speed,
        Advanced,
        0.0,
        30000.0,
        100.0,
        "mm/s²",
    )
    .sec("acceleration"),
    toggle("accel_to_decel_enable", Speed, Advanced).sec("acceleration"),
    pct("accel_to_decel_factor", Speed, Advanced, 10.0, 100.0, 1.0).sec("acceleration"),
    num("default_jerk", Speed, Advanced, 0.0, 50.0, 0.5, "mm/s").sec("acceleration"),
    num(
        "max_volumetric_extrusion_rate_slope",
        Speed,
        Advanced,
        0.0,
        1000.0,
        10.0,
        "mm³/s²",
    )
    .sec("acceleration"),
    num(
        "max_volumetric_extrusion_rate_slope_segment_length",
        Speed,
        Advanced,
        0.5,
        20.0,
        0.5,
        "mm",
    )
    .sec("acceleration"),
    int("slow_down_layers", Speed, Advanced, 0, 20).sec("firstLayer"),
    toggle("enable_support", Support, Simple).sec("supportType"),
    toggle("brixell_support_auto", Support, Simple).sec("supportType"),
    toggle("brixell_support_everything", Support, Advanced).sec("supportType"),
    toggle("brixell_supportless", Support, Simple).sec("supportType"),
    toggle("brixell_supportless_pillars", Support, Advanced).sec("supportType"),
    choice(
        "support_type",
        Support,
        Simple,
        &[
            "tree(auto)",
            "normal(auto)",
            "tree(manual)",
            "normal(manual)",
        ],
    )
    .sec("supportType"),
    num(
        "support_threshold_angle",
        Support,
        Advanced,
        0.0,
        90.0,
        1.0,
        "°",
    )
    .sec("supportType"),
    choice(
        "support_style",
        Support,
        Advanced,
        &[
            "default",
            "grid",
            "snug",
            "tree_slim",
            "tree_strong",
            "tree_hybrid",
            "organic",
        ],
    )
    .sec("supportType"),
    pct(
        "support_threshold_overlap",
        Support,
        Advanced,
        0.0,
        100.0,
        5.0,
    )
    .sec("supportType"),
    toggle("support_on_build_plate_only", Support, Advanced).sec("supportType"),
    toggle("support_critical_regions_only", Support, Advanced).sec("supportType"),
    toggle("support_remove_small_overhang", Support, Advanced).sec("supportType"),
    num("support_expansion", Support, Advanced, 0.0, 10.0, 0.1, "mm").sec("supportType"),
    num(
        "support_top_z_distance",
        Support,
        Advanced,
        0.0,
        1.0,
        0.01,
        "mm",
    )
    .sec("supportGaps"),
    num(
        "support_bottom_z_distance",
        Support,
        Advanced,
        0.0,
        1.0,
        0.01,
        "mm",
    )
    .sec("supportGaps"),
    num(
        "support_object_xy_distance",
        Support,
        Advanced,
        0.0,
        5.0,
        0.05,
        "mm",
    )
    .sec("supportGaps"),
    num(
        "support_object_first_layer_gap",
        Support,
        Advanced,
        0.0,
        5.0,
        0.05,
        "mm",
    )
    .sec("supportGaps"),
    toggle("bridge_no_support", Support, Advanced).sec("supportGaps"),
    num(
        "max_bridge_length",
        Support,
        Advanced,
        0.0,
        100.0,
        1.0,
        "mm",
    )
    .sec("supportGaps"),
    int("enforce_support_layers", Support, Advanced, 0, 50).sec("supportType"),
    num(
        "support_base_pattern_spacing",
        Support,
        Advanced,
        0.0,
        10.0,
        0.1,
        "mm",
    )
    .sec("supportBase"),
    choice(
        "support_base_pattern",
        Support,
        Advanced,
        &[
            "default",
            "rectilinear",
            "rectilinear-grid",
            "honeycomb",
            "lightning",
            "hollow",
        ],
    )
    .sec("supportBase"),
    num("support_angle", Support, Advanced, 0.0, 359.0, 1.0, "°").sec("supportBase"),
    num("support_speed", Support, Advanced, 10.0, 600.0, 5.0, "mm/s").sec("supportBase"),
    int("support_interface_top_layers", Support, Advanced, 0, 10).sec("supportInterface"),
    choice(
        "support_interface_pattern",
        Support,
        Advanced,
        &[
            "auto",
            "rectilinear",
            "concentric",
            "rectilinear_interlaced",
            "grid",
        ],
    )
    .sec("supportInterface"),
    toggle("support_interface_loop_pattern", Support, Advanced).sec("supportInterface"),
    num(
        "support_bottom_interface_spacing",
        Support,
        Advanced,
        0.0,
        5.0,
        0.05,
        "mm",
    )
    .sec("supportInterface"),
    int("support_interface_bottom_layers", Support, Advanced, -1, 10).sec("supportInterface"),
    num(
        "support_interface_spacing",
        Support,
        Advanced,
        0.0,
        5.0,
        0.05,
        "mm",
    )
    .sec("supportInterface"),
    num(
        "support_interface_speed",
        Support,
        Advanced,
        10.0,
        600.0,
        5.0,
        "mm/s",
    )
    .sec("supportInterface"),
    num(
        "tree_support_branch_angle",
        Support,
        Advanced,
        0.0,
        75.0,
        1.0,
        "°",
    )
    .sec("tree"),
    num(
        "tree_support_branch_distance",
        Support,
        Advanced,
        1.0,
        20.0,
        0.5,
        "mm",
    )
    .sec("tree"),
    num(
        "tree_support_branch_diameter_angle",
        Support,
        Advanced,
        0.0,
        15.0,
        0.5,
        "°",
    )
    .sec("tree"),
    num(
        "tree_support_tip_diameter",
        Support,
        Advanced,
        0.2,
        5.0,
        0.1,
        "mm",
    )
    .sec("tree"),
    num(
        "tree_support_branch_diameter",
        Support,
        Advanced,
        0.4,
        10.0,
        0.1,
        "mm",
    )
    .sec("tree"),
    num(
        "tree_support_branch_angle_organic",
        Support,
        Advanced,
        0.0,
        75.0,
        1.0,
        "°",
    )
    .sec("tree"),
    num(
        "tree_support_angle_slow",
        Support,
        Advanced,
        0.0,
        75.0,
        1.0,
        "°",
    )
    .sec("tree"),
    num(
        "tree_support_branch_diameter_organic",
        Support,
        Advanced,
        0.4,
        10.0,
        0.1,
        "mm",
    )
    .sec("tree"),
    num(
        "tree_support_branch_distance_organic",
        Support,
        Advanced,
        0.2,
        10.0,
        0.1,
        "mm",
    )
    .sec("tree"),
    pct("tree_support_top_rate", Support, Advanced, 5.0, 100.0, 5.0).sec("tree"),
    int("tree_support_wall_count", Support, Advanced, 0, 5).sec("tree"),
    toggle("tree_support_auto_brim", Support, Advanced).sec("tree"),
    num(
        "tree_support_brim_width",
        Support,
        Advanced,
        0.0,
        20.0,
        0.5,
        "mm",
    )
    .sec("tree"),
    choice(
        "brim_type",
        Adhesion,
        Simple,
        &[
            "auto_brim",
            "no_brim",
            "outer_only",
            "inner_only",
            "outer_and_inner",
            "brim_ears",
        ],
    )
    .sec("brim"),
    num("brim_width", Adhesion, Advanced, 0.0, 20.0, 0.5, "mm").sec("brim"),
    num("brim_object_gap", Adhesion, Advanced, 0.0, 2.0, 0.05, "mm").sec("brim"),
    int("skirt_loops", Adhesion, Advanced, 0, 10).sec("skirt"),
    num("skirt_distance", Adhesion, Advanced, 0.0, 20.0, 0.5, "mm").sec("skirt"),
    int("skirt_height", Adhesion, Advanced, 1, 100).sec("skirt"),
    choice("skirt_type", Adhesion, Advanced, &["combined", "perobject"]).sec("skirt"),
    num(
        "skirt_start_angle",
        Adhesion,
        Advanced,
        -180.0,
        180.0,
        5.0,
        "°",
    )
    .sec("skirt"),
    choice("draft_shield", Adhesion, Advanced, &["disabled", "enabled"]).sec("skirt"),
    toggle("single_loop_draft_shield", Adhesion, Advanced).sec("skirt"),
    num("skirt_speed", Adhesion, Advanced, 0.0, 300.0, 5.0, "mm/s").sec("skirt"),
    num(
        "min_skirt_length",
        Adhesion,
        Advanced,
        0.0,
        1000.0,
        10.0,
        "mm",
    )
    .sec("skirt"),
    int("raft_layers", Adhesion, Advanced, 0, 10).sec("raft"),
    num(
        "raft_contact_distance",
        Adhesion,
        Advanced,
        0.0,
        1.0,
        0.01,
        "mm",
    )
    .sec("raft"),
    num("raft_expansion", Adhesion, Advanced, 0.0, 10.0, 0.1, "mm").sec("raft"),
    pct(
        "raft_first_layer_density",
        Adhesion,
        Advanced,
        10.0,
        100.0,
        1.0,
    )
    .sec("raft"),
    num(
        "raft_first_layer_expansion",
        Adhesion,
        Advanced,
        0.0,
        20.0,
        0.5,
        "mm",
    )
    .sec("raft"),
    toggle("brixell_color_blocks", MultiColor, Advanced).sec("flush"),
    toggle("enable_prime_tower", MultiColor, Advanced).sec("primeTower"),
    choice(
        "brixell_prime_in",
        MultiColor,
        Advanced,
        &["tower", "inside", "brix"],
    )
    .sec("primeTower"),
    num(
        "prime_tower_width",
        MultiColor,
        Advanced,
        10.0,
        100.0,
        1.0,
        "mm",
    )
    .sec("primeTower"),
    num(
        "prime_tower_brim_width",
        MultiColor,
        Advanced,
        0.0,
        20.0,
        0.5,
        "mm",
    )
    .sec("primeTower"),
    num("prime_volume", MultiColor, Advanced, 0.0, 200.0, 1.0, "mm³").sec("primeTower"),
    num(
        "prime_tower_max_speed",
        MultiColor,
        Advanced,
        10.0,
        300.0,
        5.0,
        "mm/s",
    )
    .sec("primeTower"),
    pct(
        "wipe_tower_extra_flow",
        MultiColor,
        Advanced,
        100.0,
        300.0,
        5.0,
    )
    .sec("primeTower"),
    pct(
        "prime_tower_infill_gap",
        MultiColor,
        Advanced,
        100.0,
        300.0,
        10.0,
    )
    .sec("primeTower"),
    toggle("prime_tower_rib_wall", MultiColor, Advanced).sec("primeTower"),
    num(
        "prime_tower_rib_width",
        MultiColor,
        Advanced,
        1.0,
        30.0,
        0.5,
        "mm",
    )
    .sec("primeTower"),
    num(
        "prime_tower_extra_rib_length",
        MultiColor,
        Advanced,
        0.0,
        20.0,
        0.5,
        "mm",
    )
    .sec("primeTower"),
    toggle("prime_tower_fillet_wall", MultiColor, Advanced).sec("primeTower"),
    int("wipe_tower_filament", MultiColor, Advanced, 0, 8).sec("filamentForFeatures"),
    int("wall_filament", MultiColor, Advanced, 1, 8).sec("filamentForFeatures"),
    int("sparse_infill_filament", MultiColor, Advanced, 1, 8).sec("filamentForFeatures"),
    int("solid_infill_filament", MultiColor, Advanced, 1, 8).sec("filamentForFeatures"),
    int("support_filament", MultiColor, Advanced, 0, 8).sec("filamentForFeatures"),
    int("support_interface_filament", MultiColor, Advanced, 0, 8).sec("filamentForFeatures"),
    num(
        "mmu_segmented_region_max_width",
        MultiColor,
        Advanced,
        0.0,
        20.0,
        0.5,
        "mm",
    )
    .sec("painting"),
    num(
        "mmu_segmented_region_interlocking_depth",
        MultiColor,
        Advanced,
        0.0,
        10.0,
        0.5,
        "mm",
    )
    .sec("painting"),
    toggle("interlocking_beam", MultiColor, Advanced).sec("painting"),
    num(
        "interlocking_beam_width",
        MultiColor,
        Advanced,
        0.2,
        5.0,
        0.1,
        "mm",
    )
    .sec("painting"),
    num(
        "interlocking_orientation",
        MultiColor,
        Advanced,
        0.0,
        360.0,
        0.5,
        "°",
    )
    .sec("painting"),
    int("interlocking_beam_layer_count", MultiColor, Advanced, 1, 10).sec("painting"),
    int("interlocking_depth", MultiColor, Advanced, 1, 10).sec("painting"),
    int(
        "interlocking_boundary_avoidance",
        MultiColor,
        Advanced,
        0,
        10,
    )
    .sec("painting"),
    toggle("flush_into_infill", MultiColor, Advanced).sec("flush"),
    toggle("spiral_mode", Special, Advanced).sec("specialModes"),
    toggle("spiral_mode_smooth", Special, Advanced).sec("specialModes"),
    choice("timelapse_type", Special, Advanced, &["0", "1"]).sec("specialModes"),
    pct(
        "spiral_mode_max_xy_smoothing",
        Special,
        Advanced,
        0.0,
        1000.0,
        10.0,
    )
    .sec("specialModes"),
    num(
        "spiral_starting_flow_ratio",
        Special,
        Advanced,
        0.0,
        1.0,
        0.05,
        "",
    )
    .sec("specialModes"),
    num(
        "spiral_finishing_flow_ratio",
        Special,
        Advanced,
        0.0,
        1.0,
        0.05,
        "",
    )
    .sec("specialModes"),
    choice(
        "print_order",
        Special,
        Advanced,
        &["default", "as_obj_list"],
    )
    .sec("specialModes"),
    choice(
        "print_sequence",
        Special,
        Advanced,
        &["by layer", "by object"],
    )
    .sec("specialModes"),
    choice(
        "fuzzy_skin",
        Special,
        Advanced,
        &["none", "external", "all", "allwalls"],
    )
    .sec("fuzzySkin"),
    num(
        "fuzzy_skin_thickness",
        Special,
        Advanced,
        0.0,
        2.0,
        0.05,
        "mm",
    )
    .sec("fuzzySkin"),
    num(
        "fuzzy_skin_point_distance",
        Special,
        Advanced,
        0.1,
        5.0,
        0.05,
        "mm",
    )
    .sec("fuzzySkin"),
    toggle("fuzzy_skin_first_layer", Special, Advanced).sec("fuzzySkin"),
    choice(
        "fuzzy_skin_noise_type",
        Special,
        Advanced,
        &["classic", "perlin", "billow", "ridgedmulti", "voronoi"],
    )
    .sec("fuzzySkin"),
    num("fuzzy_skin_scale", Special, Advanced, 0.1, 50.0, 0.1, "mm").sec("fuzzySkin"),
    int("fuzzy_skin_octaves", Special, Advanced, 1, 10).sec("fuzzySkin"),
    num(
        "fuzzy_skin_persistence",
        Special,
        Advanced,
        0.0,
        1.0,
        0.05,
        "",
    )
    .sec("fuzzySkin"),
    toggle("exclude_object", Special, Advanced).sec("gcodeOutput"),
    // Seam ramp (scarf joint).
    choice(
        "seam_slope_type",
        Quality,
        Advanced,
        &["none", "external", "all"],
    )
    .sec("seam"),
    num(
        "scarf_angle_threshold",
        Quality,
        Advanced,
        0.0,
        180.0,
        1.0,
        "°",
    )
    .sec("seam"),
    pct(
        "scarf_overhang_threshold",
        Quality,
        Advanced,
        0.0,
        100.0,
        5.0,
    )
    .sec("seam"),
    num(
        "scarf_joint_flow_ratio",
        Quality,
        Advanced,
        0.1,
        2.0,
        0.05,
        "",
    )
    .sec("seam"),
    toggle("seam_slope_conditional", Quality, Advanced).sec("seam"),
    toggle("seam_slope_entire_loop", Quality, Advanced).sec("seam"),
    toggle("seam_slope_inner_walls", Quality, Advanced).sec("seam"),
    pct("seam_slope_start_height", Quality, Advanced, 0.0, 50.0, 1.0).sec("seam"),
    num(
        "seam_slope_min_length",
        Quality,
        Advanced,
        1.0,
        100.0,
        1.0,
        "mm",
    )
    .sec("seam"),
    int("seam_slope_steps", Quality, Advanced, 2, 40).sec("seam"),
    num(
        "scarf_joint_speed",
        Speed,
        Advanced,
        0.0,
        500.0,
        1.0,
        "mm/s",
    )
    .sec("seam"),
    toggle("wipe_on_loops", Quality, Advanced).sec("seam"),
    toggle("wipe_before_external_loop", Quality, Advanced).sec("seam"),
    // Variable-width walls.
    pct(
        "wall_transition_length",
        Quality,
        Advanced,
        10.0,
        200.0,
        1.0,
    )
    .sec("wallGenerator"),
    pct(
        "wall_transition_filter_deviation",
        Quality,
        Advanced,
        0.0,
        100.0,
        1.0,
    )
    .sec("wallGenerator"),
    choice(
        "ironing_pattern",
        Quality,
        Advanced,
        &["zig-zag", "concentric"],
    )
    .sec("ironing"),
    // Speeds of small loops.
    pct("small_perimeter_speed", Speed, Advanced, 10.0, 100.0, 1.0).sec("printSpeed"),
    num(
        "small_perimeter_threshold",
        Speed,
        Advanced,
        0.0,
        10.0,
        0.5,
        "mm",
    )
    .sec("printSpeed"),
    // Cornering speed by kind of line.
    num("outer_wall_jerk", Speed, Advanced, 0.0, 50.0, 0.5, "mm/s").sec("acceleration"),
    num("inner_wall_jerk", Speed, Advanced, 0.0, 50.0, 0.5, "mm/s").sec("acceleration"),
    num("infill_jerk", Speed, Advanced, 0.0, 50.0, 0.5, "mm/s").sec("acceleration"),
    num("top_surface_jerk", Speed, Advanced, 0.0, 50.0, 0.5, "mm/s").sec("acceleration"),
    num(
        "initial_layer_jerk",
        Speed,
        Advanced,
        0.0,
        50.0,
        0.5,
        "mm/s",
    )
    .sec("acceleration"),
    num("travel_jerk", Speed, Advanced, 0.0, 50.0, 0.5, "mm/s").sec("acceleration"),
    // Travel and wipe.
    toggle("reduce_infill_retraction", Speed, Advanced).sec("travel"),
    pct("wipe_speed", Speed, Advanced, 10.0, 100.0, 1.0).sec("travel"),
    toggle("role_based_wipe_speed", Speed, Advanced).sec("travel"),
    // G-code output.
    toggle("gcode_label_objects", Special, Advanced).sec("gcodeOutput"),
    toggle("gcode_comments", Special, Advanced).sec("gcodeOutput"),
    toggle("gcode_add_line_number", Special, Advanced).sec("gcodeOutput"),
    // Walls, holes and overhangs.
    toggle("alternate_extra_wall", Strength, Advanced).sec("walls"),
    toggle("detect_thin_wall", Strength, Advanced).sec("walls"),
    toggle("only_one_wall_top", Quality, Advanced).sec("walls"),
    pct(
        "min_width_top_surface",
        Quality,
        Advanced,
        0.0,
        1000.0,
        10.0,
    )
    .sec("walls"),
    toggle("staggered_inner_seams", Quality, Advanced).sec("seam"),
    toggle("extra_perimeters_on_overhangs", Quality, Advanced).sec("overhangs"),
    toggle("overhang_reverse", Quality, Advanced).sec("overhangs"),
    toggle("overhang_reverse_internal_only", Quality, Advanced).sec("overhangs"),
    pct(
        "overhang_reverse_threshold",
        Quality,
        Advanced,
        0.0,
        100.0,
        5.0,
    )
    .sec("overhangs"),
    toggle("make_overhang_printable", Quality, Advanced).sec("overhangs"),
    num(
        "make_overhang_printable_angle",
        Quality,
        Advanced,
        0.0,
        89.0,
        1.0,
        "°",
    )
    .sec("overhangs"),
    num(
        "make_overhang_printable_hole_size",
        Quality,
        Advanced,
        0.0,
        1000.0,
        1.0,
        "mm²",
    )
    .sec("overhangs"),
    toggle("thick_bridges", Quality, Advanced).sec("bridges"),
    toggle("thick_internal_bridges", Quality, Advanced).sec("bridges"),
    choice(
        "enable_extra_bridge_layer",
        Quality,
        Advanced,
        &[
            "disabled",
            "external_bridge_only",
            "internal_bridge_only",
            "apply_to_all",
        ],
    )
    .sec("bridges"),
    toggle("hole_to_polyhole", Quality, Advanced).sec("precision"),
    num(
        "hole_to_polyhole_threshold",
        Quality,
        Advanced,
        0.001,
        1.0,
        0.001,
        "mm",
    )
    .sec("precision"),
    toggle("hole_to_polyhole_twisted", Quality, Advanced).sec("precision"),
    num(
        "slice_closing_radius",
        Quality,
        Advanced,
        0.0,
        2.0,
        0.001,
        "mm",
    )
    .sec("precision"),
    toggle("precise_z_height", Quality, Advanced).sec("precision"),
    num("min_length_factor", Quality, Advanced, 0.0, 10.0, 0.1, "").sec("wallGenerator"),
    num(
        "filter_out_gap_fill",
        Strength,
        Advanced,
        0.0,
        10.0,
        0.1,
        "mm",
    )
    .sec("infill"),
    toggle("detect_narrow_internal_solid_infill", Strength, Advanced).sec("solidInfill"),
    choice(
        "slicing_mode",
        Special,
        Advanced,
        &["regular", "close_holes"],
    )
    .sec("specialModes"),
];

pub fn find(id: &str) -> Option<&'static SettingDef> {
    SETTINGS.iter().find(|d| d.id == id)
}

/// A value chosen by the user. Numbers, on/off and choices.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum SettingValue {
    Bool(bool),
    Number(f64),
    Text(String),
}

#[derive(Debug, Clone, PartialEq, thiserror::Error, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SettingError {
    #[error("unknown setting {id}")]
    Unknown { id: String },
    #[error("{id} expects a different kind of value")]
    WrongType { id: String },
    #[error("{id} must be between {min} and {max}")]
    OutOfRange { id: String, min: f64, max: f64 },
    #[error("{id} does not accept {value}")]
    NotAnOption { id: String, value: String },
}

/// User changes on top of a process profile, by setting id.
pub type Overrides = BTreeMap<String, SettingValue>;

impl SettingDef {
    pub fn validate(&self, value: &SettingValue) -> Result<(), SettingError> {
        let id = self.id.to_owned();
        match (&self.kind, value) {
            (Kind::Number { min, max, .. }, SettingValue::Number(v)) => {
                if v.is_finite() && *v >= *min && *v <= *max {
                    Ok(())
                } else {
                    Err(SettingError::OutOfRange {
                        id,
                        min: *min,
                        max: *max,
                    })
                }
            }
            (Kind::Integer { min, max }, SettingValue::Number(v)) => {
                if v.fract() == 0.0 && *v >= *min as f64 && *v <= *max as f64 {
                    Ok(())
                } else {
                    Err(SettingError::OutOfRange {
                        id,
                        min: *min as f64,
                        max: *max as f64,
                    })
                }
            }
            (Kind::Toggle, SettingValue::Bool(_)) => Ok(()),
            (Kind::Choice { options }, SettingValue::Text(v)) => {
                if options.contains(&v.as_str()) {
                    Ok(())
                } else {
                    Err(SettingError::NotAnOption {
                        id,
                        value: v.clone(),
                    })
                }
            }
            _ => Err(SettingError::WrongType { id }),
        }
    }

    /// The value as Orca stores it in a profile.
    fn orca_value(&self, value: &SettingValue) -> Value {
        Value::String(match (&self.kind, value) {
            (Kind::Number { percent: true, .. }, SettingValue::Number(v)) => {
                format!("{}%", trim(*v))
            }
            (_, SettingValue::Number(v)) => trim(*v),
            (_, SettingValue::Bool(b)) => if *b { "1" } else { "0" }.to_owned(),
            (_, SettingValue::Text(s)) => s.clone(),
        })
    }

    /// Reads this setting from a profile.
    pub fn read(&self, profile: &Profile) -> Option<SettingValue> {
        self.read_own(profile).or_else(|| {
            // Keys newer than some vendors' profiles: Orca's own default.
            let (_, value) = MISSING_DEFAULTS.iter().find(|(id, _)| *id == self.id)?;
            Some(match self.kind {
                Kind::Number { .. } | Kind::Integer { .. } => {
                    SettingValue::Number(value.trim_end_matches('%').parse().ok()?)
                }
                Kind::Toggle => SettingValue::Bool(*value == "1"),
                Kind::Choice { .. } => SettingValue::Text((*value).to_owned()),
            })
        })
    }

    fn read_own(&self, profile: &Profile) -> Option<SettingValue> {
        match self.kind {
            Kind::Number { .. } | Kind::Integer { .. } => {
                profile.get_f64(self.id).map(SettingValue::Number)
            }
            Kind::Toggle => profile
                .get_str(self.id)
                .map(|s| SettingValue::Bool(s == "1" || s == "true"))
                // Brixell's own switches are not in Orca's profiles: off.
                .or_else(|| {
                    self.id
                        .starts_with("brixell_")
                        .then_some(SettingValue::Bool(false))
                }),
            Kind::Choice { .. } => profile
                .get_str(self.id)
                .map(|s| SettingValue::Text(s.to_owned())),
        }
    }
}

/// Values Orca uses when a profile predates the key.
const MISSING_DEFAULTS: &[(&str, &str)] = &[
    ("brixell_prime_in", "tower"),
    ("brixell_supportless_pillars", "1"),
    ("infill_combination_max_layer_height", "100%"),
    ("spiral_mode_smooth", "0"),
    ("spiral_mode_max_xy_smoothing", "200%"),
    ("timelapse_type", "0"),
    ("slowdown_for_curled_perimeters", "0"),
    ("interlocking_beam", "0"),
    ("interlocking_beam_width", "0.8"),
    ("interlocking_orientation", "22.5"),
    ("interlocking_beam_layer_count", "2"),
    ("interlocking_depth", "2"),
    ("interlocking_boundary_avoidance", "2"),
    ("max_volumetric_extrusion_rate_slope", "0"),
    ("max_volumetric_extrusion_rate_slope_segment_length", "5"),
];

fn trim(v: f64) -> String {
    let s = format!("{v:.4}");
    s.trim_end_matches('0').trim_end_matches('.').to_owned()
}

/// Supports asked for or turned away by settings from before there was
/// "automatic", or from another slicer: they stay as they were chosen there.
/// `says` tells which settings those bring.
pub fn keep_support_choice(values: &mut Map<String, Value>, says: impl Fn(&str) -> bool) {
    if says("enable_support") && !says("brixell_support_auto") {
        values.insert("brixell_support_auto".to_owned(), "0".into());
    }
}

/// Checks every override and writes them over the process profile's values.
pub fn apply(process: &Profile, overrides: &Overrides) -> Result<Map<String, Value>, SettingError> {
    let mut values = process.values.clone();
    for (id, value) in overrides {
        let def = find(id).ok_or_else(|| SettingError::Unknown { id: id.clone() })?;
        def.validate(value)?;
        values.insert(id.clone(), def.orca_value(value));
    }
    Ok(values)
}

/// Overrides in the process profile's own format (per-object settings).
pub fn to_orca(overrides: &Overrides) -> Result<Map<String, Value>, SettingError> {
    let mut values = Map::new();
    for (id, value) in overrides {
        let def = find(id).ok_or_else(|| SettingError::Unknown { id: id.clone() })?;
        def.validate(value)?;
        values.insert(id.clone(), def.orca_value(value));
    }
    Ok(values)
}

/// The simple-mode "strength" slider, from light decoration to functional parts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Strength {
    Light,
    Standard,
    Strong,
    Maximum,
}

impl Strength {
    pub const ALL: [Self; 4] = [Self::Light, Self::Standard, Self::Strong, Self::Maximum];

    /// Walls, infill and top/bottom layers for this level.
    pub fn overrides(self) -> Overrides {
        let (walls, infill, pattern, shells) = match self {
            Self::Light => (2.0, 10.0, "lightning", 4.0),
            Self::Standard => (2.0, 15.0, "cubic", 5.0),
            Self::Strong => (4.0, 30.0, "cubic", 6.0),
            Self::Maximum => (6.0, 60.0, "cubic", 8.0),
        };
        BTreeMap::from([
            ("wall_loops".into(), SettingValue::Number(walls)),
            ("sparse_infill_density".into(), SettingValue::Number(infill)),
            (
                "sparse_infill_pattern".into(),
                SettingValue::Text(pattern.into()),
            ),
            ("top_shell_layers".into(), SettingValue::Number(shells)),
            (
                "bottom_shell_layers".into(),
                SettingValue::Number(shells - 1.0),
            ),
        ])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profiles::ProfileKind;
    use crate::profiles::tests::bundled;

    fn process() -> Profile {
        bundled()
            .get(
                ProfileKind::Process,
                "0.20mm Standard @Anycubic Kobra 4 0.4 nozzle",
            )
            .unwrap()
            .clone()
    }

    #[test]
    fn ids_are_unique() {
        let mut ids: Vec<_> = SETTINGS.iter().map(|d| d.id).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), SETTINGS.len());
    }

    #[test]
    fn every_setting_exists_in_the_kobra_profile_and_is_valid() {
        let p = process();
        for def in SETTINGS {
            let value = def
                .read(&p)
                .unwrap_or_else(|| panic!("{} missing from profile", def.id));
            def.validate(&value)
                .unwrap_or_else(|e| panic!("profile value of {}: {e}", def.id));
        }
    }

    #[test]
    fn every_bundled_process_has_valid_values() {
        let profiles = bundled();
        let mut bad = std::collections::BTreeMap::new();
        for p in profiles.of_kind(ProfileKind::Process) {
            for def in SETTINGS {
                if let Some(value) = def.read(p)
                    && let Err(e) = def.validate(&value)
                {
                    bad.insert(e.to_string(), p.name.clone());
                }
            }
        }
        assert!(bad.is_empty(), "{bad:#?}");
    }

    #[test]
    fn applies_overrides_in_orca_format() {
        let overrides = Overrides::from([
            ("sparse_infill_density".into(), SettingValue::Number(25.0)),
            ("enable_support".into(), SettingValue::Bool(true)),
            ("layer_height".into(), SettingValue::Number(0.12)),
            (
                "support_type".into(),
                SettingValue::Text("normal(auto)".into()),
            ),
        ]);
        let v = apply(&process(), &overrides).unwrap();
        assert_eq!(v["sparse_infill_density"], "25%");
        assert_eq!(v["enable_support"], "1");
        assert_eq!(v["layer_height"], "0.12");
        assert_eq!(v["support_type"], "normal(auto)");
    }

    #[test]
    fn rejects_bad_overrides() {
        let p = process();
        let bad = |id: &str, v: SettingValue| {
            apply(&p, &Overrides::from([(id.to_owned(), v)])).unwrap_err()
        };
        assert!(matches!(
            bad("nope", SettingValue::Bool(true)),
            SettingError::Unknown { .. }
        ));
        assert!(matches!(
            bad("wall_loops", SettingValue::Number(2.5)),
            SettingError::OutOfRange { .. }
        ));
        assert!(matches!(
            bad("layer_height", SettingValue::Number(1.0)),
            SettingError::OutOfRange { .. }
        ));
        assert!(matches!(
            bad("brim_type", SettingValue::Text("x".into())),
            SettingError::NotAnOption { .. }
        ));
        assert!(matches!(
            bad("enable_support", SettingValue::Number(1.0)),
            SettingError::WrongType { .. }
        ));
    }

    #[test]
    fn strength_levels_are_valid_and_increase() {
        let mut last = 0.0;
        for s in [
            Strength::Light,
            Strength::Standard,
            Strength::Strong,
            Strength::Maximum,
        ] {
            let o = s.overrides();
            apply(&process(), &o).unwrap();
            let SettingValue::Number(infill) = o["sparse_infill_density"] else {
                panic!()
            };
            assert!(infill > last);
            last = infill;
        }
    }

    #[test]
    fn every_setting_has_interface_text() {
        let text = include_str!("../../../apps/desktop/src/i18n/settings.pt-BR.ts");
        for def in SETTINGS {
            assert!(
                text.contains(&format!("{}: {{", quote_if_needed(def.id))),
                "no text for {}",
                def.id
            );
        }
    }

    fn quote_if_needed(id: &str) -> String {
        if id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            id.to_owned()
        } else {
            format!("\"{id}\"")
        }
    }
}
