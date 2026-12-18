import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { decodeMesh, type MeshData } from "../slicer/api";
import type { CostInputs, SettingValue } from "../slicer/types";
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
const MAX_CONCURRENT_THUMBS = 4;
const thumbUrlCache = new Map<string, string>();
const thumbInFlight = new Map<string, Promise<string | null>>();
const recentThumbCache = new Map<string, string | null>();
const recentThumbInFlight = new Map<string, Promise<string | null>>();

let activeThumbs = 0;
const thumbWaiters: Array<() => void> = [];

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

    let task = thumbInFlight.get(key);
    if (!task) {
      task = withThumbSlot(signal, async () => {
        const buffer = await invoke<ArrayBuffer>("catalog_thumbnail", { thingId, url });
        const objectUrl = URL.createObjectURL(new Blob([buffer]));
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
          thumbInFlight.delete(key);
        });
      thumbInFlight.set(key, task);
    }

    return task;
  },

  releaseThumbnails() {
    for (const url of thumbUrlCache.values()) {
      URL.revokeObjectURL(url);
    }
    thumbUrlCache.clear();
    thumbInFlight.clear();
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
  async recentThumbnailUrl(path: string): Promise<string | null> {
    if (!path || !path.toLowerCase().endsWith(".3mf")) return null;
    if (recentThumbCache.has(path)) return recentThumbCache.get(path) ?? null;
    const pending = recentThumbInFlight.get(path);
    if (pending) return pending;

    const task = invoke<ArrayBuffer>("get_recent_thumbnail", { path })
      .then((buffer) => {
        if (buffer.byteLength === 0) {
          recentThumbCache.set(path, null);
          return null;
        }
        const objectUrl = URL.createObjectURL(new Blob([buffer]));
        if (recentThumbCache.size >= 64) {
          const oldest = recentThumbCache.keys().next().value;
          if (oldest) {
            const oldUrl = recentThumbCache.get(oldest);
            if (oldUrl) URL.revokeObjectURL(oldUrl);
            recentThumbCache.delete(oldest);
          }
        }
        recentThumbCache.set(path, objectUrl);
        return objectUrl;
      })
      .catch(() => null)
      .finally(() => {
        recentThumbInFlight.delete(path);
      });

    recentThumbInFlight.set(path, task);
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
