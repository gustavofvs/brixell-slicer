import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { t } from "@/i18n/pt-BR";
import { inDesktopApp } from "@/lib/tauri";
import { asAppError } from "../slicer/api";
import { triggerBrixCelebration } from "../slicer/brixCelebration";
import { errorMessage } from "../slicer/errors";
import { useSlicer } from "../slicer/SlicerContext";
import type { AppError } from "../slicer/types";
import { hubApi } from "./api";
import type {
  CatalogDetailResponse,
  CatalogFile,
  CatalogSummary,
  DownloadProgress,
  LibrarySnapshot,
  PrintJournalEntry,
  PrintOutcome,
  SearchFilters,
  SearchPage,
  TokenStatus,
} from "./types";

export type HubTab = "explore" | "library" | "queue";

export const DEFAULT_FILTERS: SearchFilters = {
  hasMakes: false,
  minMakes: null,
  commercialOnly: false,
  personalOnly: false,
  partCount: "any",
  noSupportsOnly: false,
  sort: "relevant",
};

const EMPTY_LIBRARY: LibrarySnapshot = {
  version: 1,
  savedThings: [],
  collections: [],
  journal: [],
  variants: [],
};

interface HubContextValue {
  tokenStatus: TokenStatus;
  tokenReady: boolean;
  tab: HubTab;
  setTab: (tab: HubTab) => void;
  term: string;
  setTerm: (term: string) => void;
  filters: SearchFilters;
  setFilters: (patch: Partial<SearchFilters>) => void;
  page: SearchPage | null;
  loading: boolean;
  searchError: AppError | null;
  runSearch: (pageNum?: number, overrideFilters?: SearchFilters, overrideTerm?: string) => Promise<void>;
  selectedId: number | null;
  detail: CatalogDetailResponse | null;
  detailLoading: boolean;
  openModel: (thingId: number) => Promise<void>;
  closeDetail: () => void;
  downloads: Record<string, DownloadProgress>;
  downloadFile: (thingId: number, file: CatalogFile) => Promise<string | null>;
  cancelDownload: (taskId: string) => void;
  library: LibrarySnapshot;
  refreshLibrary: () => Promise<void>;
  toggleFavorite: (summary: CatalogSummary) => Promise<void>;
  toggleQueue: (summary: CatalogSummary) => Promise<void>;
  createCollection: (name: string) => Promise<void>;
  deleteCollection: (id: string) => Promise<void>;
  setCollectionItem: (collectionId: string, summary: CatalogSummary, included: boolean) => Promise<void>;
  addJournalEntry: (summary: CatalogSummary, outcome: PrintOutcome, notes: string) => Promise<void>;
  deleteJournalEntry: (id: string) => Promise<void>;
  savePlateVariant: (summary: CatalogSummary, name: string, notes: string) => Promise<void>;
  deleteVariant: (id: string) => Promise<void>;
  reprintFromJournal: (entry: PrintJournalEntry) => Promise<void>;
  batchIds: number[];
  toggleBatch: (id: number) => void;
  clearBatch: () => void;
  importBatchToPlate: () => Promise<void>;
  quickImportThing: (summary: CatalogSummary) => Promise<void>;
}

const HubContext = createContext<HubContextValue | null>(null);

export function useHub(): HubContextValue {
  const ctx = use(HubContext);
  if (!ctx) throw new Error("useHub must be used inside <HubProvider>");
  return ctx;
}

export function isPrintableCatalogFile(file: CatalogFile): boolean {
  return file.format === "stl" || file.format === "3mf" || file.format === "obj";
}

