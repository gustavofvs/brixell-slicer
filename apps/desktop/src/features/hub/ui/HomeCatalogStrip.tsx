import { BookmarkCheck, Box, ChevronRight, Compass, Flame, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n/pt-BR";
import { inDesktopApp } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { useSlicer } from "../../slicer/SlicerContext";
import { hubApi } from "../api";
import { useHub } from "../HubContext";
import type { CatalogSummary } from "../types";
import { HubThumbnail } from "./ModelCard";

let cachedTrending: CatalogSummary[] | null = null;

export function resetHomeTrendingCache() {
  cachedTrending = null;
}

export function HomeCatalogStrip() {
  const { dispatch } = useSlicer();
  const { tokenStatus, library, openModel, setTab, quickImportThing } = useHub();

  const queueItems = library.savedThings.filter((s) => s.inPrintQueue).map((s) => s.summary);
  const [userMode, setUserMode] = useState<"queue" | "trending" | null>(null);
  const mode = userMode ?? (queueItems.length > 0 ? "queue" : "trending");

  const [trending, setTrending] = useState<CatalogSummary[] | null>(() => cachedTrending);
  const [trendingError, setTrendingError] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const desktop = inDesktopApp();

  useEffect(() => {
    if (!desktop || mode !== "trending" || !tokenStatus.configured || cachedTrending !== null) return;
    let live = true;
    hubApi
      .popular(1, 6)
      .then((res) => {
        cachedTrending = res.items;
        if (live) {
          setTrending(res.items);
          setTrendingError(false);
        }
      })
      .catch(() => {
        if (live) setTrendingError(true);
      });
    return () => {
      live = false;
    };
  }, [desktop, mode, tokenStatus.configured]);

  const items = (mode === "queue" ? queueItems : trending ?? []).slice(0, 3);
  const openInHub = (targetTab: "queue" | "explore" | "library", thingId?: number) => {
    setTab(targetTab);
    dispatch({ type: "setView", view: "hub" });
    if (thingId !== undefined) void openModel(thingId);
  };

  const handleDirectImport = async (summary: CatalogSummary) => {
    setBusyId(summary.id);
    try {
      await quickImportThing(summary);
    } finally {
      setBusyId((curr) => (curr === summary.id ? null : curr));
    }
  };

  return (
    <section aria-label={t.hub.title} className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-1 rounded-xl bg-muted/70 p-1">
          <button
            type="button"
            onClick={() => setUserMode("queue")}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors",
              mode === "queue" ? "bg-card text-foreground shadow-card" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <BookmarkCheck className="size-3.5" />
            {t.home.stripQueueTab}
            {queueItems.length > 0 && (
              <span className="rounded-full bg-primary/15 px-1.5 text-2xs font-semibold text-primary tabular-nums">{queueItems.length}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setUserMode("trending")}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors",
              mode === "trending" ? "bg-card text-foreground shadow-card" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Flame className="size-3.5" />
            {t.home.stripTrendingTab}
          </button>
        </div>

        <Button variant="ghost" size="xs" onClick={() => openInHub(mode === "queue" ? "queue" : "explore")}>
          {t.home.stripSeeAll}
          <ChevronRight className="size-3.5" />
        </Button>
      </div>

      {mode === "queue" && items.length === 0 ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-dashed border-border-strong px-4 py-5 text-sm text-muted-foreground">
          <span>{t.home.stripQueueEmpty}</span>
          <Button variant="outline" size="xs" onClick={() => openInHub("explore")}>
            <Compass className="size-3.5" />
            {t.home.exploreModels}
          </Button>
        </div>
      ) : mode === "trending" && (!desktop || !tokenStatus.configured || (trendingError && items.length === 0)) ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-dashed border-border-strong px-4 py-5 text-sm text-muted-foreground">
          <span>{t.home.stripTrendingUnavailable}</span>
          <Button variant="outline" size="xs" onClick={() => openInHub("library")}>
            {t.home.stripOpenLibrary}
          </Button>
        </div>
      ) : mode === "trending" && trending === null ? (
        <div className="grid grid-cols-3 gap-3 max-[680px]:grid-cols-1">
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="h-44 animate-pulse rounded-2xl border border-border bg-card/60" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-3 max-[680px]:grid-cols-1">
          {items.map((item) => {
            const busy = busyId === item.id;
            return (
              <article key={item.id} className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-card">
                <button
                  type="button"
                  onClick={() => openInHub(mode === "queue" ? "queue" : "explore", item.id)}
                  className="block aspect-[16/10] w-full overflow-hidden border-b border-border bg-muted/40 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <HubThumbnail thingId={item.id} url={item.thumbnailUrl} alt={item.title} />
                </button>
                <div className="flex flex-1 flex-col gap-2 p-3">
                  <button
                    type="button"
                    onClick={() => openInHub(mode === "queue" ? "queue" : "explore", item.id)}
                    className="text-left outline-none focus-visible:text-primary"
                  >
                    <p className="truncate text-sm font-medium">{item.title}</p>
                    <p className="truncate text-xs text-muted-foreground tabular-nums">
                      {item.creator} · {t.hub.badges.makes(item.makeCount)}
                    </p>
                  </button>
                  <Button
                    size="xs"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void handleDirectImport(item)}
                    className="mt-auto w-full"
                  >
                    {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Box className="size-3.5" />}
                    {t.home.stripOpenOnPlate}
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
