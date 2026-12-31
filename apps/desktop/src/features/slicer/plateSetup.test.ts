import { describe, expect, it } from "vitest";
import { blankProjectState } from "./projectTabs";
import { allSetups, allSlices, initialState, plateMarks, reducer, setupOf, sharedSetup, withSetupOf, type Action, type PlateObject, type SlicerState } from "./state";
import type { PrinterSetup } from "./types";
import { testSetup } from "./ui/fixtures";
import { hasUnsavedChanges, projectSnapshot } from "./unsaved";

const FINE = "0.12mm High Quality";
const NORMAL = "0.20mm Standard";

const part = (id: number): PlateObject =>
  ({
    id,
    name: `o${id}`,
    filament: 1,
    placement: { x: 50, y: 50, rotation: [0, 0, 0], scale: 1 },
    footprint: { minX: -5, maxX: 5, minY: -5, maxY: 5, lift: 0, height: 5 },
  }) as unknown as PlateObject;

const run = (state: SlicerState, ...actions: Action[]) => actions.reduce(reducer, state);

/** Two plates with a part each, both sliced, plate 2 open. */
function twoPlates(): SlicerState {
  const result = { gcodePath: "a.gcode" } as never;
  return run(
    initialState(),
    { type: "setupLoaded", setup: testSetup },
    { type: "objectsAdded", objects: [part(1)] },
    { type: "sliceDone", result },
    { type: "addPlate" },
    { type: "objectsAdded", objects: [part(2)] },
    { type: "sliceDone", result },
  );
}

const upToDate = (s: SlicerState) => allSlices(s).map((sl) => sl.status === "done" && !sl.stale);
const loops = (s: SlicerState) => s.plates.map((_, i) => setupOf(s, i).overrides.wall_loops);

describe("print settings of one plate", () => {
  it("stay on it, and only its slice goes out of date", () => {
    let s = run(twoPlates(), { type: "ownSetup" });
    expect(upToDate(s)).toEqual([true, true]);
    s = run(s, { type: "setOverride", id: "wall_loops", value: 5 }, { type: "setProcess", process: FINE });
    expect(upToDate(s)).toEqual([true, false]);
    s = run(s, { type: "selectPlate", index: 0 });
    expect([s.process, s.overrides]).toEqual([NORMAL, {}]);
    // What slices a plate that is not open.
    expect(withSetupOf(s, 1)).toMatchObject({ process: FINE, overrides: { wall_loops: 5 } });
    s = run(s, { type: "selectPlate", index: 1 });
    expect([s.process, s.overrides]).toEqual([FINE, { wall_loops: 5 }]);
  });

  it("are left alone when the project's change", () => {
    let s = run(twoPlates(), { type: "ownSetup" }, { type: "addPlate" }, { type: "setOverride", id: "wall_loops", value: 4 });
    expect(loops(s)).toEqual([4, undefined, 4]);
    expect(upToDate(s).slice(0, 2)).toEqual([false, true]);
    s = run(s, { type: "removePlate", index: 0 });
    expect(loops(s)).toEqual([undefined, 4]);
  });

  it("copy another plate's, and changing the copy leaves the first alone", () => {
    const s = run(
      twoPlates(),
      { type: "ownSetup" },
      { type: "setOverride", id: "wall_loops", value: 5 },
      { type: "selectPlate", index: 0 },
      { type: "ownSetup", from: 1 },
    );
    expect(loops(s)).toEqual([5, 5]);
    expect(upToDate(s)).toEqual([false, false]);
    expect(loops(run(s, { type: "setOverride", id: "wall_loops", value: 6 }))).toEqual([6, 5]);
    expect(sharedSetup(s).overrides).toEqual({});
  });

  it("go away when the plate follows the project again, and undo brings them back", () => {
    const own = run(twoPlates(), { type: "ownSetup" }, { type: "setOverride", id: "wall_loops", value: 5 });
    const back = run(own, { type: "shareSetup" });
    expect(allSetups(back)).toEqual([null, null]);
    expect(back.overrides).toEqual({});
    expect(loops(run(back, { type: "undo" }))).toEqual([undefined, 5]);
    // Undone from the other plate too.
    const away = run(own, { type: "selectPlate", index: 0 }, { type: "undo" });
    expect(loops(away)).toEqual([undefined, undefined]);
    expect(sharedSetup(away).overrides).toEqual({});
  });

  it("are saved with the project and open with it", () => {
    let s = run(twoPlates(), { type: "ownSetup" });
    const before = projectSnapshot(s);
    s = run(s, { type: "setOverride", id: "wall_loops", value: 5 });
    expect(hasUnsavedChanges(s, before)).toBe(true);
    const saved = projectSnapshot(s);
    expect(hasUnsavedChanges(run(s, { type: "selectPlate", index: 0 }), saved)).toBe(false);
    const { process, overrides } = sharedSetup(s);
    const file = JSON.parse(JSON.stringify({ marks: plateMarks(s), process, overrides })) as Pick<Extract<Action, { type: "projectLoaded" }>, "marks" | "process" | "overrides">;
    const opened = run(initialState(), { type: "setupLoaded", setup: testSetup }, { type: "projectLoaded", plates: [[part(1)], [part(2)]], slots: [], ...file });
    expect(loops(opened)).toEqual([undefined, 5]);
    expect(allSetups(opened)[0]).toBeNull();
  });

  it("go along with parts moved to a new plate", () => {
    const s = run(twoPlates(), { type: "ownSetup" }, { type: "setOverride", id: "wall_loops", value: 5 }, { type: "moveToPlate", ids: [2], plate: 2 });
    expect(loops(s)).toEqual([undefined, 5, 5]);
  });

  it("follow a change of printer and of filament slots", () => {
    const s = run(
      twoPlates(),
      { type: "ownSetup" },
      { type: "setProcess", process: FINE },
      { type: "setOverrides", values: { support_filament: 3, layer_height: 0.1 } },
      { type: "selectPlate", index: 0 },
      { type: "removeSlot", slot: 1 },
    );
    expect(setupOf(s, 1).overrides.support_filament).toBe(2);
    const other: PrinterSetup = { ...testSetup, machine: { ...testSetup.machine, name: "Other", nozzleDiameter: 0.6 }, processes: [testSetup.processes[0]!] };
    const moved = run(s, { type: "setupLoaded", setup: other });
    expect(setupOf(moved, 1)).toEqual({ process: NORMAL, overrides: { support_filament: 2 }, tuning: {} });
  });

  it("do not reach a new project", () => {
    const s = run(twoPlates(), { type: "ownSetup" }, { type: "setProcess", process: FINE });
    const fresh = blankProjectState(s);
    expect(fresh.process).toBe(NORMAL);
    expect(allSetups(fresh)).toEqual([null]);
  });
});