export function HubProvider({ children }: { children: ReactNode }) {
  const { state: slicerState, dispatch: slicerDispatch, actions: slicerActions } = useSlicer();
  const desktop = inDesktopApp();

  const [tokenStatus, setTokenStatus] = useState<TokenStatus>({ configured: false, source: "none" });
  const [tokenReady, setTokenReady] = useState(!desktop);
  const [tab, setTab] = useState<HubTab>("explore");
  const [term, setTerm] = useState("");
  const [filters, setFiltersState] = useState<SearchFilters>(DEFAULT_FILTERS);
  const [page, setPage] = useState<SearchPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<AppError | null>(null);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<CatalogDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [downloads, setDownloads] = useState<Record<string, DownloadProgress>>({});
  const [library, setLibrary] = useState<LibrarySnapshot>(EMPTY_LIBRARY);
  const [batchIds, setBatchIds] = useState<number[]>([]);

  const seqRef = useRef(0);
  const loadingMoreRef = useRef(false);

  const refreshLibrary = useCallback(async () => {
    if (!desktop) return;
    try {
      setLibrary(await hubApi.libraryGet());
    } catch {
      // Keep current snapshot on transient read failure.
    }
  }, [desktop]);

  useEffect(() => {
    if (!desktop) return;
    let live = true;
    hubApi
      .tokenStatus()
      .then((s) => {
        if (!live) return;
        setTokenStatus(s);
        setTokenReady(true);
      })
      .catch(() => {
        if (!live) return;
        setTokenStatus({ configured: false, source: "none" });
        setTokenReady(true);
      });
    hubApi
      .libraryGet()
      .then((lib) => live && setLibrary(lib))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [desktop]);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void hubApi
      .onDownloadProgress((p) => {
        if (!active) return;
        setDownloads((prev) => {
          if (p.status === "completed" || p.status === "cancelled") {
            const next = { ...prev };
            delete next[p.taskId];
            return next;
          }
          return { ...prev, [p.taskId]: p };
        });
      })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [desktop]);

  const runSearch = useCallback(
    async (pageNum = 1, overrideFilters?: SearchFilters, overrideTerm?: string) => {
      if (pageNum > 1 && loadingMoreRef.current) return;
      const activeTerm = overrideTerm ?? term;
      const activeFilters = overrideFilters ?? filters;
      const reqSeq = ++seqRef.current;
      loadingMoreRef.current = pageNum > 1;
      setLoading(true);
      if (pageNum === 1) setSearchError(null);
      try {
        const res = await hubApi.search({
          term: activeTerm,
          page: pageNum,
          perPage: 20,
          filters: activeFilters,
        });
        if (reqSeq !== seqRef.current) return;
        setPage((prev) => {
          if (pageNum > 1 && prev) {
            const existing = new Set(prev.items.map((p) => p.id));
            const fresh = res.items.filter((it) => !existing.has(it.id));
            const stuckDuplicates = res.items.length > 0 && fresh.length === 0;
            return {
              ...res,
              hasMore: stuckDuplicates ? false : res.hasMore,
              items: [...prev.items, ...fresh],
            };
          }
          return res;
        });
      } catch (err) {
        if (reqSeq !== seqRef.current) return;
        const appErr = asAppError(err);
        if (pageNum > 1) toast.error(errorMessage(appErr));
        else setSearchError(appErr);
      } finally {
        if (reqSeq === seqRef.current) {
          loadingMoreRef.current = false;
          setLoading(false);
        }
      }
    },
    [term, filters],
  );

  // Free decoded thumbnail Blobs, detail WebGL preview and extra pages when leaving the Hub.
  useEffect(() => {
    if (slicerState.view !== "hub") return;
    return () => {
      hubApi.releaseThumbnails();
      setSelectedId(null);
      setDetail(null);
      setPage((prev) => (prev && prev.items.length > 20 ? { ...prev, page: 1, hasMore: true, items: prev.items.slice(0, 20) } : prev));
    };
  }, [slicerState.view]);

  // Initial load when user opens the Hub tab and token is configured.
  useEffect(() => {
    if (!desktop || slicerState.view !== "hub" || !tokenStatus.configured || page !== null || searchError) return;
    let live = true;
    const reqSeq = ++seqRef.current;
    void (async () => {
      await Promise.resolve();
      if (!live || reqSeq !== seqRef.current) return;
      setLoading(true);
      try {
        const res = await hubApi.search({ term, page: 1, perPage: 20, filters });
        if (live && reqSeq === seqRef.current) setPage(res);
      } catch (err) {
        if (live && reqSeq === seqRef.current) setSearchError(asAppError(err));
      } finally {
        if (live && reqSeq === seqRef.current) setLoading(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [desktop, slicerState.view, tokenStatus.configured, page, searchError, term, filters]);

  const setFilters = useCallback(
    (patch: Partial<SearchFilters>) => {
      setFiltersState((prev) => {
        const next = { ...prev, ...patch };
        if (tokenStatus.configured) void runSearch(1, next);
        return next;
      });
    },
    [tokenStatus.configured, runSearch],
  );

  const openModel = useCallback(async (thingId: number) => {
    setSelectedId(thingId);
    setDetailLoading(true);
    try {
      const res = await hubApi.detail(thingId);
      setDetail(res);
    } catch (err) {
      toast.error(errorMessage(asAppError(err)));
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const closeDetail = useCallback(() => {
    setSelectedId(null);
    setDetail(null);
  }, []);

  const downloadFile = useCallback(async (thingId: number, file: CatalogFile): Promise<string | null> => {
    try {
      const path = await hubApi.downloadFile(thingId, file);
      setDetail((prev) => {
        if (!prev || prev.detail.summary.id !== thingId) return prev;
        return {
          ...prev,
          detail: {
            ...prev.detail,
            files: prev.detail.files.map((f) => (f.id === file.id ? { ...f, cachedPath: path } : f)),
          },
        };
      });
      return path;
    } catch (err) {
      const appErr = asAppError(err);
      if (appErr.code !== "downloadCancelled") toast.error(errorMessage(appErr));
      return null;
    }
  }, []);

  const cancelDownload = useCallback((taskId: string) => {
    void hubApi.cancelDownload(taskId);
  }, []);

  const toggleFavorite = useCallback(
    async (summary: CatalogSummary) => {
      const next = await hubApi.toggleFavorite(summary);
      setPage((prev) => (prev ? { ...prev, items: prev.items.map((it) => (it.id === summary.id ? { ...it, isFavorite: next } : it)) } : prev));
      setDetail((prev) =>
        prev && prev.detail.summary.id === summary.id ? { ...prev, detail: { ...prev.detail, summary: { ...prev.detail.summary, isFavorite: next } } } : prev,
      );
      await refreshLibrary();
    },
    [refreshLibrary],
  );

  const toggleQueue = useCallback(
    async (summary: CatalogSummary) => {
      await hubApi.toggleQueue(summary);
      await refreshLibrary();
    },
    [refreshLibrary],
  );

  const createCollection = useCallback(
    async (name: string) => {
      await hubApi.createCollection(name);
      await refreshLibrary();
    },
    [refreshLibrary],
  );

  const deleteCollection = useCallback(
    async (id: string) => {
      await hubApi.deleteCollection(id);
      await refreshLibrary();
    },
    [refreshLibrary],
  );

  const setCollectionItem = useCallback(
    async (collectionId: string, summary: CatalogSummary, included: boolean) => {
      await hubApi.setCollectionItem(collectionId, summary, included);
      await refreshLibrary();
    },
    [refreshLibrary],
  );

  const addJournalEntry = useCallback(
    async (summary: CatalogSummary, outcome: PrintOutcome, notes: string) => {
      const sliceDone = slicerState.slice.status === "done" ? slicerState.slice.result : null;
      await hubApi.addJournalEntry(summary, {
        id: "",
        thingId: summary.id,
        createdAtMs: 0,
        outcome,
        notes,
        printerName: slicerState.setup?.machine.name ?? "",
        processName: slicerState.process,
        overrides: slicerState.overrides,
        slots: slicerState.slots,
        printSeconds: sliceDone?.summary.printSeconds ?? null,
        gramsTotal: sliceDone ? sliceDone.summary.gramsPerFilament.reduce((a, b) => a + b, 0) : null,
        costTotal: sliceDone?.cost.total ?? null,
      });
      await refreshLibrary();
    },
    [slicerState.setup, slicerState.process, slicerState.overrides, slicerState.slots, slicerState.slice, refreshLibrary],
  );

  const deleteJournalEntry = useCallback(
    async (id: string) => {
      await hubApi.deleteJournalEntry(id);
      await refreshLibrary();
    },
    [refreshLibrary],
  );

  const savePlateVariant = useCallback(
    async (summary: CatalogSummary, name: string, notes: string) => {
      const obj = slicerState.objects.find((o) => o.id === slicerState.selectedId) ?? slicerState.objects[0];
      await hubApi.saveVariant(summary, {
        id: "",
        originThingId: summary.id,
        originFileId: obj?.origin?.fileId ?? null,
        name: name.trim(),
        projectPath: null,
        notes: notes.trim(),
        scale: obj?.placement.scale ?? 1,
        rotation: obj?.placement.rotation ?? [0, 0, 0],
        createdAtMs: 0,
      });
      await refreshLibrary();
    },
    [slicerState.objects, slicerState.selectedId, refreshLibrary],
  );

  const deleteVariant = useCallback(
    async (id: string) => {
      await hubApi.deleteVariant(id);
      await refreshLibrary();
    },
    [refreshLibrary],
  );

  const reprintFromJournal = useCallback(
    async (entry: PrintJournalEntry) => {
      if (entry.printerName && entry.printerName !== slicerState.setup?.machine.name) {
        await slicerActions.choosePrinter(entry.printerName);
      }
      if (entry.processName) slicerDispatch({ type: "setProcess", process: entry.processName });
      if (Object.keys(entry.overrides).length > 0) slicerDispatch({ type: "setOverrides", values: entry.overrides });
      entry.slots.forEach((slot, idx) => slicerDispatch({ type: "setSlot", slot: idx, patch: slot }));

      const saved = library.savedThings.find((s) => s.summary.id === entry.thingId);
      let paths = saved?.pinnedFiles ?? [];
      if (paths.length === 0) {
        const res = await hubApi.detail(entry.thingId);
        const printable = res.detail.files.filter(isPrintableCatalogFile);
        const first = printable[0];
        if (first) {
          const p = await downloadFile(entry.thingId, first);
          if (p) paths = [p];
        }
      }
      if (paths.length > 0) {
        const imported = await slicerActions.importCatalogFiles(
          paths.map((path) => ({
            path,
            origin: { provider: "thingiverse", thingId: entry.thingId, title: saved?.summary.title ?? `#${entry.thingId}` },
          })),
          { arrange: true, multiPlate: true, autoFit: false, autoOrient: false, repair: false },
        );
        if (!imported) return;
      } else {
        slicerDispatch({ type: "setView", view: "prepare" });
      }
    },
    [slicerState.setup, slicerActions, slicerDispatch, library.savedThings, downloadFile],
  );

  const toggleBatch = useCallback((id: number) => {
    setBatchIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }, []);

  const clearBatch = useCallback(() => setBatchIds([]), []);

  const quickImportThing = useCallback(
    async (summary: CatalogSummary) => {
      const ok = await slicerActions.pickImportTarget(1, summary.title);
      if (!ok) return;
      try {
        const res = await hubApi.detail(summary.id);
        const first = res.detail.files.find(isPrintableCatalogFile);
        if (!first) {
          toast.error(t.hub.detail.noPrintableFiles);
          return;
        }
        const path = first.cachedPath ?? (await downloadFile(summary.id, first));
        if (!path) return;
        await hubApi.pinFile(summary, path);
        const imported = await slicerActions.importCatalogFiles(
          [{ path, origin: { provider: "thingiverse", thingId: summary.id, fileId: first.id, title: summary.title } }],
          { arrange: true, multiPlate: false, autoFit: false, autoOrient: true, repair: true, targetResolved: true },
        );
        if (imported) {
          triggerBrixCelebration(summary.title);
          await refreshLibrary();
        }
      } catch (err) {
        toast.error(errorMessage(asAppError(err)));
      }
    },
    [downloadFile, slicerActions, refreshLibrary],
  );

  const importBatchToPlate = useCallback(async () => {
    if (batchIds.length === 0) return;
    const ok = await slicerActions.pickImportTarget(batchIds.length);
    if (!ok) return;
    const importItems: { path: string; origin: { provider: "thingiverse"; thingId: number; fileId: number; title: string } }[] = [];
    for (const id of batchIds) {
      const res = await hubApi.detail(id);
      const first = res.detail.files.find(isPrintableCatalogFile);
      if (!first) continue;
      const path = first.cachedPath ?? (await downloadFile(id, first));
      if (!path) continue;
      await hubApi.pinFile(res.detail.summary, path);
      importItems.push({
        path,
        origin: { provider: "thingiverse", thingId: id, fileId: first.id, title: res.detail.summary.title },
      });
    }
    if (importItems.length > 0) {
      const imported = await slicerActions.importCatalogFiles(importItems, {
        arrange: true,
        multiPlate: true,
        autoFit: false,
        autoOrient: true,
        repair: true,
        targetResolved: true,
      });
      if (imported) {
        setBatchIds([]);
        await refreshLibrary();
      }
    }
  }, [batchIds, downloadFile, slicerActions, refreshLibrary]);

  const value = useMemo<HubContextValue>(
    () => ({
      tokenStatus,
      tokenReady,
      tab,
      setTab,
      term,
      setTerm,
      filters,
      setFilters,
      page,
      loading,
      searchError,
      runSearch,
      selectedId,
      detail,
      detailLoading,
      openModel,
      closeDetail,
      downloads,
      downloadFile,
      cancelDownload,
      library,
      refreshLibrary,
      toggleFavorite,
      toggleQueue,
      createCollection,
      deleteCollection,
      setCollectionItem,
      addJournalEntry,
      deleteJournalEntry,
      savePlateVariant,
      deleteVariant,
      reprintFromJournal,
      batchIds,
      toggleBatch,
      clearBatch,
      importBatchToPlate,
      quickImportThing,
    }),
    [
      tokenStatus,
      tokenReady,
      tab,
      term,
      filters,
      setFilters,
      page,
      loading,
      searchError,
      runSearch,
      selectedId,
      detail,
      detailLoading,
      openModel,
      closeDetail,
      downloads,
      downloadFile,
      cancelDownload,
      library,
      refreshLibrary,
      toggleFavorite,
      toggleQueue,
      createCollection,
      deleteCollection,
      setCollectionItem,
      addJournalEntry,
      deleteJournalEntry,
      savePlateVariant,
      deleteVariant,
      reprintFromJournal,
      batchIds,
      toggleBatch,
      clearBatch,
      importBatchToPlate,
      quickImportThing,
    ],
  );

  return <HubContext value={value}>{children}</HubContext>;
}
