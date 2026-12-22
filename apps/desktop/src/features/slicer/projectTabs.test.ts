import { describe, expect, it } from "vitest";
import { allLiveModelIds, blankProjectState, deriveTabTitle, summarizeProjectTabs, type ProjectTabRecord } from "./projectTabs";
import { DEFAULT_COST, initialState, type PlateObject } from "./state";
import { projectSnapshot } from "./unsaved";

function makePart(id: number): PlateObject {
  return {
    id,
    name: `part-${id}.stl`,
    source: `/tmp/part-${id}.stl`,
    addedAt: 0,
    filament: 1,
    placement: { x: 100, y: 100, rotation: [0, 0, 0], scale: 1 },
    footprint: { minX: -5, maxX: 5, minY: -5, maxY: 5, height: 10, lift: 0 },
    report: {
      bounds: { min: { x: -5, y: -5, z: 0 }, max: { x: 5, y: 5, z: 10 } },
      triangleCount: 12,
      vertexCount: 8,
      surfaceAreaMm2: 600,
      degenerateTriangles: 0,
      openEdges: 0,
      isWatertight: true,
      isInverted: false,
      volumeMm3: 1000,
      nonManifoldEdges: 0,
      unpairedEdges: 0,
    },
  };
}

describe("projectTabs", () => {
  it("creates a clean blank project preserving setup, process, slots and cost", () => {
    const base = {
      ...initialState(DEFAULT_COST),
      process: "0.20mm Standard",
      overrides: { infill_density: 40 },
      objects: [makePart(1)],
      plates: [[makePart(1)], [makePart(2)]],
      plate: 1,
      selectedId: 1,
      selection: [1],
      view: "preview" as const,
      history: { past: [], future: [], last: null },
    };

    const blank = blankProjectState(base, "prepare");
    expect(blank.objects).toHaveLength(0);
    expect(blank.plates).toEqual([[]]);
    expect(blank.plate).toBe(0);
    expect(blank.selectedId).toBeNull();
    expect(blank.selection).toEqual([]);
    expect(blank.overrides).toEqual({});
    expect(blank.slice).toEqual({ status: "idle" });
    expect(blank.view).toBe("prepare");
    expect(blank.process).toBe("0.20mm Standard");
    expect(blank.cost).toEqual(base.cost);
  });

  it("derives readable tab titles for Windows and macOS .3mf paths", () => {
    expect(deriveTabTitle({ path: null, untitledLabel: "Projeto 1" })).toBe("Projeto 1");
    expect(deriveTabTitle({ path: "C:\\Users\\Gustavo\\Documents\\suporte_v2.3mf", untitledLabel: "Projeto 1" })).toBe("suporte_v2");
    expect(deriveTabTitle({ path: "/Users/gustavo/Prints/benchy.3MF", untitledLabel: "Projeto 2" })).toBe("benchy");
  });

  it("summarizes live active tab and stored inactive tabs with unsaved flags", () => {
    const cleanState = initialState(DEFAULT_COST);
    const dirtyState = { ...cleanState, objects: [makePart(10)], plates: [[makePart(10)]] };

    const tabs: ProjectTabRecord[] = [
      { id: "tab-1", untitledLabel: "Projeto 1", path: "/tmp/caixa.3mf", state: cleanState, saved: projectSnapshot(cleanState) },
      { id: "tab-2", untitledLabel: "Projeto 2", path: null, state: cleanState, saved: projectSnapshot(cleanState) },
    ];

    const summaries = summarizeProjectTabs(tabs, "tab-2", dirtyState, null, projectSnapshot(cleanState));
    expect(summaries).toEqual([
      { id: "tab-1", title: "caixa", path: "/tmp/caixa.3mf", unsaved: false, partCount: 0, plateCount: 1, slicing: false },
      { id: "tab-2", title: "Projeto 2", path: null, unsaved: true, partCount: 1, plateCount: 1, slicing: false },
    ]);
  });

  it("keeps model IDs alive across all open project tabs until a tab is closed", () => {
    const stateA = { ...initialState(DEFAULT_COST), objects: [makePart(1)], plates: [[makePart(1)]] };
    const stateB = { ...initialState(DEFAULT_COST), objects: [makePart(2)], plates: [[makePart(2)]] };

    const tabs: ProjectTabRecord[] = [
      { id: "tab-1", untitledLabel: "Projeto 1", path: null, state: stateA, saved: projectSnapshot(stateA) },
      { id: "tab-2", untitledLabel: "Projeto 2", path: null, state: stateB, saved: projectSnapshot(stateB) },
    ];

    const live = allLiveModelIds(tabs, "tab-2", stateB);
    expect(live.has(1)).toBe(true);
    expect(live.has(2)).toBe(true);

    const afterClose = allLiveModelIds([tabs[1]!], "tab-2", stateB);
    expect(afterClose.has(1)).toBe(false);
    expect(afterClose.has(2)).toBe(true);
  });
});
