import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { t } from "@/i18n/pt-BR";
import { inDesktopApp } from "@/lib/tauri";
import { useSlicer } from "../../slicer/SlicerContext";
import { hubApi } from "../api";
import { useHub } from "../HubContext";
import type { CatalogSummary } from "../types";
import { ModelCard, ModelCardSkeleton } from "./ModelCard";

/** One row on a common window. */
const STRIP_COUNT = 5;

let cachedTrending: CatalogSummary[] | null = null;

export function resetHomeTrendingCache() {
  cachedTrending = null;
}

export function HomeCatalogStrip() {
  const { dispatch } = useSlicer();
  const { tokenStatus, library, openModel, setTab, quickImportThing, toggleFavorite, toggleQueue } = useHub();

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

  const items = (mode === "queue" ? queueItems : (trending ?? [])).slice(0, STRIP_COUNT);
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

  const openItem = (id: number) => openInHub(mode === "queue" ? "queue" : "explore", id);
  const queued = new Set(queueItems.map((q) => q.id));
  const favorites = new Set(library.savedThings.filter((s) => s.isFavorite).map((s) => s.summary.id));

  return (
    <section aria-label={t.hub.title}>
      <div className="flex h-8 items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <h2 className="font-display text-2xl font-semibold tracking-[-0.03em]">{t.nav.hub}</h2>
          <Tabs value={mode} onValueChange={(v) => setUserMode(v as "queue" | "trending")}>
            <TabsList aria-label={t.hub.title}>
              <TabsTrigger aria-controls={undefined} value="trending">{t.home.stripTrendingTab}</TabsTrigger>
              <TabsTrigger aria-controls={undefined} value="queue">
                {t.home.stripQueueTab}
                {queueItems.length > 0 && <span className="text-xs text-muted-foreground tabular-nums">{queueItems.length}</span>}
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        <Button variant="ghost" size="sm" onClick={() => openInHub(mode === "queue" ? "queue" : "explore")}>
          {t.home.stripSeeAll}
        </Button>
      </div>

      <div className="mt-3">
        {mode === "queue" && items.length === 0 ? (
          <StripNote text={t.home.stripQueueEmpty} action={t.home.exploreModels} onAction={() => openInHub("explore")} />
        ) : mode === "trending" && (!desktop || !tokenStatus.configured || (trendingError && items.length === 0)) ? (
          <StripNote text={t.home.stripTrendingUnavailable} action={t.home.stripOpenLibrary} onAction={() => openInHub("library")} />
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(max(188px,(100%-64px)/5),1fr))] gap-x-4 gap-y-5">
            {mode === "trending" && trending === null
              ? Array.from({ length: STRIP_COUNT }, (_, i) => <ModelCardSkeleton key={i} />)
              : items.map((item) => (
                  <ModelCard
                    key={item.id}
                    summary={{ ...item, isFavorite: favorites.has(item.id) }}
                    inQueue={queued.has(item.id)}
                    importing={busyId === item.id}
                    onOpen={openItem}
                    onToggleFavorite={(s) => void toggleFavorite(s)}
                    onToggleQueue={(s) => void toggleQueue(s)}
                    onImport={(s) => void handleDirectImport(s)}
                  />
                ))}
          </div>
        )}
      </div>
    </section>
  );
}

function StripNote({ text, action, onAction }: { text: string; action: string; onAction: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
      <span>{text}</span>
      <Button variant="outline" size="sm" onClick={onAction}>
        {action}
      </Button>
    </div>
  );
}
