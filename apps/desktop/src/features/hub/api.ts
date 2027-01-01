import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { decodeMesh, type MeshData } from "../slicer/api";
import type { CostInputs, SettingValue } from "../slicer/types";
import { trimPhoto } from "./trimPhoto";
import type {
  CacheStats,
  CatalogDetailResponse,
  CatalogEstimate,
  CatalogFile,
  CatalogSummary,
  Collection,
  DownloadProgress,
  LibrarySnapshot,
  LocalVariant,
  PrintabilityReport,
  PrintJournalEntry,
  SavedThing,
  SearchPage,
  SearchQuery,
  TokenStatus,
} from "./types";

const MAX_THUMB_CACHE = 48;
const MAX_RECENT_THUMB_CACHE = 24;
const MAX_CONCURRENT_THUMBS = 6;
const THUMB_RETRY_DELAY_MS = 350;

interface ThumbEntry {
  promise: Promise<string | null>;
  subscribers: number;
  controller: AbortController;
}

const thumbUrlCache = new Map<string, string>();
const thumbInFlight = new Map<string, ThumbEntry>();
const recentThumbCache = new Map<string, string | null>();
const recentThumbInFlight = new Map<string, Promise<string | null>>();

let activeThumbs = 0;
const thumbWaiters: Array<() => void> = [];

