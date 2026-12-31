import type { ReactNode } from "react";
import { wallOf, type Picture } from "@/lib/shelf";
import { cn } from "@/lib/utils";

export const GALLERY = "grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-x-5 gap-y-9";

interface GalleryCardProps {
  name: string;
  onOpen: () => void;
  /** Fills the frame on top; decorative, the words below say it all. */
  picture: ReactNode;
  /** Who made it, under the name. */
  by?: ReactNode;
  description: string;
  /** Beside the name: the one thing to do without opening it. */
  action?: ReactNode;
  /** The quiet line at the end. */
  children?: ReactNode;
  className?: string;
}

/**
 * Something to choose from a shelf: a picture first, then its words straight on the page.
 * The whole card opens it; `action` and buttons in `by` stay on top.
 */
export function GalleryCard({ name, onOpen, picture, by, description, action, children, className }: GalleryCardProps) {
  return (
    <article className={cn("group relative flex min-w-0 flex-col", className)}>
      <div aria-hidden="true" className="relative aspect-[8/5] overflow-hidden rounded-2xl bg-card">
        {picture}
      </div>
      <div className="mt-3.5 flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-lg leading-snug font-medium tracking-[-0.015em]">
            <button
              type="button"
              onClick={onOpen}
              title={name}
              className="line-clamp-2 text-left break-words outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:outline-2 focus-visible:after:outline-offset-4 focus-visible:after:outline-ring"
            >
              {name}
            </button>
          </h3>
          {by && <div className="mt-0.5 truncate text-xs text-muted-foreground">{by}</div>}
        </div>
        {action && <div className="relative z-10 shrink-0">{action}</div>}
      </div>
      <p className="mt-1.5 line-clamp-2 text-sm text-pretty break-words text-muted-foreground">{description}</p>
      {children && <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">{children}</div>}
    </article>
  );
}

/** Opens the page of who made it, from inside a card. */
export function ByButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="relative z-10 max-w-full truncate rounded underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
    >
      {children}
    </button>
  );
}

/** Shelves waiting for what goes on them, in the size it will have. */
export function GallerySkeleton({ count, label }: { count: number; label: string }) {
  return (
    <div role="status" className={GALLERY}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="animate-pulse">
          <div className="aspect-[8/5] rounded-2xl bg-foreground/[0.05]" />
          <div className="mt-4 h-4 w-2/5 rounded-full bg-foreground/[0.05]" />
          <div className="mt-3 h-3 w-4/5 rounded-full bg-foreground/[0.05]" />
        </div>
      ))}
    </div>
  );
}

/** A printed part on a wall in the color of its plastic. */
export function PartPicture({ picture }: { picture: Picture }) {
  return (
    <div className="size-full" style={{ background: wallOf(picture.tint) }}>
      <img
        src={picture.url}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        className="size-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04] motion-reduce:transition-none"
      />
    </div>
  );
}
