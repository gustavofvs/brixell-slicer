import { beforeEach, describe, expect, it } from "vitest";
import type { CloudJob, PrinterDetail } from "./cloudApi";
import { colorPlanOf, colorProgress, keepColorPlan, type ColorPlan } from "./colorPlan";

const plan: ColorPlan = {
  name: "vaso",
  jobBefore: 7,
  byHand: false,
  layers: 10,
  seconds: 1000,
  changes: [
    { layer: 2, to: 2, seconds: 200 },
    { layer: 2, to: 1, seconds: 200 },
    { layer: 5, to: 2, seconds: 500 },
  ],
  colors: { 1: { color: "white", slot: 0 }, 2: { color: "red", slot: 2 } },
};
const job = (over: Partial<CloudJob> = {}) =>
  ({ projectId: 8, printerId: 42, name: "vaso", state: "printing", progress: 20, currentLayer: 3, totalLayers: 10, ...over }) as CloudJob;
const using = (loadedSlot: number | null) => ({ ace: [{ loadedSlot }] }) as unknown as PrinterDetail;

describe("filament changes of a running print", () => {
  beforeEach(() => localStorage.clear());

  it("belongs to the job sent from here, not to the one before with the same name", () => {
    keepColorPlan(42, plan);
    expect(colorPlanOf(job())?.changes).toHaveLength(3);
    // The cloud keeps the name of the file it was given.
    expect(colorPlanOf(job({ name: "vaso.gcode" }))?.changes).toHaveLength(3);
    expect(colorPlanOf(job({ projectId: 7 }))).toBeNull();
    expect(colorPlanOf(job({ name: "outra" }))).toBeNull();
    keepColorPlan(42, { ...plan, changes: [] });
    expect(colorPlanOf(job())).toBeNull();
  });

  it("goes by the layer, and by the slot in use inside it", () => {
    expect(colorProgress(plan, job({ currentLayer: 2 }), using(0))).toMatchObject({ done: 0, total: 3, now: null, next: { filament: 2, color: "red", layer: 3 } });
    expect(colorProgress(plan, job(), using(2))).toMatchObject({ done: 1, next: { filament: 1 } });
    expect(colorProgress(plan, job(), using(0))).toMatchObject({ done: 2, next: { filament: 2, inSeconds: 300 } });
    expect(colorProgress(plan, job({ currentLayer: 9 }), using(2))).toMatchObject({ done: 3, next: null });
  });

  it("says the ACE is changing only when the cloud had told a slot before", () => {
    expect(colorProgress(plan, job({ projectId: 90 }), using(null)).now).toBeNull();
    colorProgress(plan, job({ projectId: 90 }), using(0));
    expect(colorProgress(plan, job({ projectId: 90 }), using(null)).now).toBe("changing");
  });

  it("says the print waits for a spool swapped by hand", () => {
    const hand = { ...plan, byHand: true, changes: [{ layer: 2, to: 2, seconds: 200 }] };
    expect(colorProgress(hand, job({ state: "paused" }), using(null))).toMatchObject({ done: 0, now: "waiting", next: { filament: 2 } });
    expect(colorProgress(hand, job({ state: "paused", currentLayer: 7 }), using(null)).now).toBeNull();
  });

  it("falls back to the time when the printer counts other layers", () => {
    expect(colorProgress(plan, job({ totalLayers: 5, progress: 30 }), using(null))).toMatchObject({ done: 2, approximate: true });
    expect(colorProgress(plan, job({ state: "preparing", progress: 0, currentLayer: null }), using(null))).toMatchObject({ done: 0, approximate: false });
  });
});
