import { DEFAULT_FLUSH } from "./flush";
import { allPlates, allSlices, idsInHistory, sharedSetup, type SlicerState, type View } from "./state";
import { hasUnsavedChanges, type ProjectSnapshot } from "./unsaved";

export interface ProjectTabRecord {
  id: string;
  untitledLabel: string;
  path: string | null;
  state: SlicerState;
  saved: ProjectSnapshot;
}

export interface ProjectTabSummary {
  id: string;
  title: string;
  path: string | null;
  unsaved: boolean;
  partCount: number;
  plateCount: number;
  slicing: boolean;
}

/** Creates an empty project state inheriting the active printer setup, process, slots and cost settings. */
export function blankProjectState(base: SlicerState, view: View = "prepare"): SlicerState {
  const shared = { process: sharedSetup(base).process, overrides: {}, tuning: {} };
  return {
    ...base,
    objects: [],
    plates: [[]],
    plate: 0,
    plateSlices: [{ status: "idle" }],
    selectedId: null,
    selection: [],
    plateSetups: [null],
    plateNames: [],
    shared,
    ...shared,
    flush: DEFAULT_FLUSH,
    slice: { status: "idle" },
    tool: "move",
    view,
    history: { past: [], future: [], last: null },
  };
}

/** Display title for a project tab: filename without `.3mf`, or its untitled label. */
export function deriveTabTitle(tab: Pick<ProjectTabRecord, "path" | "untitledLabel">): string {
  if (!tab.path) return tab.untitledLabel;
  const base = tab.path.split(/[\\/]/).pop() ?? tab.path;
  const clean = base.replace(/\.3mf$/i, "").trim();
  return clean || tab.untitledLabel;
}

/** Builds live tab metadata using the live state/path/saved snapshot for the active tab. */
export function summarizeProjectTabs(
  tabs: readonly ProjectTabRecord[],
  activeTabId: string,
  activeState: SlicerState,
  activePath: string | null,
  activeSaved: ProjectSnapshot,
): ProjectTabSummary[] {
  return tabs.map((tab) => {
    const isActive = tab.id === activeTabId;
    const state = isActive ? activeState : tab.state;
    const path = isActive ? activePath : tab.path;
    const saved = isActive ? activeSaved : tab.saved;
    const plates = allPlates(state);
    return {
      id: tab.id,
      title: deriveTabTitle({ path, untitledLabel: tab.untitledLabel }),
      path,
      unsaved: hasUnsavedChanges(state, saved),
      partCount: plates.reduce((sum, plate) => sum + plate.length, 0),
      plateCount: plates.length,
      slicing: allSlices(state).some((sl) => sl.status === "slicing"),
    };
  });
}

/** Union of all model IDs still referenced by ANY open project tab (or its undo history). */
export function allLiveModelIds(
  tabs: readonly ProjectTabRecord[],
  activeTabId: string,
  activeState: SlicerState,
): Set<number> {
  const ids = new Set<number>();
  for (const id of idsInHistory(activeState)) ids.add(id);
  for (const tab of tabs) {
    if (tab.id === activeTabId) continue;
    for (const id of idsInHistory(tab.state)) ids.add(id);
  }
  return ids;
}

/** Model IDs visible on any plate of the active tab (including attached volumes). */
export function activeTabModelIds(state: SlicerState): Set<number> {
  const ids = new Set<number>();
  for (const plate of allPlates(state)) {
    for (const o of plate) {
      ids.add(o.id);
      for (const v of o.volumes ?? []) ids.add(v.id);
    }
  }
  return ids;
}
