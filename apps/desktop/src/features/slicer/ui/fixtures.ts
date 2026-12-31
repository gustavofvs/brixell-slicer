import type { PrinterSetup } from "../types";

/** A small printer setup for component tests. */
export const testSetup: PrinterSetup = {
  machine: {
    name: "Test printer",
    model: "Test",
    bedPolygon: [
      [0, 0],
      [200, 0],
      [200, 200],
      [0, 200],
    ],
    bedSize: [200, 200],
    maxHeight: 200,
    nozzleDiameter: 0.4,
    multiMaterial: true,
    user: false,
  },
  processes: [
    {
      name: "0.20mm Standard",
      layerHeight: 0.2,
      user: false,
      values: { wall_loops: 2, sparse_infill_density: 15, ironing_type: "no ironing", enable_support: true, brixell_support_auto: true, brim_type: "auto_brim" },
    },
    { name: "0.12mm High Quality", layerHeight: 0.12, user: false, values: { wall_loops: 3, sparse_infill_density: 15, ironing_type: "no ironing" } },
  ],
  defaultProcess: "0.20mm Standard",
  filaments: [
    { name: "PLA Basic", material: "PLA", vendor: "Test", density: 1.24, diameterMm: 1.75, costPerKg: 100, nozzleTemp: 210, bedTemp: 60, user: false },
    { name: "PETG", material: "PETG", vendor: "Test", density: 1.27, diameterMm: 1.75, costPerKg: 110, nozzleTemp: 240, bedTemp: 80, user: false },
  ],
  defaultFilament: "PLA Basic",
  settings: [
    { id: "wall_loops", group: "strength", level: "simple", section: "walls", kind: { type: "integer", min: 1, max: 10 } },
    {
      id: "sparse_infill_density",
      group: "strength",
      level: "simple",
      section: "infill",
      kind: { type: "number", min: 0, max: 100, step: 5, unit: "%", percent: true },
    },
    {
      id: "ironing_type",
      group: "quality",
      level: "advanced",
      section: "ironing",
      kind: { type: "choice", options: ["no ironing", "top", "topmost", "solid"] },
    },
    { id: "enable_support", group: "support", level: "simple", section: "supportType", kind: { type: "toggle" } },
    {
      id: "brim_type",
      group: "adhesion",
      level: "advanced",
      section: "brim",
      kind: { type: "choice", options: ["auto_brim", "no_brim", "outer_only", "brim_ears"] },
    },
  ],
  strengths: [
    { id: "light", values: { wall_loops: 2, sparse_infill_density: 10 } },
    { id: "standard", values: { wall_loops: 2, sparse_infill_density: 15 } },
    { id: "strong", values: { wall_loops: 4, sparse_infill_density: 30 } },
    { id: "maximum", values: { wall_loops: 6, sparse_infill_density: 60 } },
  ],
};
