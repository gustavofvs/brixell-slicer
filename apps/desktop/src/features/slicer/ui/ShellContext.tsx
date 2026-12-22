import { createContext, useContext } from "react";
import type { View } from "../state";
import type { ViewKind, ViewRequest } from "../viewport/CameraRig";
import type { ProfileTarget } from "./ProfileEditor";

export type SettingsSection = "appearance" | "accounts" | "costs" | "hub" | "about";

/** Window-level UI state shared by the title bar, the launcher and the plate. */
export interface Shell {
  openLauncher: () => void;
  openSettings: (section?: SettingsSection) => void;
  /** Opens the profile editor on a printer or filament. */
  openProfiles: (target: ProfileTarget) => void;
  /** Prefetches a deferred screen chunk when the user hovers or focuses its navigation trigger. */
  prefetchView: (view: View) => void;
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
