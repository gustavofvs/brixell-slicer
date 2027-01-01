import { createContext, useContext } from "react";
import type { View } from "../state";
import type { ViewKind, ViewRequest } from "../viewport/CameraRig";
import type { ProfileTarget } from "./ProfileEditor";

export type SettingsSection = "appearance" | "help" | "accounts" | "costs" | "hub" | "erp" | "about";

export type PrintWindow = "manual" | "guided";

/** Window-level UI state shared by the title bar, the launcher and the plate. */
export interface Shell {
  openLauncher: () => void;
  openSettings: (section?: SettingsSection) => void;
  /** Opens the profile editor on a printer or filament. */
  openProfiles: (target: ProfileTarget) => void;
  /** Prefetches a deferred screen chunk when the user hovers or focuses its navigation trigger. */
  prefetchView: (view: View) => void;
  /** The print window: "guided" checks everything by itself and starts when nothing is missing. */
  printing: PrintWindow | null;
  setPrinting: (how: PrintWindow | null) => void;
  /** The window that explains Bambu Connect before the plate goes there. */
  connectGuide: boolean;
  setConnectGuide: (open: boolean) => void;
  /** Slices every plate that needs it, then shows what the project spends. */
  sliceAll: () => void;
  /** The window with the sum of every plate. */
  totals: boolean;
  setTotals: (open: boolean) => void;
  /** Camera view the plate should move to; n changes on every request. */
  view: ViewRequest;
  requestView: (kind: ViewKind) => void;
}

export const ShellContext = createContext<Shell | null>(null);

export function useShell(): Shell {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error("useShell outside AppShell");
  return shell;
}
