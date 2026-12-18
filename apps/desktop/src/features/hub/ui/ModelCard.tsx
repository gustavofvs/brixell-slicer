import { BookmarkCheck, Box, Check, Hammer, Heart, Layers, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { inDesktopApp } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { hubApi } from "../api";
import type { CatalogSummary } from "../types";

export function HubThumbnail({ thingId, url, alt }: { thingId: number; url: string; alt: string }) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!inDesktopApp() || !url) return;
    let live = true;
    void hubApi.thumbnailUrl(thingId, url).then((resolved) => {
      if (live) setSrc(resolved);
    });
    return () => {
      live = false;
    };
  }, [thingId, url]);

  if (!src) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-muted/60 text-muted-foreground">
        <Box className="size-7 opacity-40" />
      </div>
    );
  }

  return <img src={src} alt={alt} draggable={false} className="h-full w-full object-cover" />;
}

interface ModelCardProps {
  summary: CatalogSummary;
  selected: boolean;
  batchSelected: boolean;
  inQueue: boolean;
  onOpen: () => void;
  onToggleBatch: () => void;
  onToggleFavorite: () => void;
  onToggleQueue: () => void;
}

export function ModelCard({
  summary,
  selected,
  batchSelected,
  inQueue,
  onOpen,
  onToggleBatch,
  onToggleFavorite,
  onToggleQueue,
}: ModelCardProps) {
  return (
    <article
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-2xl border bg-card shadow-card transition-[border-color,box-shadow] duration-150",
        selected ? "border-primary ring-2 ring-primary/25" : "border-border hover:border-border-strong",
      )}
    >
      <div className="relative aspect-[4/3] w-full overflow-hidden border-b border-border bg-muted/40">
        <button
          type="button"
          onClick={onOpen}
          className="block h-full w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          aria-label={summary.title}
        >
          <HubThumbnail thingId={summary.id} url={summary.thumbnailUrl} alt={summary.title} />
        </button>

        <button
          type="button"
          onClick={onToggleBatch}
          aria-pressed={batchSelected}
          aria-label={`${t.toolbar.select}: ${summary.title}`}
          className={cn(
            "absolute top-2.5 left-2.5 flex size-6 items-center justify-center rounded-md border text-xs transition-[opacity,background-color,border-color] duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring",
            batchSelected
              ? "border-primary bg-primary text-primary-foreground opacity-100"
              : "border-border-strong bg-card/85 text-transparent opacity-0 backdrop-blur-sm group-hover:opacity-100 focus-visible:opacity-100",
          )}
        >
          <Check className="size-3.5" />
        </button>

        <div className="absolute top-2.5 right-2.5 flex items-center gap-1">
          <Hint label={t.hub.detail.favorite}>
            <Button
              variant="secondary"
              size="icon-xs"
              aria-label={t.hub.detail.favorite}
              aria-pressed={summary.isFavorite}
              onClick={onToggleFavorite}
              className="bg-card/85 backdrop-blur-sm"
            >
              <Heart className={cn("size-3.5", summary.isFavorite && "fill-destructive text-destructive")} />
            </Button>
          </Hint>
          <Hint label={t.hub.detail.queue}>
            <Button
              variant="secondary"
              size="icon-xs"
              aria-label={t.hub.detail.queue}
              aria-pressed={inQueue}
              onClick={onToggleQueue}
              className="bg-card/85 backdrop-blur-sm"
            >
              <BookmarkCheck className={cn("size-3.5", inQueue && "text-primary")} />
            </Button>
          </Hint>
        </div>
      </div>

      <button
        type="button"
        onClick={onOpen}
        className="flex flex-1 flex-col gap-2 p-3 text-left outline-none focus-visible:bg-accent/40"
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
}
