import { useSyncExternalStore } from "react";

export type WorkbenchSideTab = "overview" | "ace" | "brix" | "thermal" | "axis" | "settings" | "device";

let currentTab: WorkbenchSideTab = "overview";
const listeners = new Set<() => void>();

export function getWorkbenchTab(): WorkbenchSideTab {
  return currentTab;
}

export function setWorkbenchTab(tab: WorkbenchSideTab): void {
  if (currentTab === tab) return;
  currentTab = tab;
  for (const cb of listeners) cb();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Shared active tab for PrinterWorkbench so TopBar quick-menu can jump straight to a section. */
export function useWorkbenchTab(): [WorkbenchSideTab, (tab: WorkbenchSideTab) => void] {
  const tab = useSyncExternalStore(subscribe, getWorkbenchTab, () => "overview" as const);
  return [tab, setWorkbenchTab];
}
