import { Check, Search, X } from "@/components/icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { inDesktopApp } from "@/lib/tauri";
import { errorMessage } from "../../slicer/errors";
import { useHub, type HubTab } from "../HubContext";
import type { CatalogSummary, PartCountFilter, SortOrder } from "../types";
import { BatchDock } from "./BatchDock";
import { LibraryView } from "./LibraryView";
import { CARD_RATIO, ModelCard, ModelCardSkeleton } from "./ModelCard";
import { ModelDetailPane } from "./ModelDetailPane";
import { Notice } from "./Notice";

const MIN_CARD_WIDTH = 216;
const GAP_X = 16;
const GAP_Y = 22;
const OVERSCAN_ROWS = 2;

function gridFor(width: number) {
  const cols = Math.max(1, Math.floor((width + GAP_X) / (MIN_CARD_WIDTH + GAP_X)));
  return { cols, rowStride: ((width - GAP_X * (cols - 1)) / cols) * CARD_RATIO + GAP_Y };
}

export function HubScreen() {
  const {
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
    moreFailed,
    runSearch,
    selectedId,
    openModel,
    library,
    toggleFavorite,
    toggleQueue,
    batchIds,
    toggleBatch,
    clearBatch,
    importBatchToPlate,
    quickImportThing,
  } = useHub();

  const [localTerm, setLocalTerm] = useState("");
  const [importingId, setImportingId] = useState<number | null>(null);
  const handleImport = useCallback(
    (s: CatalogSummary) => {
      setImportingId(s.id);
      void quickImportThing(s).finally(() => setImportingId((cur) => (cur === s.id ? null : cur)));
    },
    [quickImportThing],
  );

  const [batchBusy, setBatchBusy] = useState(false);
  const [viewport, setViewport] = useState({ width: 0, height: 0, row: 0 });
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const gridHostRef = useRef<HTMLDivElement | null>(null);
  const queueIds = useMemo(() => new Set(library.savedThings.filter((s) => s.inPrintQueue).map((s) => s.summary.id)), [library.savedThings]);
  const batchSet = useMemo(() => new Set(batchIds), [batchIds]);

  const handleOpen = useCallback((id: number) => void openModel(id), [openModel]);
  const handleFavorite = useCallback((s: CatalogSummary) => void toggleFavorite(s), [toggleFavorite]);
  const handleQueue = useCallback((s: CatalogSummary) => void toggleQueue(s), [toggleQueue]);

  useEffect(() => {
    if (tab !== "explore") return;
    const host = gridHostRef.current;
    if (!host) return;
    const scroller = host.closest("[data-radix-scroll-area-viewport]");
    if (!(scroller instanceof HTMLElement)) return;

    let raf = 0;
    const measure = () => {
      raf = 0;
      const w = host.clientWidth;
      const h = scroller.clientHeight;
      // The first row on screen, not the pixel: the page only draws again when other cards come in.
      const row = w > 0 ? Math.floor(scroller.scrollTop / gridFor(w).rowStride) : 0;
      setViewport((prev) => (prev.width === w && prev.height === h && prev.row === row ? prev : { width: w, height: h, row }));
    };

    const schedule = () => {
      if (!raf) raf = window.requestAnimationFrame(measure);
    };

    schedule();
    scroller.addEventListener("scroll", schedule, { passive: true });
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(schedule);
      ro.observe(host);
      ro.observe(scroller);
    }

    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      scroller.removeEventListener("scroll", schedule);
      ro?.disconnect();
    };
  }, [tab, page?.items.length]);

  useEffect(() => {
    if (tab !== "explore" || !page?.hasMore || loading || moreFailed || typeof IntersectionObserver === "undefined") return;
    const node = sentinelRef.current;
    if (!node) return;
    const root = node.closest("[data-radix-scroll-area-viewport]");
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void runSearch(page.page + 1);
        }
      },
      { root, rootMargin: "420px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [tab, page?.hasMore, page?.page, loading, moreFailed, runSearch]);

  const handleBatchImport = async () => {
    setBatchBusy(true);
    try {
      await importBatchToPlate();
    } finally {
      setBatchBusy(false);
    }
  };

  const handleBatchQueue = async () => {
    const allKnown = new Map<number, (typeof library.savedThings)[number]["summary"]>();
    for (const item of page?.items ?? []) allKnown.set(item.id, item);
    for (const saved of library.savedThings) allKnown.set(saved.summary.id, saved.summary);
    for (const id of batchIds) {
      const s = allKnown.get(id);
      if (s && !queueIds.has(id)) await toggleQueue(s);
    }
    clearBatch();
  };

  const exploring = tab === "explore";
  const query = exploring ? term : localTerm;
  const setQuery = exploring ? setTerm : setLocalTerm;
  const clearQuery = () => {
    setQuery("");
    if (exploring && tokenStatus.configured) void runSearch(1, undefined, "");
  };
  const searchIdea = (idea: string) => {
    setTerm(idea);
    void runSearch(1, undefined, idea);
  };
  const filtered = filters.hasMakes || filters.commercialOnly || filters.noSupportsOnly || filters.partCount !== "any";
  const firstLoad = !searchError && ((!tokenReady && inDesktopApp()) || (tokenStatus.configured && (page === null || (loading && page.items.length === 0))));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-col gap-4 px-8 pt-6 pb-4">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          <div className="flex min-w-0 flex-col gap-3">
            <h1 className="text-[clamp(2rem,3.2vw,2.75rem)] leading-none font-medium tracking-[-0.05em]">{t.hub.title}</h1>
          <Tabs value={tab} onValueChange={(v) => setTab(v as HubTab)}>
            <TabsList className="h-10" aria-label={t.hub.title}>
              <TabsTrigger aria-controls={undefined} value="explore">{t.hub.tabs.explore}</TabsTrigger>
              <TabsTrigger aria-controls={undefined} value="library">
                {t.hub.tabs.library}
                <Count n={library.savedThings.length} />
              </TabsTrigger>
              <TabsTrigger aria-controls={undefined} value="queue">
                {t.hub.tabs.queue}
                <Count n={queueIds.size} />
              </TabsTrigger>
            </TabsList>
          </Tabs>
          </div>

          <form
            role="search"
            className="relative w-[min(100%,520px)]"
            onSubmit={(e) => {
              e.preventDefault();
              if (exploring) void runSearch(1);
            }}
          >
            <Search className="pointer-events-none absolute top-1/2 left-4 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              disabled={exploring && !tokenStatus.configured}
              placeholder={exploring ? t.hub.searchPlaceholder : t.hub.searchLocalPlaceholder}
              aria-label={exploring ? t.hub.searchPlaceholder : t.hub.searchLocalPlaceholder}
              className="glass h-12 rounded-full border-0 pr-28 pl-11 text-base shadow-none"
            />
            <span className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-0.5">
              {query !== "" && (
                <Button variant="ghost" size="icon-xs" aria-label={t.hub.clearSearch} onClick={clearQuery}>
                  <X />
                </Button>
              )}
              {exploring && query !== "" && (
                <Button type="submit" size="sm" className="h-8 rounded-full px-3.5" disabled={loading || !tokenStatus.configured}>
                  {t.hub.searchButton}
                </Button>
              )}
            </span>
          </form>
        </div>

        {exploring && tokenStatus.configured && (
          <div className="flex flex-wrap items-center gap-2">
            <FilterChip on={filters.hasMakes} label={t.hub.filters.hasMakes} onClick={() => setFilters({ hasMakes: !filters.hasMakes })} />
            <FilterChip on={filters.noSupportsOnly} label={t.hub.filters.noSupports} onClick={() => setFilters({ noSupportsOnly: !filters.noSupportsOnly })} />
            <FilterChip
              on={filters.commercialOnly}
              label={t.hub.filters.commercialOnly}
              onClick={() => setFilters({ commercialOnly: !filters.commercialOnly, personalOnly: false })}
            />
            <Select value={filters.partCount} onValueChange={(v) => setFilters({ partCount: v as PartCountFilter })}>
              <SelectTrigger className="w-auto rounded-full" aria-label={t.hub.filters.parts}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">{t.hub.filters.partsAll}</SelectItem>
                <SelectItem value="single">{t.hub.filters.partsSingle}</SelectItem>
                <SelectItem value="multi">{t.hub.filters.partsMulti}</SelectItem>
              </SelectContent>
            </Select>
            <Select value={filters.sort} onValueChange={(v) => setFilters({ sort: v as SortOrder })}>
              <SelectTrigger className="ml-auto w-auto rounded-full" aria-label={t.hub.filters.sort}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="relevant">{t.hub.filters.sortRelevant}</SelectItem>
                <SelectItem value="makes">{t.hub.filters.sortMakes}</SelectItem>
                <SelectItem value="popular">{t.hub.filters.sortPopular}</SelectItem>
                <SelectItem value="newest">{t.hub.filters.sortNewest}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="px-8 pt-3 pb-24">
          {!exploring ? (
            <LibraryView queueOnly={tab === "queue"} filter={localTerm} onExplore={() => setTab("explore")} onImport={handleImport} importingId={importingId} />
          ) : (
            <>
              {tokenStatus.configured && (
                <div className="mb-4 flex min-h-8 flex-wrap items-center gap-1.5">
                  <span className="mr-1.5 text-sm text-muted-foreground">{t.hub.ideasLabel}</span>
                  {t.hub.ideas.map(([label, idea]) => (
                    <Button
                      key={idea}
                      variant="ghost"
                      size="sm"
                      aria-pressed={term === idea}
                      className={cn("rounded-full border border-border px-3.5", term === idea && "border-foreground/25 bg-accent text-foreground")}
                      onClick={() => (term === idea ? clearQuery() : searchIdea(idea))}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              )}

              {firstLoad ? (
                <div role="status" className="grid grid-cols-[repeat(auto-fill,minmax(216px,1fr))] gap-x-4 gap-y-[22px]">
                  <span className="sr-only">{t.hub.loading}</span>
                  {Array.from({ length: 15 }, (_, i) => (
                    <ModelCardSkeleton key={i} />
                  ))}
                </div>
              ) : !tokenStatus.configured ? (
                <Notice
                  title={t.hub.catalogUnavailableTitle}
                  body={t.hub.catalogUnavailableHint}
                  action={t.home.stripOpenLibrary}
                  onAction={() => setTab("library")}
                />
              ) : searchError ? (
                <Notice title={t.hub.searchFailed} body={errorMessage(searchError)} action={t.hub.retry} onAction={() => void runSearch(1)} />
              ) : page && page.items.length === 0 && !page.hasMore ? (
                <Notice
                  title={t.hub.emptySearch}
                  body={t.hub.emptySearchHint}
                  action={filtered ? t.hub.clearFilters : t.hub.clearSearch}
                  onAction={() => (filtered ? setFilters({ hasMakes: false, commercialOnly: false, noSupportsOnly: false, partCount: "any" }) : clearQuery())}
                />
              ) : (
                <div ref={gridHostRef} aria-busy={loading} className={cn("transition-opacity duration-150", loading && page?.page === 1 && "opacity-60")}>
                  {(() => {
                    const items = page?.items ?? [];
                    const virtual = viewport.width > 0 && viewport.height > 0 && items.length > 0;
                    const { cols, rowStride } = gridFor(viewport.width);
                    const totalRows = virtual ? Math.ceil(items.length / cols) : 0;
                    const startRow = virtual ? Math.max(0, viewport.row - OVERSCAN_ROWS) : 0;
                    const visibleRows = virtual ? Math.ceil(viewport.height / rowStride) + OVERSCAN_ROWS * 2 + 1 : 0;
                    const endRow = Math.min(totalRows, startRow + visibleRows);
                    const visibleItems = virtual ? items.slice(startRow * cols, endRow * cols) : items;

                    return (
                      <div style={virtual ? { height: Math.max(0, totalRows * rowStride - GAP_Y), position: "relative" } : undefined}>
                        <div
                          className={virtual ? undefined : "grid grid-cols-[repeat(auto-fill,minmax(216px,1fr))] gap-x-4 gap-y-[22px]"}
                          style={
                            virtual
                              ? {
                                  transform: `translateY(${startRow * rowStride}px)`,
                                  display: "grid",
                                  gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                                  gap: `${GAP_Y}px ${GAP_X}px`,
                                }
                              : undefined
                          }
                        >
                          {visibleItems.map((item) => (
                            <ModelCard
                              key={item.id}
                              summary={item}
                              selected={selectedId === item.id}
                              batchSelected={batchSet.has(item.id)}
                              inQueue={queueIds.has(item.id)}
                              importing={importingId === item.id}
                              onOpen={handleOpen}
                              onToggleBatch={toggleBatch}
                              onToggleFavorite={handleFavorite}
                              onToggleQueue={handleQueue}
                              onImport={handleImport}
                            />
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                  {page?.hasMore && (
                    <div ref={sentinelRef} className="mt-6 flex justify-center py-2">
                      {loading ? (
                        <InlineLoader size="sm" label={t.hub.loading} />
                      ) : (
                        <Button variant="outline" size="sm" onClick={() => void runSearch(page.page + 1)}>
                          {t.hub.loadMore}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </ScrollArea>

      <ModelDetailPane />

      <BatchDock
        count={batchIds.length}
        busy={batchBusy}
        onImportArrange={() => void handleBatchImport()}
        onAddQueue={() => void handleBatchQueue()}
        onClear={clearBatch}
      />
    </div>
  );
}

function Count({ n }: { n: number }) {
  return n > 0 ? <span className="text-xs font-normal text-muted-foreground tabular-nums">{n}</span> : null;
}

/** On/off filter: a check shows it is on, so the state never depends on color alone. */
function FilterChip({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return (
    <Button
      size="sm"
      variant="outline"
      aria-pressed={on}
      onClick={onClick}
      className={cn("rounded-full", on && "border-foreground/30 bg-accent hover:bg-accent dark:bg-white/[0.1]")}
    >
      {on && <Check className="size-3.5" />}
      {label}
    </Button>
  );
}
