import { invoke } from "@tauri-apps/api/core";
import type { SettingValue } from "../slicer/types";

/** One shared setup, as in its file (crates/core/src/community.rs). */
export interface SharedSetup {
  format: number;
  name: string;
  author: string;
  description: string;
  printer: string;
  process: { base: string; values: Record<string, SettingValue> };
  filament?: { base: string; values: Record<string, unknown> };
  appVersion: string;
}

export interface SharedView {
  setup: SharedSetup;
  material: string | null;
  nozzleTemp: number | null;
  bedTemp: number | null;
  /** Bundled values of what the setup changes. */
  was: Record<string, SettingValue>;
  filamentWas: Record<string, unknown>;
  /** Layer height, walls, infill and speed as they print. */
  summary: Record<string, SettingValue>;
}

/** One of ours that shows how to make one, ready for a printer. */
export interface ExampleView extends SharedView {
  id: string;
}

export interface SharedItem extends SharedView {
  id: string;
  author: string;
  likes: number;
  liked: boolean;
  mine: boolean;
  hidden: boolean;
  reports: number;
  createdAt: string;
  /** Prints other people made with it and said how they came out. */
  prints: number;
  people: number;
  /** Percent that came out well, each person weighing the same; null before the first print. */
  approval: number | null;
  installed: boolean;
}

/** The public page of someone who shares. */
export interface Creator {
  username: string;
  /** Day the public name was picked, as `2026-12-24`. */
  since: string;
  settings: number;
  prints: number;
  people: number;
  approval: number | null;
}

export type Sort = "top" | "new" | "reported";

export interface GalleryQuery {
  printer: string | null;
  query: string;
  sort: Sort;
  mine: boolean;
  /** Only what this creator shared. */
  author?: string;
  offset: number;
}

export interface GalleryPage {
  items: SharedItem[];
  next: number | null;
  skipped: number;
}

/** The settings on screen that a person wants to share. */
export interface Source {
  machine: string;
  process: string;
  overrides: Record<string, SettingValue>;
  filament: string | null;
  /** What this print alone changed in that filament. */
  tuning?: Record<string, number>;
}

export interface Changes {
  printer: string;
  process: { base: string; values: Record<string, SettingValue> };
  filament: { base: string; values: Record<string, unknown> } | null;
}

/** Where the settings of a print came from. */
export interface Origin {
  changes: Changes;
  /** The shared setup the preset was installed from. */
  shared: string | null;
  /** Printed as it was shared, with nothing changed on top. */
  exact: boolean;
}

export const communityApi = {
  gallery: (gallery: GalleryQuery) => invoke<GalleryPage>("community_gallery", { gallery }),
  examples: (machine: string) => invoke<ExampleView[]>("community_examples", { machine }),
  changes: (source: Source) => invoke<Changes>("community_changes", { source }),
  origin: (source: Source) => invoke<Origin>("community_origin", { source }),
  /** With a name already used, it is refused as `communityReplace` unless `replace` is set. */
  publish: (changes: Changes, name: string, description: string, replace: boolean) =>
    invoke<string>("community_publish", { changes, name, description, replace }),
  creator: (name: string) => invoke<Creator | null>("community_creator", { name }),
  countPrint: (setting: string, print: string, good: boolean) => invoke<boolean>("community_count_print", { setting, print, good }),
  usePlugin: (plugin: string, on: boolean) => invoke<void>("community_use_plugin", { plugin, on }),
  pluginPeople: (plugins: string[]) => invoke<Record<string, number>>("community_plugin_people", { plugins }),
  forgetUses: () => invoke<void>("community_forget_uses"),
  unpublish: (id: string) => invoke<void>("community_unpublish", { id }),
  like: (id: string, on: boolean) => invoke<void>("community_like", { id, on }),
  report: (id: string, reason: string) => invoke<void>("community_report", { id, reason }),
  moderate: (id: string, hide: boolean) => invoke<void>("community_moderate", { id, hide }),
  install: (id: string | null, setup: SharedSetup) => invoke<{ process: string; filament: string | null }>("community_install", { id, setup }),
  readFile: (path: string) => invoke<SharedView>("community_read_file", { path }),
  saveFile: (path: string, setup: SharedSetup) => invoke<void>("community_save_file", { path, setup }),
};