function waitForRetry(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      resolve(false);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function withThumbSlot<T>(signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T | null> {
  if (signal?.aborted) return null;
  if (activeThumbs >= MAX_CONCURRENT_THUMBS) {
    await new Promise<void>((resolve) => {
      const onAbort = () => {
        const idx = thumbWaiters.indexOf(wake);
        if (idx !== -1) thumbWaiters.splice(idx, 1);
        signal?.removeEventListener("abort", onAbort);
        resolve();
      };
      const wake = () => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      };
      thumbWaiters.push(wake);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
  if (signal?.aborted) return null;
  activeThumbs++;
  try {
    return await work();
  } finally {
    activeThumbs--;
    const next = thumbWaiters.shift();
    if (next) next();
  }
}

export const hubApi = {
  tokenStatus: () => invoke<TokenStatus>("catalog_token_status"),
  testToken: () => invoke<boolean>("catalog_test_token"),

  search: (query: SearchQuery) => invoke<SearchPage>("catalog_search", { query }),
  popular: (page: number, perPage: number) => invoke<SearchPage>("catalog_popular", { page, perPage }),
  detail: (thingId: number) => invoke<CatalogDetailResponse>("catalog_detail", { thingId }),

  async thumbnailUrl(thingId: number, url: string, signal?: AbortSignal): Promise<string | null> {
    if (!url || signal?.aborted) return null;
    const key = `${thingId}:${url}`;
    const existing = thumbUrlCache.get(key);
    if (existing) {
      thumbUrlCache.delete(key);
      thumbUrlCache.set(key, existing);
      return existing;
    }

    let entry = thumbInFlight.get(key);
    if (!entry) {
      const controller = new AbortController();
      const created: ThumbEntry = {
        promise: Promise.resolve(null),
        subscribers: 0,
        controller,
      };
      created.promise = withThumbSlot(controller.signal, async () => {
        let buffer: ArrayBuffer;
        try {
          buffer = await invoke<ArrayBuffer>("catalog_thumbnail", { thingId, url });
        } catch {
          const canRetry = await waitForRetry(THUMB_RETRY_DELAY_MS, controller.signal);
          if (!canRetry) return null;
          buffer = await invoke<ArrayBuffer>("catalog_thumbnail", { thingId, url });
        }
        if (controller.signal.aborted || !buffer || buffer.byteLength === 0) return null;
        const objectUrl = URL.createObjectURL(await trimPhoto(new Blob([buffer])));
        if (thumbUrlCache.size >= MAX_THUMB_CACHE) {
          const oldest = thumbUrlCache.keys().next().value;
          if (oldest) {
            const oldUrl = thumbUrlCache.get(oldest);
            if (oldUrl) URL.revokeObjectURL(oldUrl);
            thumbUrlCache.delete(oldest);
          }
        }
        thumbUrlCache.set(key, objectUrl);
        return objectUrl;
      })
        .catch(() => null)
        .finally(() => {
          if (thumbInFlight.get(key) === created) {
            thumbInFlight.delete(key);
          }
        });
      thumbInFlight.set(key, created);
      entry = created;
    }

    const activeEntry = entry;
    activeEntry.subscribers++;

    let unsubscribed = false;
    const onAbort = () => {
      if (unsubscribed) return;
      unsubscribed = true;
      activeEntry.subscribers--;
      if (activeEntry.subscribers <= 0) {
        if (thumbInFlight.get(key) === activeEntry) {
          thumbInFlight.delete(key);
        }
        activeEntry.controller.abort();
      }
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const resolved = await activeEntry.promise;
      return signal?.aborted ? null : resolved;
    } finally {
      signal?.removeEventListener("abort", onAbort);
      if (!unsubscribed) {
        unsubscribed = true;
        activeEntry.subscribers--;
      }
    }
  },

  releaseThumbnails() {
    for (const entry of thumbInFlight.values()) {
      entry.controller.abort();
    }
    thumbInFlight.clear();
    for (const url of thumbUrlCache.values()) {
      URL.revokeObjectURL(url);
    }
    thumbUrlCache.clear();
  },

  releaseRecentThumbnails() {
    recentThumbInFlight.clear();
    for (const url of recentThumbCache.values()) {
      if (url) URL.revokeObjectURL(url);
    }
    recentThumbCache.clear();
  },

  downloadFile: (thingId: number, file: CatalogFile) => invoke<string>("catalog_download_file", { thingId, file }),
  cancelDownload: (taskId: string) => invoke<boolean>("catalog_cancel_download", { taskId }),
  onDownloadProgress: (cb: (p: DownloadProgress) => void): Promise<UnlistenFn> =>
    listen<DownloadProgress>("catalog:download-progress", (e) => cb(e.payload)),

  cacheStats: () => invoke<CacheStats>("catalog_cache_stats"),
  clearCache: () => invoke<CacheStats>("catalog_clear_cache"),

  libraryGet: () => invoke<LibrarySnapshot>("catalog_library_get"),
  toggleFavorite: (summary: CatalogSummary) => invoke<boolean>("catalog_toggle_favorite", { summary }),
  toggleQueue: (summary: CatalogSummary) => invoke<boolean>("catalog_toggle_queue", { summary }),
  pinFile: (summary: CatalogSummary, filePath: string) => invoke<void>("catalog_pin_file", { summary, filePath }),
  createCollection: (name: string) => invoke<Collection>("catalog_create_collection", { name }),
  deleteCollection: (collectionId: string) => invoke<void>("catalog_delete_collection", { collectionId }),
  setCollectionItem: (collectionId: string, summary: CatalogSummary, included: boolean) =>
    invoke<void>("catalog_set_collection_item", { collectionId, summary, included }),
  addJournalEntry: (summary: CatalogSummary, entry: PrintJournalEntry) =>
    invoke<PrintJournalEntry>("catalog_add_journal_entry", { summary, entry }),
  deleteJournalEntry: (entryId: string) => invoke<void>("catalog_delete_journal_entry", { entryId }),
  saveVariant: (summary: CatalogSummary, variant: LocalVariant) => invoke<LocalVariant>("catalog_save_variant", { summary, variant }),
  deleteVariant: (variantId: string) => invoke<void>("catalog_delete_variant", { variantId }),
  searchLocal: (term: string) => invoke<SavedThing[]>("catalog_search_local", { term }),

  inspectFile: (path: string, nozzleDiameter: number, overhangAngleDeg: number) =>
    invoke<PrintabilityReport>("inspect_catalog_file", { path, nozzleDiameter, overhangAngleDeg }),
  previewMesh: async (path: string): Promise<MeshData> => decodeMesh(await invoke<ArrayBuffer>("get_preview_mesh", { path })),
  async recentThumbnailUrl(path: string, openedAt = 0): Promise<string | null> {
    if (!path) return null;
    // Opened or saved again, the file may have changed.
    const key = `${openedAt}:${path}`;
    if (recentThumbCache.has(key)) {
      const hit = recentThumbCache.get(key) ?? null;
      recentThumbCache.delete(key);
      recentThumbCache.set(key, hit);
      return hit;
    }
    const pending = recentThumbInFlight.get(key);
    if (pending) return pending;

    const task = invoke<ArrayBuffer>("get_recent_thumbnail", { path })
      .then((buffer) => {
        if (buffer.byteLength === 0) {
          recentThumbCache.set(key, null);
          return null;
        }
        const objectUrl = URL.createObjectURL(new Blob([buffer]));
        if (recentThumbCache.size >= MAX_RECENT_THUMB_CACHE) {
          const oldest = recentThumbCache.keys().next().value;
          if (oldest) {
            const oldUrl = recentThumbCache.get(oldest);
            if (oldUrl) URL.revokeObjectURL(oldUrl);
            recentThumbCache.delete(oldest);
          }
        }
        recentThumbCache.set(key, objectUrl);
        return objectUrl;
      })
      .catch(() => null)
      .finally(() => {
        recentThumbInFlight.delete(key);
      });

    recentThumbInFlight.set(key, task);
    return task;
  },
  estimateFile: (args: {
    path: string;
    machine: string;
    process: string;
    overrides: Record<string, SettingValue>;
    filament: string;
    cost: CostInputs;
    scale: number;
  }) => invoke<CatalogEstimate>("estimate_catalog_file", { args }),
};
