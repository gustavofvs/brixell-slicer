import { Check, Heart } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ByButton, GalleryCard, PartPicture } from "@/components/ui/gallery-card";
import { t } from "@/i18n";
import { setupPicture } from "@/lib/shelf";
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
  /** The printer in use. */
  machine: string | null;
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

/** The three numbers people compare first, in one line. */
export function Facts({ view, defs }: { view: SharedView; defs: readonly SettingDef[] }) {
  const facts: [string, string][] = [
    [t.community.layer, valueOf("layer_height", view.summary.layer_height, defs)],
    [t.community.walls, valueOf("wall_loops", view.summary.wall_loops, defs)],
    [t.community.infill, valueOf("sparse_infill_density", view.summary.sparse_infill_density, defs)],
  ];
  return (
    <dl className="contents">
      {facts.map(([label, value]) => (
        <div key={label} className="flex gap-1">
          <dt>{label}</dt>
          <dd className="font-medium text-foreground tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SetupCard({ item, defs, machine, onOpen, onLike, onAuthor }: CardProps) {
  const { setup } = item;
  const by = t.community.by(item.author);
  return (
    <GalleryCard
      name={setup.name}
      onOpen={onOpen}
      picture={<PartPicture picture={setupPicture(item, item.id)} />}
      by={
        <>
          {onAuthor ? <ByButton onClick={onAuthor}>{by}</ByButton> : by}
          {/* The printer only when it is not the one in use. */}
          {setup.printer !== machine && <span className="block truncate">{printerName(setup.printer)}</span>}
        </>
      }
      description={setup.description}
      action={<LikeButton item={item} onLike={onLike} className="-mt-1 -mr-2" />}
    >
      {item.material && <span className="font-medium text-foreground">{item.material}</span>}
      <Facts view={item} defs={defs} />
      {item.prints > 0 && <Uses item={item} />}
      {item.reports > 0 && <span className="text-destructive">{t.community.reports(item.reports)}</span>}
      {item.hidden && <span>{t.community.hidden}</span>}
      {item.installed && (
        <span className="flex items-center gap-1 text-success">
          <Check className="size-3.5" />
          {t.community.installed}
        </span>
      )}
    </GalleryCard>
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
