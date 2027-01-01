import { expect, test } from "vitest";

import { t } from "@/i18n";
import { MAX_PLATE_NAME, plateFilePart, plateRef, plateTitle } from "./plateNames";
import { initialState, reducer, plateMarks, type SlicerState } from "./state";
import { hasUnsavedChanges, projectSnapshot } from "./unsaved";

const plates = (n: number, names: string[] = []): SlicerState =>
  names.reduce((s, name, index) => reducer(s, { type: "renamePlate", index, name }), Array.from({ length: n - 1 }).reduce<SlicerState>((s) => reducer(s, { type: "addPlate" }), initialState()));

test("a plate is known by its name, or by its number without one", () => {
  const s = plates(2, ["  Wheels \n red "]);
  expect(plateTitle(s.plateNames, 0)).toBe("Wheels red");
  expect(plateRef(s.plateNames, 0)).toBe("“Wheels red”");
  expect(plateTitle(s.plateNames, 1)).toBe(t.plate.name(2));
  expect(plateRef(s.plateNames, 1)).toBe(2);
  const back = reducer(s, { type: "renamePlate", index: 0, name: " " });
  expect(plateTitle(back.plateNames, 0)).toBe(t.plate.name(1));
});

test("leaving the number as it was gives no name, so it still follows the order", () => {
  const s = plates(2);
  expect(reducer(s, { type: "renamePlate", index: 1, name: t.plate.name(2) })).toBe(s);
  expect(reducer(s, { type: "renamePlate", index: 0, name: "x".repeat(99) }).plateNames[0]).toHaveLength(MAX_PLATE_NAME);
});

test("names follow their plates when one is removed, and undo brings them back", () => {
  const s = plates(3, ["Body", "Wheels", "Glass"]);
  const less = reducer(s, { type: "removePlate", index: 1 });
  expect(less.plateNames).toEqual(["Body", "Glass"]);
  expect(reducer(less, { type: "undo" }).plateNames).toEqual(["Body", "Wheels", "Glass"]);
});

test("a new plate starts without the name of one that was removed", () => {
  const s = reducer(reducer(plates(2, ["Body", "Wheels"]), { type: "removePlate", index: 1 }), { type: "addPlate" });
  expect(plateTitle(s.plateNames, 1)).toBe(t.plate.name(2));
});

test("names are saved with the project and come back with it", () => {
  const s = plates(2, ["", "Wheels"]);
  const loaded = reducer(initialState(), { type: "projectLoaded", plates: [[], []], marks: plateMarks(s), process: "", overrides: {}, slots: [] });
  expect(loaded.plateNames).toEqual(["", "Wheels"]);
});

test("a new name alone is a change to save", () => {
  const s = { ...plates(1), objects: [{ id: 1 }] } as unknown as SlicerState;
  const saved = projectSnapshot(s);
  expect(hasUnsavedChanges(s, saved)).toBe(false);
  expect(hasUnsavedChanges(reducer(s, { type: "renamePlate", index: 0, name: "Body" }), saved)).toBe(true);
});

test("file names take only what every system accepts, and never repeat", () => {
  expect(plateFilePart(["Roda: 1/2?", "A", "A"], 0)).toBe("1-Roda 1 2");
  expect(plateFilePart(["Roda", "A", "A"], 1)).not.toBe(plateFilePart(["Roda", "A", "A"], 2));
  expect(plateFilePart([], 2)).toBe("placa-3");
});
