import { BookmarkCheck, Compass, Hammer, Library, Loader2, Search, ShieldCheck, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { t } from "@/i18n/pt-BR";
import { errorMessage } from "../../slicer/errors";
import { useHub, type HubTab } from "../HubContext";
import type { PartCountFilter, SortOrder } from "../types";
import { BatchDock } from "./BatchDock";
import { LibraryView } from "./LibraryView";
import { ModelCard } from "./ModelCard";
import { ModelDetailPane } from "./ModelDetailPane";

export function HubScreen() {
  const {
    tokenStatus,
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
  const sentinelRef = useRef<HTMLDivElement | null>(null);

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

  const queueIds = new Set(library.savedThings.filter((s) => s.inPrintQueue).map((s) => s.summary.id));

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
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_390px] max-[1020px]:grid-cols-1">
      <div className="flex min-h-0 flex-col">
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
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={term}
                  onChange={(e) => setTerm(e.target.value)}
                  placeholder={t.hub.searchPlaceholder}
                  className="pl-8"
                />
              </div>
              <Button type="submit" size="sm" disabled={loading || !tokenStatus.configured}>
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
              onClick={() => setFilters({ hasMakes: !filters.hasMakes })}
            >
              <Hammer className="size-3.5" />
              {t.hub.filters.hasMakes}
            </Button>
            <Button
              size="xs"
              variant={filters.commercialOnly ? "default" : "outline"}
              onClick={() => setFilters({ commercialOnly: !filters.commercialOnly, personalOnly: false })}
            >
              <ShieldCheck className="size-3.5" />
              {t.hub.filters.commercialOnly}
            </Button>
            <Button
              size="xs"
              variant={filters.noSupportsOnly ? "default" : "outline"}
              onClick={() => setFilters({ noSupportsOnly: !filters.noSupportsOnly })}
            >
              <Sparkles className="size-3.5" />
              {t.hub.filters.noSupports}
            </Button>

            <Select value={filters.partCount} onValueChange={(v) => setFilters({ partCount: v as PartCountFilter })}>
              <SelectTrigger className="h-7 w-36 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">{t.hub.filters.partsAll}</SelectItem>
                <SelectItem value="single">{t.hub.filters.partsSingle}</SelectItem>
                <SelectItem value="multi">{t.hub.filters.partsMulti}</SelectItem>
              </SelectContent>
            </Select>

            <Select value={filters.sort} onValueChange={(v) => setFilters({ sort: v as SortOrder })}>
              <SelectTrigger className="h-7 w-36 text-xs">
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
              !tokenStatus.configured ? (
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
                <>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3">
                    {(page?.items ?? []).map((item) => (
                      <ModelCard
                        key={item.id}
                        summary={item}
                        selected={selectedId === item.id}
                        batchSelected={batchIds.includes(item.id)}
                        inQueue={queueIds.has(item.id)}
                        onOpen={() => void openModel(item.id)}
                        onToggleBatch={() => toggleBatch(item.id)}
                        onToggleFavorite={() => void toggleFavorite(item)}
                        onToggleQueue={() => void toggleQueue(item)}
                      />
                    ))}
                  </div>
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
                </>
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
