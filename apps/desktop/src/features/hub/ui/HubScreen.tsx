import { BookmarkCheck, Compass, Hammer, Library, Loader2, Search, ShieldCheck, Sparkles } from "lucide-react";
import { motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrixellLogoLoader } from "@/components/brand/BrixellLogoLoader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { t } from "@/i18n/pt-BR";
import { tabPanelTransition } from "@/lib/motion";
import { inDesktopApp } from "@/lib/tauri";
import { errorMessage } from "../../slicer/errors";
import { useHub, type HubTab } from "../HubContext";
import type { CatalogSummary, PartCountFilter, SortOrder } from "../types";
import { BatchDock } from "./BatchDock";
import { LibraryView } from "./LibraryView";
import { ModelCard } from "./ModelCard";
import { ModelDetailPane } from "./ModelDetailPane";

const MIN_CARD_WIDTH = 210;
const GRID_GAP = 12;
const OVERSCAN_ROWS = 2;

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
  } = useHub();

  const [batchBusy, setBatchBusy] = useState(false);
  const [viewport, setViewport] = useState({ width: 0, height: 0, scrollTop: 0 });
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const gridHostRef = useRef<HTMLDivElement | null>(null);
  const queueIds = useMemo(
    () => new Set(library.savedThings.filter((s) => s.inPrintQueue).map((s) => s.summary.id)),
    [library.savedThings],
  );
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
      const st = scroller.scrollTop;
      setViewport((prev) => (prev.width === w && prev.height === h && prev.scrollTop === st ? prev : { width: w, height: h, scrollTop: st }));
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
    if (tab !== "explore" || !page?.hasMore || loading || typeof IntersectionObserver === "undefined") return;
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
  }, [tab, page?.hasMore, page?.page, loading, runSearch]);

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

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-sidebar/40 px-6 py-3">
          <Tabs value={tab} onValueChange={(v) => setTab(v as HubTab)}>
            <TabsList>
              <TabsTrigger value="explore">
                <Compass />
                {t.hub.tabs.explore}
              </TabsTrigger>
              <TabsTrigger value="library">
                <Library />
                {t.hub.tabs.library}
              </TabsTrigger>
              <TabsTrigger value="queue">
                <BookmarkCheck />
                {t.hub.tabs.queue}
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {tab === "explore" && (
            <form
              className="flex flex-1 items-center justify-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void runSearch(1);
              }}
            >
              <div className="relative w-full max-w-sm">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={term}
                  onChange={(e) => setTerm(e.target.value)}
                  placeholder={t.hub.searchPlaceholder}
                  className="rounded-full pl-9"
                />
              </div>
              <Button type="submit" size="sm" className="rounded-full px-4" disabled={loading || !tokenStatus.configured}>
                {loading && <Loader2 className="size-4 animate-spin" />}
                {t.hub.searchButton}
              </Button>
            </form>
          )}
        </div>

        {tab === "explore" && (
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-6 py-2.5">
            <Button
              size="xs"
              variant={filters.hasMakes ? "default" : "outline"}
              className="rounded-full"
              onClick={() => setFilters({ hasMakes: !filters.hasMakes })}
            >
              <Hammer className="size-3.5" />
              {t.hub.filters.hasMakes}
            </Button>
            <Button
              size="xs"
              variant={filters.commercialOnly ? "default" : "outline"}
              className="rounded-full"
              onClick={() => setFilters({ commercialOnly: !filters.commercialOnly, personalOnly: false })}
            >
              <ShieldCheck className="size-3.5" />
              {t.hub.filters.commercialOnly}
            </Button>
            <Button
              size="xs"
              variant={filters.noSupportsOnly ? "default" : "outline"}
              className="rounded-full"
              onClick={() => setFilters({ noSupportsOnly: !filters.noSupportsOnly })}
            >
              <Sparkles className="size-3.5" />
              {t.hub.filters.noSupports}
            </Button>

            <Select value={filters.partCount} onValueChange={(v) => setFilters({ partCount: v as PartCountFilter })}>
              <SelectTrigger className="h-7 w-36 rounded-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">{t.hub.filters.partsAll}</SelectItem>
                <SelectItem value="single">{t.hub.filters.partsSingle}</SelectItem>
                <SelectItem value="multi">{t.hub.filters.partsMulti}</SelectItem>
              </SelectContent>
            </Select>

            <Select value={filters.sort} onValueChange={(v) => setFilters({ sort: v as SortOrder })}>
              <SelectTrigger className="h-7 w-36 rounded-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="relevant">{t.hub.filters.sortRelevant}</SelectItem>
                <SelectItem value="makes">{t.hub.filters.sortMakes}</SelectItem>
                <SelectItem value="popular">{t.hub.filters.sortPopular}</SelectItem>
                <SelectItem value="newest">{t.hub.filters.sortNewest}</SelectItem>
              </SelectContent>
            </Select>

            {page?.fromCache && (
              <span className="ml-auto rounded-md bg-muted px-2 py-0.5 text-2xs text-muted-foreground">
                {t.hub.badges.cacheHit}
              </span>
            )}
          </div>
        )}

        <ScrollArea className="min-h-0 flex-1">
          <div className="p-6 pb-24">
            {tab === "explore" ? (
              !searchError && ((!tokenReady && inDesktopApp()) || (tokenStatus.configured && (page === null || (loading && page.items.length === 0)))) ? (
                <motion.div {...tabPanelTransition} className="flex min-h-[55dvh] items-center justify-center">
                  <BrixellLogoLoader size={64} label={t.hub.loading} />
                </motion.div>
              ) : !tokenStatus.configured ? (
                <div className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-2xl border border-dashed border-border-strong bg-card p-8 text-center">
                  <Compass className="size-8 text-muted-foreground" />
                  <h2 className="text-base font-semibold">{t.hub.catalogUnavailableTitle}</h2>
                  <p className="text-sm text-muted-foreground">{t.hub.catalogUnavailableHint}</p>
                </div>
              ) : searchError ? (
                <div className="rounded-2xl border border-destructive/30 bg-destructive/8 p-5 text-sm text-destructive">
                  <p className="font-medium">{errorMessage(searchError)}</p>
                </div>
              ) : page && page.items.length === 0 && !page.hasMore ? (
                <p className="rounded-2xl border border-dashed border-border-strong px-6 py-12 text-center text-sm text-muted-foreground">
                  {t.hub.emptySearch}
                </p>
              ) : (
                <div ref={gridHostRef}>
                  {(() => {
                    const items = page?.items ?? [];
                    const canVirtualize = viewport.width > 0 && viewport.height > 0 && items.length > 0;
                    const cols = canVirtualize ? Math.max(1, Math.floor((viewport.width + GRID_GAP) / (MIN_CARD_WIDTH + GRID_GAP))) : 1;
                    const cardWidth = canVirtualize ? (viewport.width - GRID_GAP * (cols - 1)) / cols : 0;
                    const cardHeight = canVirtualize ? Math.ceil(cardWidth * 0.75) + 106 : undefined;
                    const rowStride = canVirtualize && cardHeight ? cardHeight + GRID_GAP : 0;
                    const totalRows = canVirtualize ? Math.ceil(items.length / cols) : 0;
                    const totalHeight = canVirtualize ? Math.max(0, totalRows * rowStride - GRID_GAP) : undefined;
                    const startRow = canVirtualize ? Math.max(0, Math.floor(viewport.scrollTop / rowStride) - OVERSCAN_ROWS) : 0;
                    const visibleRows = canVirtualize ? Math.ceil(viewport.height / rowStride) + OVERSCAN_ROWS * 2 + 1 : 0;
                    const endRow = canVirtualize ? Math.min(totalRows, startRow + visibleRows) : 0;
                    const visibleItems = canVirtualize ? items.slice(startRow * cols, endRow * cols) : items;

                    return (
                      <div style={canVirtualize ? { height: totalHeight, position: "relative" } : undefined}>
                        <div
                          className={canVirtualize ? undefined : "grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3"}
                          style={
                            canVirtualize
                              ? {
                                  transform: `translateY(${startRow * rowStride}px)`,
                                  display: "grid",
                                  gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                                  gap: GRID_GAP,
                                }
                              : undefined
                          }
                        >
                          {visibleItems.map((item) => (
                            <ModelCard
                              key={item.id}
                              summary={item}
                              height={cardHeight}
                              selected={selectedId === item.id}
                              batchSelected={batchSet.has(item.id)}
                              inQueue={queueIds.has(item.id)}
                              onOpen={handleOpen}
                              onToggleBatch={toggleBatch}
                              onToggleFavorite={handleFavorite}
                              onToggleQueue={handleQueue}
                            />
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                  {page?.hasMore && (
                    <div ref={sentinelRef} className="mt-5 flex justify-center py-2">
                      {loading ? (
                        <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                          <Loader2 className="size-4 animate-spin text-primary" />
                          {t.hub.loading}
                        </span>
                      ) : (
                        <Button variant="outline" size="sm" onClick={() => void runSearch(page.page + 1)}>
                          {t.hub.loadMore}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )
            ) : (
              <LibraryView queueOnly={tab === "queue"} />
            )}
          </div>
        </ScrollArea>
      </div>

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
