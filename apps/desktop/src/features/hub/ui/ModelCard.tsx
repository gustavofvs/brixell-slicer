import { BookmarkCheck, Box, Check, Hammer, Heart, Layers, ShieldCheck } from "lucide-react";
import { memo, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n/pt-BR";
import { inDesktopApp } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { hubApi } from "../api";
import type { CatalogSummary } from "../types";

export function HubThumbnail({ thingId, url, alt, className }: { thingId: number; url: string; alt: string; className?: string }) {
  const key = `${thingId}:${url}`;
  const [state, setState] = useState<{ key: string; src: string | null; failed: boolean }>({ key, src: null, failed: false });
  const desktop = inDesktopApp();

  useEffect(() => {
    if (!desktop || !url) return;
    let live = true;
    const controller = new AbortController();
    void hubApi.thumbnailUrl(thingId, url, controller.signal).then((resolved) => {
      if (!live) return;
      if (resolved) setState({ key, src: resolved, failed: false });
      else setState({ key, src: null, failed: true });
    });
    return () => {
      live = false;
      controller.abort();
    };
  }, [desktop, key, thingId, url]);

  const active = state.key === key ? state : { key, src: null, failed: false };
  const isLoading = desktop && Boolean(url) && !active.src && !active.failed;

  if (isLoading) {
    return <div aria-hidden="true" className="h-full w-full animate-pulse bg-muted/65" />;
  }

  if (!active.src) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-muted/60 text-muted-foreground">
        <Box className="size-7 opacity-40" />
      </div>
    );
  }

  return (
    <img
      src={active.src}
      alt={alt}
      decoding="async"
      loading="lazy"
      draggable={false}
      onError={() => setState({ key, src: null, failed: true })}
      className={cn("h-full w-full object-cover transition-opacity duration-200", className)}
    />
  );
}

interface ModelCardProps {
  summary: CatalogSummary;
  selected: boolean;
  batchSelected: boolean;
  inQueue: boolean;
  height?: number;
  onOpen: (id: number) => void;
  onToggleBatch: (id: number) => void;
  onToggleFavorite: (summary: CatalogSummary) => void;
  onToggleQueue: (summary: CatalogSummary) => void;
}

export const ModelCard = memo(function ModelCard({
  summary,
  selected,
  batchSelected,
  inQueue,
  height,
  onOpen,
  onToggleBatch,
  onToggleFavorite,
  onToggleQueue,
}: ModelCardProps) {
  return (
    <article
      style={height ? { height } : undefined}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-2xl border bg-card shadow-card transition-[border-color] duration-150",
        selected ? "border-primary ring-2 ring-primary/25" : "border-border hover:border-border-strong",
      )}
    >
      <div className="relative aspect-[4/3] w-full shrink-0 overflow-hidden border-b border-border bg-muted/40">
        <button
          type="button"
          onClick={() => onOpen(summary.id)}
          className="block h-full w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          aria-label={summary.title}
        >
          <HubThumbnail thingId={summary.id} url={summary.thumbnailUrl} alt={summary.title} />
        </button>

        <button
          type="button"
          onClick={() => onToggleBatch(summary.id)}
          aria-pressed={batchSelected}
          aria-label={`${t.toolbar.select}: ${summary.title}`}
          className={cn(
            "absolute top-2.5 left-2.5 flex size-6 items-center justify-center rounded-md border text-xs transition-[opacity,background-color,border-color] duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring",
            batchSelected
              ? "border-primary bg-primary text-primary-foreground opacity-100"
              : "border-border-strong bg-card/95 text-transparent opacity-0 shadow-xs group-hover:opacity-100 focus-visible:opacity-100",
          )}
        >
          <Check className="size-3.5" />
        </button>

        <div className="absolute top-2.5 right-2.5 flex items-center gap-1">
          <Button
            variant="secondary"
            size="icon-xs"
            title={t.hub.detail.favorite}
            aria-label={t.hub.detail.favorite}
            aria-pressed={summary.isFavorite}
            onClick={() => onToggleFavorite(summary)}
            className="border border-border/80 bg-card/95 shadow-xs"
          >
            <Heart className={cn("size-3.5", summary.isFavorite && "fill-destructive text-destructive")} />
          </Button>
          <Button
            variant="secondary"
            size="icon-xs"
            title={t.hub.detail.queue}
            aria-label={t.hub.detail.queue}
            aria-pressed={inQueue}
            onClick={() => onToggleQueue(summary)}
            className="border border-border/80 bg-card/95 shadow-xs"
          >
            <BookmarkCheck className={cn("size-3.5", inQueue && "text-primary")} />
          </Button>
        </div>
      </div>

      <button
        type="button"
        onClick={() => onOpen(summary.id)}
        className="flex min-h-0 flex-1 flex-col gap-2 p-3 text-left outline-none focus-visible:bg-accent/40"
      >
        <div className="min-w-0">
          <h3 className="line-clamp-1 text-sm font-semibold text-foreground">{summary.title}</h3>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{summary.creator}</p>
        </div>

        <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-1 text-2xs text-muted-foreground tabular-nums">
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5">
            <Hammer className="size-3" />
            {summary.makeCount}
          </span>
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5">
            <Layers className="size-3" />
            {t.hub.badges.files(summary.fileCount)}
          </span>
          {summary.license.commercialAllowed && (
            <span className="inline-flex items-center gap-1 rounded-md bg-success/12 px-1.5 py-0.5 font-medium text-success">
              <ShieldCheck className="size-3" />
              {t.hub.badges.commercial}
            </span>
          )}
          {summary.isCachedOffline && (
            <span className="rounded-md bg-primary/12 px-1.5 py-0.5 font-medium text-primary">
              {t.hub.badges.offline}
            </span>
          )}
        </div>
      </button>
    </article>
  );
});
