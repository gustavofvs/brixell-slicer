import type { Why } from "@/i18n";
import type { SettingValue } from "../types";
import { isFilled } from "./materials";
import { fuzzy, shrinks, soft, vase, type Case } from "./rules";
import { wants } from "./wishes";

/**
 * What cannot go together. The rules look at one setting at a time; these look
 * at the finished recipe and put right what would fight, whoever asked for it.
 * Each gives the value that has to be there, or undefined when all is well, so
 * going through them again changes nothing (a test holds them to it).
 */
export interface Limit {
  id: string;
  why: Why;
  fix: (c: Case) => SettingValue | undefined;
}

const num = (c: Case, id: string) => {
  const v = c.now(id);
  return typeof v === "number" ? v : undefined;
};
const most = (id: string, limit: (c: Case) => number | undefined, why: Why): Limit => ({
  id,
  why,
  fix: (c) => {
    const [v, max] = [num(c, id), limit(c)];
    return v !== undefined && max !== undefined && v > max + 1e-9 ? max : undefined;
  },
});
const least = (id: string, limit: (c: Case) => number | undefined, why: Why): Limit => ({
  id,
  why,
  fix: (c) => {
    const [v, min] = [num(c, id), limit(c)];
    return v !== undefined && min !== undefined && v < min - 1e-9 ? min : undefined;
  },
});
const must = (id: string, test: (c: Case) => boolean, value: SettingValue, why: Why): Limit => ({
  id,
  why,
  fix: (c) => (c.now(id) !== undefined && c.now(id) !== value && test(c) ? value : undefined),
});

const filled = (c: Case) => c.filaments.some(isFilled);
const scarf = (c: Case) => c.now("seam_slope_type") !== undefined && c.now("seam_slope_type") !== "none";
const ironed = (c: Case) => c.now("ironing_type") !== undefined && c.now("ironing_type") !== "no ironing";
/** Speed the printer sounds calm at, as a share of what its profile runs. */
const CALM = 0.6;
const quiet = (id: string, floor: number) =>
  most(id, (c) => (wants(c, "quiet") && Number(c.own(id)) > 0 ? Math.max(Math.min(floor, Number(c.own(id))), Math.round((Number(c.own(id)) * CALM) / 5) * 5) : undefined), "quiet");

/** Share of what the filament can melt that the visible wall may ask for: at the limit its thickness starts to wander. */
const VISIBLE_FLOW = 0.8;
/** Fastest the outer wall goes before the filament of this print cannot follow evenly. */
function meltLimit(c: Case): number | undefined {
  const melts = c.filaments.flatMap((f) => (f.tunables?.filament_max_volumetric_speed?.value ? [f.tunables.filament_max_volumetric_speed.value] : []));
  if (melts.length === 0) return undefined;
  const width = num(c, "outer_wall_line_width");
  const w = width && width < c.nozzle * 3 ? width : c.nozzle * 1.05;
  // Under 10 the settings take no value; the engine holds the flow back by itself there.
  return Math.max(10, Math.floor((Math.min(...melts) * VISIBLE_FLOW) / (w * c.h)));
}
/** A layer of this area, shrinking, pulls hard enough to lift the corners. */
const BULK_MM2 = 2500;
const SCARF_SPEED = 100;
const FILLED_SPEED = 100;

export const LIMITS: readonly Limit[] = [
  // Vase mode is one wall climbing without end: nothing inside, on top or underneath.
  must("wall_loops", vase, 1, "vase"),
  must("top_shell_layers", vase, 0, "vase"),
  must("sparse_infill_density", vase, 0, "vase"),
  must("enable_support", vase, false, "vase"),
  must("seam_slope_type", (c) => vase(c) || fuzzy(c), "none", "noSeam"),
  must("ironing_type", vase, "no ironing", "vase"),
  must("wall_generator", vase, "classic", "vase"),
  must("infill_combination", vase, false, "vase"),
  must("staggered_inner_seams", vase, false, "vase"),
  must("extra_perimeters_on_overhangs", vase, false, "vase"),
  // A rough wall has no exact place, and nothing to hide.
  must("precise_outer_wall", fuzzy, false, "rough"),
  // The seam in a ramp breaks open when the nozzle runs over it, and needs a wall behind.
  most("outer_wall_speed", (c) => (scarf(c) ? SCARF_SPEED : undefined), "rampSlow"),
  least("wall_loops", (c) => (scarf(c) && !vase(c) ? 2 : undefined), "rampSlow"),
  // Ironing drags soft plastic and scratches with the grains of a filled one.
  must("ironing_type", (c) => soft(c) || filled(c), "no ironing", "noIroning"),
  most("ironing_spacing", (c) => (ironed(c) ? c.nozzle : undefined), "ironing"),
  // Arcs are lost when the flow is changed along the line.
  must("enable_arc_fitting", (c) => (num(c, "max_volumetric_extrusion_rate_slope") ?? 0) > 0, false, "noArcs"),
  // One wall on top needs a top to go over it.
  must("only_one_wall_top", (c) => c.now("top_shell_layers") === 0, false, "closedShell"),
  // Lines that carry fibres pull off the corner when rushed.
  most("outer_wall_speed", (c) => (filled(c) ? FILLED_SPEED : undefined), "filledSlow"),
  most("inner_wall_speed", (c) => (filled(c) ? FILLED_SPEED : undefined), "filledSlow"),
  most("outer_wall_speed", meltLimit, "meltLimit"),
  most(
    "sparse_infill_density",
    (c) => (shrinks(c) && c.facts.bulkMm2 > BULK_MM2 && !c.learned("sparse_infill_density") ? 25 : undefined),
    "warpInfill",
  ),
  // Touching supports only let go when they are of another material.
  least(
    "support_top_z_distance",
    (c) => {
      const other = Number(c.now("support_interface_filament") ?? 0) > 0 || Number(c.now("support_filament") ?? 0) > 0;
      return c.now("enable_support") === true && !other && !c.filaments.some((f) => f.forSupports) ? 0.1 : undefined;
    },
    "letsGo",
  ),
  must("enable_support", (c) => c.now("brixell_supportless") === true, false, "supportless"),
  must("infill_combination", (c) => c.now("sparse_infill_pattern") === "lightning", false, "offCombine"),
  quiet("outer_wall_speed", 60),
  quiet("inner_wall_speed", 80),
  quiet("sparse_infill_speed", 80),
  quiet("internal_solid_infill_speed", 80),
  quiet("top_surface_speed", 60),
  quiet("gap_infill_speed", 60),
  quiet("travel_speed", 120),
  quiet("default_acceleration", 2000),
  quiet("outer_wall_acceleration", 1000),
  quiet("inner_wall_acceleration", 1500),
  quiet("sparse_infill_acceleration", 2000),
  quiet("internal_solid_infill_acceleration", 2000),
  quiet("travel_acceleration", 2500),
];
