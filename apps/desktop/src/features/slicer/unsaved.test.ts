import { describe, expect, it } from "vitest";
import { initialState, plateMarks, reducer, type PlateObject } from "./state";
import { hasUnsavedChanges, projectSnapshot } from "./unsaved";

const obj = (id: number): PlateObject =>
  ({
    id,
    name: `o${id}`,
    filament: 1,
    placement: { x: 0, y: 0, rotation: [0, 0, 0], scale: 1 },
    footprint: { minX: 0, maxX: 0, minY: 0, maxY: 0, lift: 0, height: 0 },
  }) as unknown as PlateObject;

describe("unsaved changes", () => {
  it("an empty project has nothing to lose", () => {
    const s = initialState();
    expect(hasUnsavedChanges(s, projectSnapshot(s))).toBe(false);
  });

  it("adding, moving or recoloring a part counts; selecting or switching plates doesn't", () => {
    const empty = initialState();
    const saved = projectSnapshot(empty);
    let s = reducer(empty, { type: "objectsAdded", objects: [obj(1)] });
    expect(hasUnsavedChanges(s, saved)).toBe(true);

    const afterSave = projectSnapshot(s);
    s = reducer(s, { type: "select", id: 1 });
    s = reducer(s, { type: "addPlate" });
    s = reducer(s, { type: "selectPlate", index: 0 });
    // The new empty plate is a change of its own.
    expect(hasUnsavedChanges(s, afterSave)).toBe(true);

    const two = projectSnapshot(s);
    s = reducer(s, { type: "selectPlate", index: 1 });
    s = reducer(s, { type: "selectPlate", index: 0 });
    expect(hasUnsavedChanges(s, two)).toBe(false);

    s = reducer(s, { type: "setObjectFilament", ids: [1], filament: 2 });
    expect(hasUnsavedChanges(s, two)).toBe(true);
  });

  it("undoing back to what was saved leaves nothing to save", () => {
    const setup = { machine: {}, filaments: [{ name: "PLA" }], processes: [{ name: "Normal", values: {} }], defaultFilament: "PLA", defaultProcess: "Normal" };
    let s = { ...initialState(), setup: setup as never, process: "Normal", slots: [{ filament: "PLA", color: "#fff" }] };
    s = reducer(s, { type: "objectsAdded", objects: [obj(1)] }) as typeof s;
    s.history.last = null;
    const saved = projectSnapshot(s);
    let next = reducer(s, { type: "objectsAdded", objects: [obj(2)] });
    expect(hasUnsavedChanges(next, saved)).toBe(true);
    next = reducer(next, { type: "undo" });
    expect(hasUnsavedChanges(next, saved)).toBe(false);
  });

  it("pauses and filament changes by height count, and open with the project", () => {
    let s = reducer(initialState(), { type: "objectsAdded", objects: [obj(1)] });
    s = reducer(s, { type: "sliceDone", result: { gcodePath: "a.gcode" } as never });
    const saved = projectSnapshot(s);
    s = reducer(s, { type: "setPauses", pauses: [4.2] });
    s = reducer(s, { type: "setColorChanges", colors: [{ z: 6, slot: 2 }] });
    expect(hasUnsavedChanges(s, saved)).toBe(true);
    const marks = plateMarks(s);
    const opened = reducer(initialState(), { type: "projectLoaded", plates: [[obj(1)], []], marks, process: "", overrides: {}, slots: [] });
    expect(plateMarks(opened)).toEqual([{ pauses: [4.2], colors: [{ z: 6, slot: 2 }] }, {}]);
    // Taking back a new plate keeps them too.
    const back = reducer(reducer({ ...opened, history: { past: [], future: [], last: null } }, { type: "addPlate" }), { type: "undo" });
    expect(plateMarks(back)).toEqual(marks.concat({}));
  });

  it("changing a print setting counts", () => {
    let s = reducer(initialState(), { type: "objectsAdded", objects: [obj(1)] });
    const saved = projectSnapshot(s);
    s = reducer(s, { type: "setOverride", id: "wall_loops", value: 4 });
    expect(hasUnsavedChanges(s, saved)).toBe(true);
  });
});
