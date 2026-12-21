import { BookmarkCheck, Box, ChevronRight, Compass, Flame, Loader2 } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n/pt-BR";
import { BRIXELL_EASE } from "@/lib/motion";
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
    <section aria-label={t.hub.title} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="relative inline-flex items-center gap-0.5 rounded-full border border-border/80 bg-muted/55 p-1">
          <StripTab
            active={mode === "queue"}
            onClick={() => setUserMode("queue")}
            icon={BookmarkCheck}
            label={t.home.stripQueueTab}
            count={queueItems.length}
          />
          <StripTab
            active={mode === "trending"}
            onClick={() => setUserMode("trending")}
            icon={Flame}
            label={t.home.stripTrendingTab}
          />
        </div>

        <Button
          variant="ghost"
          size="xs"
          className="rounded-full text-muted-foreground hover:text-foreground"
          onClick={() => openInHub(mode === "queue" ? "queue" : "explore")}
        >
          {t.home.stripSeeAll}
          <ChevronRight className="size-3.5" />
        </Button>
      </div>

      {mode === "queue" && items.length === 0 ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-dashed border-border-strong/75 bg-card/45 px-5 py-6 text-sm text-muted-foreground">
          <span>{t.home.stripQueueEmpty}</span>
          <Button variant="outline" size="xs" className="shrink-0 rounded-full" onClick={() => openInHub("explore")}>
            <Compass className="size-3.5" />
            Ver catálogo
          </Button>
        </div>
      ) : mode === "trending" && (!desktop || !tokenStatus.configured || (trendingError && items.length === 0)) ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-dashed border-border-strong/75 bg-card/45 px-5 py-6 text-sm text-muted-foreground">
          <span>{t.home.stripTrendingUnavailable}</span>
          <Button variant="outline" size="xs" className="shrink-0 rounded-full" onClick={() => openInHub("library")}>
            {t.home.stripOpenLibrary}
          </Button>
        </div>
      ) : mode === "trending" && trending === null ? (
        <div className="grid grid-cols-3 gap-3.5 max-[760px]:grid-cols-2 max-[520px]:grid-cols-1">
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="h-52 animate-pulse rounded-2xl border border-border bg-card/55" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-3.5 max-[760px]:grid-cols-2 max-[520px]:grid-cols-1">
          {items.map((item, idx) => {
            const busy = busyId === item.id;
            return (
              <motion.article
                key={`${mode}-${item.id}`}
                initial={{ opacity: 0, y: 10, scale: 0.985 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ delay: idx * 0.045, duration: 0.28, ease: BRIXELL_EASE }}
                whileHover={{ y: -3 }}
                className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-card transition-[border-color,box-shadow] duration-200 hover:border-border-strong hover:shadow-pop"
              >
                <button
                  type="button"
                  onClick={() => openInHub(mode === "queue" ? "queue" : "explore", item.id)}
                  className="relative block aspect-[16/10] w-full overflow-hidden border-b border-border/80 bg-muted/35 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <HubThumbnail
                    thingId={item.id}
                    url={item.thumbnailUrl}
                    alt={item.title}
                    className="transition-transform duration-300 ease-out group-hover:scale-[1.05]"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-black/25 to-transparent opacity-0 transition-opacity duration-200 group-hover:opacity-100"
                  />
                </button>
                <div className="flex flex-1 flex-col gap-2.5 p-3">
                  <button
                    type="button"
                    onClick={() => openInHub(mode === "queue" ? "queue" : "explore", item.id)}
                    className="text-left outline-none focus-visible:text-primary"
                  >
                    <p className="truncate text-sm font-medium tracking-tight">{item.title}</p>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground tabular-nums">
                      {item.creator} · {t.hub.badges.makes(item.makeCount)}
                    </p>
                  </button>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void handleDirectImport(item)}
                    className="mt-auto w-full rounded-full border-border-strong/80 hover:border-primary/50 hover:bg-primary/8 hover:text-foreground"
                  >
                    {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Box className="size-3.5" />}
                    {t.home.stripOpenOnPlate}
                  </Button>
                </div>
              </motion.article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function StripTab({
  active,
  onClick,
  icon: Icon,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof Flame;
  label: string;
  count?: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "relative inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ring",
        active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {active && (
        <motion.span
          layoutId="home-strip-tab"
          transition={{ type: "spring", stiffness: 460, damping: 34 }}
          className="absolute inset-0 rounded-full border border-border/80 bg-card shadow-card"
        />
      )}
      <Icon className={cn("relative size-3.5", active && "text-primary")} />
      <span className="relative">{label}</span>
      {count !== undefined && count > 0 && (
        <span className="relative rounded-full bg-primary/15 px-1.5 text-2xs font-semibold text-primary tabular-nums">{count}</span>
      )}
    </button>
  );
}
