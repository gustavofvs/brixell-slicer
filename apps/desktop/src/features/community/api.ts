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

export interface SharedItem extends SharedView {
  id: string;
  author: string;
  likes: number;
  liked: boolean;
  mine: boolean;
  hidden: boolean;
  reports: number;
  createdAt: string;
  installed: boolean;
}

export type Sort = "top" | "new" | "reported";

export interface GalleryQuery {
  printer: string | null;
  query: string;
  sort: Sort;
  mine: boolean;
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
}

export interface Changes {
  printer: string;
  process: { base: string; values: Record<string, SettingValue> };
  filament: { base: string; values: Record<string, unknown> } | null;
}

export const communityApi = {
  gallery: (gallery: GalleryQuery) => invoke<GalleryPage>("community_gallery", { gallery }),
  changes: (source: Source) => invoke<Changes>("community_changes", { source }),
  publish: (source: Source, name: string, description: string) => invoke<string>("community_publish", { source, name, description }),
  unpublish: (id: string) => invoke<void>("community_unpublish", { id }),
  like: (id: string, on: boolean) => invoke<void>("community_like", { id, on }),
  report: (id: string, reason: string) => invoke<void>("community_report", { id, reason }),
  moderate: (id: string, hide: boolean) => invoke<void>("community_moderate", { id, hide }),
  install: (id: string | null, setup: SharedSetup) => invoke<{ process: string; filament: string | null }>("community_install", { id, setup }),
  readFile: (path: string) => invoke<SharedView>("community_read_file", { path }),
  saveFile: (path: string, setup: SharedSetup) => invoke<void>("community_save_file", { path, setup }),
};
