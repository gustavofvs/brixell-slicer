import { Check, Heart } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import type { SettingDef } from "../slicer/types";
import type { SharedItem, SharedView } from "./api";
import { printerName, valueOf } from "./format";

/** The numbers that say most about a setup, as they print. */
export function Summary({ view, defs, className }: { view: SharedView; defs: readonly SettingDef[]; className?: string }) {
  const rows: [string, string][] = [
    [t.community.layer, valueOf("layer_height", view.summary.layer_height, defs)],
    [t.community.walls, valueOf("wall_loops", view.summary.wall_loops, defs)],
    [t.community.infill, valueOf("sparse_infill_density", view.summary.sparse_infill_density, defs)],
    [t.community.speed, valueOf("outer_wall_speed", view.summary.outer_wall_speed, defs)],
  ];
  if (view.nozzleTemp !== null) rows.push([t.community.nozzle, `${view.nozzleTemp} °C`]);
  if (view.bedTemp !== null) rows.push([t.community.bed, `${view.bedTemp} °C`]);
  return (
    <dl className={cn("grid grid-cols-3 gap-x-3 gap-y-2", className)}>
      {rows.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="truncate text-2xs text-muted-foreground">{label}</dt>
          <dd className="truncate text-sm font-medium tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

interface CardProps {
  item: SharedItem;
  defs: readonly SettingDef[];
  onOpen: () => void;
  onLike: () => void;
  /** Opens the page of who made it; left out on that page. */
  onAuthor?: () => void;
}

/** "12 impressões, 92% boas", or nothing before the first one. */
export function Uses({ item }: { item: SharedItem }) {
  if (item.prints === 0) return null;
  return (
    <span className="tabular-nums" title={t.community.byPeople(item.people)}>
      {t.community.uses(item.prints, item.approval ?? 0)}
    </span>
  );
}

export function SetupCard({ item, defs, onOpen, onLike, onAuthor }: CardProps) {
  const { setup } = item;
  return (
    <article className="group relative flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-card transition-colors duration-150 hover:border-foreground/20">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-medium tracking-tight">
            {/* The whole card opens the setup; the like button sits above it. */}
            <button type="button" onClick={onOpen} className="max-w-full truncate outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:outline-2 focus-visible:after:outline-ring">
              {setup.name}
            </button>
          </h2>
          <p className="truncate text-xs text-muted-foreground">
            {onAuthor ? (
              <button type="button" onClick={onAuthor} className="relative z-10 rounded underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                {t.community.by(item.author)}
              </button>
            ) : (
              t.community.by(item.author)
            )}{" "}
            · {printerName(setup.printer)}
          </p>
        </div>
        {item.material && <span className="shrink-0 rounded-full bg-foreground/[0.06] px-2.5 py-1 text-xs">{item.material}</span>}
      </div>
      <p className="line-clamp-2 min-h-10 text-sm break-words text-muted-foreground">{setup.description}</p>
      <Summary view={item} defs={defs} />
      <div className="mt-auto flex items-center gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
        <LikeButton item={item} onLike={onLike} className="relative z-10 -ml-2" />
        <Uses item={item} />
        <span className="ml-auto flex items-center gap-2">
          {item.reports > 0 && <span className="text-destructive">{t.community.reports(item.reports)}</span>}
          {item.hidden && <span>{t.community.hidden}</span>}
          {item.installed && (
            <span className="flex items-center gap-1 text-success">
              <Check className="size-3.5" />
              {t.community.installed}
            </span>
          )}
        </span>
      </div>
    </article>
  );
}

export function LikeButton({ item, onLike, className }: { item: SharedItem; onLike: () => void; className?: string }) {
  return (
    <Button
      size="sm"
      variant="ghost"
      aria-pressed={item.liked}
      aria-label={`${item.liked ? t.community.unlike : t.community.like}: ${item.setup.name}, ${t.community.likes(item.likes)}`}
      className={cn("rounded-full px-2.5 tabular-nums", className)}
      onClick={onLike}
    >
      <Heart className={cn("size-4", item.liked ? "text-destructive" : "opacity-50")} />
      {item.likes}
    </Button>
  );
}
