import { BadgeDollarSign, Bookmark, Box, Check, Files, HardDrive, Heart, Loader2, Printer } from "lucide-react";
import { memo, useEffect, useState } from "react";
import { Hint } from "@/components/ui/tooltip";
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
      className={cn("h-full w-full object-cover", className)}
    />
  );
}

/** Buttons over a photo keep their own dark backing, so they read on white and on black pictures. */
export const overPhoto =
  "inline-flex items-center justify-center gap-1.5 rounded-full bg-black/45 text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.18),0_4px_14px_-4px_rgb(0_0_0/0.5)] backdrop-blur-md transition-[background-color,opacity,transform] duration-150 outline-none hover:bg-black/65 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-95";
const reveal = "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100";
const conceal = "transition-opacity duration-150 group-hover:opacity-0 group-focus-within:opacity-0";

/** Height of the two text lines under the photo; the virtual grid needs it. */
export const CARD_TEXT_HEIGHT = 56;

const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });

interface ModelCardProps {
  summary: CatalogSummary;
  selected?: boolean;
  batchSelected?: boolean;
  inQueue: boolean;
  importing?: boolean;
  onOpen: (id: number) => void;
  /** Without it the card has no selection box (home screen). */
  onToggleBatch?: (id: number) => void;
  onToggleFavorite: (summary: CatalogSummary) => void;
  onToggleQueue: (summary: CatalogSummary) => void;
  onImport: (summary: CatalogSummary) => void;
}

/** A model in a gallery: the photo is the card, the facts sit under it. */
export const ModelCard = memo(function ModelCard({
  summary,
  selected = false,
  batchSelected = false,
  inQueue,
  importing = false,
  onOpen,
  onToggleBatch,
  onToggleFavorite,
  onToggleQueue,
  onImport,
}: ModelCardProps) {
  const favoriteLabel = summary.isFavorite ? t.hub.card.unfavorite : t.hub.card.favorite;
  const queueLabel = inQueue ? t.hub.card.unqueue : t.hub.card.queue;
  // One file goes straight to the plate; with more, the person picks which ones.
  const single = summary.fileCount <= 1;
  const actionLabel = single ? t.home.stripOpenOnPlate : t.hub.card.chooseFiles(summary.fileCount);
  return (
    <article className="group relative min-w-0">
      <div className="relative aspect-[4/3] overflow-hidden rounded-[24px] bg-muted shadow-[0_18px_40px_-24px_rgb(0_0_0/0.55)] transition-shadow duration-300 group-hover:shadow-[0_26px_50px_-22px_rgb(0_0_0/0.6)]">
        <button type="button" tabIndex={-1} aria-hidden="true" onClick={() => onOpen(summary.id)} className="block size-full">
          <HubThumbnail
            thingId={summary.id}
            url={summary.thumbnailUrl}
            alt=""
            className="transition-transform duration-300 ease-out group-hover:scale-[1.04]"
          />
        </button>
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-0 rounded-[24px] border transition-colors duration-150",
            selected || batchSelected ? "border-2 border-primary" : "border-white/[0.07] group-hover:border-foreground/25",
          )}
        />

        {onToggleBatch && (
          <button
            type="button"
            onClick={() => onToggleBatch(summary.id)}
            aria-pressed={batchSelected}
            aria-label={`${t.toolbar.select}: ${summary.title}`}
            className={cn(overPhoto, "absolute top-2 left-2 size-7", batchSelected ? "bg-primary hover:bg-primary-hover" : reveal)}
          >
            {batchSelected ? <Check className="size-4" /> : <span className="size-3.5 rounded-[4px] border-[1.5px] border-current" />}
          </button>
        )}

        {/* At rest only the marks that are on, packed to the corner; the buttons take their place on hover or focus. */}
        <div aria-hidden="true" className={cn("pointer-events-none absolute top-2 right-2 flex gap-1.5", conceal)}>
          {summary.isFavorite && (
            <span className={cn(overPhoto, "size-7")}>
              <Heart className="size-4 fill-current" />
            </span>
          )}
          {inQueue && (
            <span className={cn(overPhoto, "size-7")}>
              <Bookmark className="size-4 fill-current" />
            </span>
          )}
        </div>
        <div className={cn("absolute top-2 right-2 flex gap-1.5 transition-opacity duration-150", reveal)}>
          <Hint label={favoriteLabel}>
            <button
              type="button"
              aria-label={`${favoriteLabel}: ${summary.title}`}
              aria-pressed={summary.isFavorite}
              onClick={() => onToggleFavorite(summary)}
              className={cn(overPhoto, "size-7")}
            >
              <Heart className={cn("size-4", summary.isFavorite && "fill-current")} />
            </button>
          </Hint>
          <Hint label={queueLabel}>
            <button
              type="button"
              aria-label={`${queueLabel}: ${summary.title}`}
              aria-pressed={inQueue}
              onClick={() => onToggleQueue(summary)}
              className={cn(overPhoto, "size-7")}
            >
              <Bookmark className={cn("size-4", inQueue && "fill-current")} />
            </button>
          </Hint>
        </div>

        <button
          type="button"
          disabled={importing}
          onClick={() => (single ? onImport(summary) : onOpen(summary.id))}
          aria-label={`${actionLabel}: ${summary.title}`}
          className={cn(overPhoto, "absolute right-2.5 bottom-2.5 h-8 px-3.5 text-xs font-medium", !importing && reveal)}
        >
          {importing ? <Loader2 className="size-3.5 animate-spin" /> : single ? <Box className="size-3.5" /> : <Files className="size-3.5" />}
          {actionLabel}
        </button>
      </div>

      <button type="button" onClick={() => onOpen(summary.id)} style={{ height: CARD_TEXT_HEIGHT }} className="block w-full rounded-lg pt-2.5 text-left">
        <h3 className="truncate text-sm font-medium tracking-[-0.01em]" title={summary.title}>
          {summary.title}
        </h3>
        <span className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
          <span className="min-w-0 flex-1 truncate">{summary.creator}</span>
          {summary.license.commercialAllowed && (
            <span title={t.hub.card.commercial}>
              <BadgeDollarSign aria-label={t.hub.card.commercial} className="size-3.5" />
            </span>
          )}
          {summary.isCachedOffline && (
            <span title={t.hub.card.offline}>
              <HardDrive aria-label={t.hub.card.offline} className="size-3.5" />
            </span>
          )}
          {summary.makeCount > 0 && (
            <span className="inline-flex items-center gap-1" title={t.hub.card.makes(summary.makeCount)}>
              <Printer aria-hidden="true" className="size-3.5" />
              <span className="sr-only">{t.hub.card.makes(summary.makeCount)}</span>
              <span aria-hidden="true">{compact.format(summary.makeCount)}</span>
            </span>
          )}
        </span>
      </button>
    </article>
  );
});

/** Same shape as a card while its page loads. */
export function ModelCardSkeleton() {
  return (
    <div aria-hidden="true" className="animate-pulse">
      <div className="aspect-[4/3] rounded-[24px] bg-muted" />
      <div style={{ height: CARD_TEXT_HEIGHT }} className="flex flex-col gap-2 pt-3">
        <span className="h-3.5 w-3/4 rounded-md bg-muted" />
        <span className="h-3 w-1/2 rounded-md bg-muted" />
      </div>
    </div>
  );
}
