import { beforeEach, expect, it } from "vitest";
import { shippedPrinters } from "../slicer/guide/shippedFixtures";
import { initialState, reducer, type SlicerState } from "../slicer/state";
import { testSetup } from "../slicer/ui/fixtures";
import { PROBLEMS } from "../learn/prints";
import { DEFECTS, defectOf, nextStep, noteTried, startOver, STEPS, stepsFor, treatment, triedFor, type Patient, type Step } from "./doctorModel";

const KNOWN = ["brim_type", "brim_width", "initial_layer_speed", "top_shell_layers", "sparse_infill_density", "outer_wall_speed", "outer_wall_acceleration", "enable_support", "brixell_support_auto", "support_top_z_distance", "support_threshold_angle", "wall_loops"];
const pla = {
  ...testSetup.filaments[0]!,
  tunables: {
    hot_plate_temp_initial_layer: { value: 60, min: 60, max: 65 },
    hot_plate_temp: { value: 60, min: 60, max: 65 },
    nozzle_temperature: { value: 210, min: 200, max: 220 },
    overhang_fan_speed: { value: 100, min: 0, max: 100 },
    filament_z_hop: { value: 0.2, min: 0, max: 0.6 },
  },
};
const patient = (values: Patient["values"], more: Partial<Patient> = {}): Patient => ({ values, known: new Set(KNOWN), filaments: [pla], tuning: {}, supportless: false, ...more });
const changes = (steps: Step[], id: string) => {
  const step = steps.find((s) => s.id === id);
  return step?.kind === "setting" ? step.changes : null;
};

beforeEach(() => localStorage.clear());

it("widens the brim a step at a time and stops at the limit", () => {
  expect(changes(stepsFor("loose", patient({ brim_type: "auto_brim", brim_width: 0 })), "brim")).toEqual([
    { id: "brim_type", from: "auto_brim", to: "outer_only" },
    { id: "brim_width", from: 0, to: 5 },
  ]);
  expect(changes(stepsFor("loose", patient({ brim_type: "outer_only", brim_width: 14 })), "brim")).toEqual([{ id: "brim_width", from: 14, to: 16 }]);
  expect(changes(stepsFor("loose", patient({ brim_type: "outer_only", brim_width: 16 })), "brim")).toBeNull();
});

it("warms the plate only as far as the filament takes", () => {
  const at = (tuning: Patient["tuning"]) => changes(stepsFor("loose", patient({}, { tuning })), "warmBed");
  expect(at({})).toEqual([
    { id: "hot_plate_temp_initial_layer", from: 60, to: 65, filament: "PLA Basic" },
    { id: "hot_plate_temp", from: 60, to: 65, filament: "PLA Basic" },
  ]);
  expect(at({ "PLA Basic": { hot_plate_temp_initial_layer: 65, hot_plate_temp: 65 } })).toBeNull();
});

it("turns supports on first, and only then brings them closer", () => {
  const off = stepsFor("droop", patient({ enable_support: false, support_top_z_distance: 0.2 }));
  expect(off.map((s) => s.id)).toEqual(["addSupport", "turnPart"]);
  const on = stepsFor("droop", patient({ enable_support: true, support_top_z_distance: 0.2, support_threshold_angle: 30 }));
  expect(changes(on, "closerSupport")).toEqual([
    { id: "support_top_z_distance", from: 0.2, to: 0.15 },
    { id: "support_threshold_angle", from: 30, to: 40 },
  ]);
  // The plugin that prints without supports would take them away again.
  expect(stepsFor("droop", patient({ enable_support: false }, { supportless: true })).map((s) => s.id)).toEqual(["turnPart"]);
});

it("says what is the printer's fault before touching any setting", () => {
  for (const defect of ["shifted", "missing"] as const) expect(stepsFor(defect, patient({}))[0]!.kind).toBe("machine");
});

it("has something real to offer for every defect on every printer, and ends", () => {
  for (const setup of shippedPrinters()) {
    const process = setup.processes.find((p) => p.name === setup.defaultProcess)!;
    for (const defect of DEFECTS) {
      let p: Patient = { values: process.values, known: new Set(setup.settings.map((s) => s.id)), filaments: setup.filaments.slice(0, 1), tuning: {}, supportless: false };
      for (let n = 0; ; n++) {
        expect(n, `${setup.machine.name} ${defect}`).toBeLessThan(40);
        const steps = stepsFor(defect, p);
        expect(steps.length, `${setup.machine.name} ${defect}`).toBeGreaterThan(0);
        const step = steps.find((s) => s.kind === "setting");
        if (step?.kind !== "setting") break;
        for (const c of step.changes) {
          expect(c.to, c.id).not.toBe(c.from);
          if (typeof c.to === "number") expect(Number.isFinite(c.to) && c.to > 0, c.id).toBe(true);
        }
        const { values, tuning } = treatment(step.changes);
        p = { ...p, values: { ...p.values, ...values }, tuning: Object.fromEntries(p.filaments.map((f) => [f.name, { ...p.tuning[f.name], ...tuning[f.name] }])) };
      }
    }
  }
});

it("goes to the next fix after one was tried, for a month", () => {
  const steps = stepsFor("strings", patient({}));
  expect(nextStep(steps, {})!.id).toBe("dry");
  noteTried("Kobra", "strings", "dry", Date.now());
  expect(nextStep(steps, triedFor("Kobra", "strings"))!.id).toBe("temperatureTest");
  expect(triedFor("Another", "strings")).toEqual({});
  expect(triedFor("Kobra", "strings", Date.now() + 31 * 86_400_000)).toEqual({});
  noteTried("Kobra", "strings", "dry", null);
  expect(triedFor("Kobra", "strings")).toEqual({});
  noteTried("Kobra", "strings", "dry", Date.now());
  startOver("Kobra", "strings");
  expect(triedFor("Kobra", "strings")).toEqual({});
  localStorage.setItem("brixell.doctor.tried", '{"Kobra|strings":{"dry":"x","gone":1}}');
  expect(triedFor("Kobra", "strings")).toEqual({});
});

it("is one undo step, and keeps what the person had changed", () => {
  const start: SlicerState = { ...initialState(), setup: testSetup, process: testSetup.defaultProcess, overrides: { wall_loops: 4 }, tuning: { "PLA Basic": { nozzle_temperature: 215 } } };
  const { values, tuning } = treatment([
    { id: "brim_width", from: 0, to: 5 },
    { id: "hot_plate_temp", from: 60, to: 65, filament: "PLA Basic" },
  ]);
  const after = reducer(start, { type: "treat", values, tuning });
  expect(after.overrides).toEqual({ wall_loops: 4, brim_width: 5 });
  expect(after.tuning).toEqual({ "PLA Basic": { nozzle_temperature: 215, hot_plate_temp: 65 } });
  const back = reducer(after, { type: "undo" });
  expect(back.overrides).toEqual(start.overrides);
  expect(back.tuning).toEqual(start.tuning);
});

it("knows a picture for every complaint that has a fix, and uses every fix", () => {
  expect(PROBLEMS.filter((p) => !defectOf(p))).toEqual(["layers", "other"]);
  const open = patient({ initial_layer_speed: 50, top_shell_layers: 5, sparse_infill_density: 15, outer_wall_speed: 200, outer_wall_acceleration: 5000, enable_support: true, support_top_z_distance: 0.2, wall_loops: 2 }, { filaments: [{ ...pla, tunables: { ...pla.tunables, overhang_fan_speed: { value: 50, min: 0, max: 100 } } }] });
  const used = new Set(DEFECTS.flatMap((d) => stepsFor(d, open).map((s) => s.id)));
  expect(STEPS.filter((s) => !used.has(s))).toEqual(["addSupport"]);
});

it("knows the same defects as the program that reads the photo", async () => {
  const rust = (await import("../../../src-tauri/src/photo_reader.rs?raw")).default;
  const list = rust.slice(rust.indexOf("const FLAWS"), rust.indexOf("];", rust.indexOf("const FLAWS")));
  expect([...list.matchAll(/\(\s*"(\w+)",/g)].map((m) => m[1]).sort()).toEqual([...DEFECTS].sort());
});
