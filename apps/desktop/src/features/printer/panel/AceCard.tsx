import { Droplets, Layers3, Loader2, Tag, Thermometer, Wind } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n/pt-BR";
import { cn } from "@/lib/utils";
import type { AceUnit, PrinterAction } from "../cloudApi";
import { Card } from "./Card";
import { colorName, DRY_PRESETS, dryPresetFor, duration } from "./live";
import { Spool } from "./Spool";

type Act = (key: string, action: PrinterAction, done?: string) => Promise<boolean>;

const HUMID = 40;

function DryControl({ box, pending, act }: { box: AceUnit; pending: Record<string, boolean>; act: Act }) {
  const [open, setOpen] = useState(false);
  const key = `dry-${box.id}`;
  const drying = box.drying?.active ?? false;
  const suggested = dryPresetFor(box);

  if (drying && box.drying) {
    const left = box.drying.remainingMinutes ?? box.drying.durationMinutes;
    const share = box.drying.durationMinutes > 0 ? 1 - left / box.drying.durationMinutes : 0;
    return (
      <div className="flex flex-col gap-2 rounded-xl bg-orange-500/10 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-sm font-medium text-orange-800 dark:text-orange-200">
            <Wind className="size-4" />
            {t.panel.dryingOn(box.drying.targetTemp, duration(left))}
          </span>
          <Button size="xs" variant="ghost" disabled={!!pending[key]} onClick={() => void act(key, { kind: "stopDrying", boxId: box.id }, t.panel.dryStopped)}>
            {t.panel.dryStop}
          </Button>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-orange-500/15">
          <div className="h-full rounded-full bg-orange-500 transition-[width] duration-700" style={{ width: `${Math.min(100, Math.max(0, share * 100))}%` }} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between gap-2">
      <span className="flex items-center gap-1.5 text-sm">
        <Wind className="size-4 text-muted-foreground" />
        {t.panel.drying}
        <span className="text-muted-foreground">· {t.panel.dryingOff}</span>
      </span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button size="xs" variant="outline" disabled={!!pending[key]}>
            {pending[key] ? <Loader2 className="animate-spin" /> : null}
            {t.panel.dryStart}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-72 p-2" align="end">
          <p className="px-2 pt-1 pb-2 text-xs text-muted-foreground">{t.panel.dryHint}</p>
          <div className="flex flex-col">
            {DRY_PRESETS.map((p) => (
              <button
                key={p.material}
                type="button"
                className={cn(
                  "flex items-center justify-between rounded-lg px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none",
                  p === suggested && "font-medium",
                )}
                onClick={() => {
                  setOpen(false);
                  void act(key, { kind: "dry", boxId: box.id, temp: p.temp, minutes: p.minutes }, t.panel.drySent);
                }}
              >
                <span>{p.material}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {p.temp} °C · {duration(p.minutes)}
                </span>
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function Box({ box, count, printing, pending, act }: { box: AceUnit; count: number; printing: boolean; pending: Record<string, boolean>; act: Act }) {
  const humid = box.humidity !== null && box.humidity >= HUMID;
  const activeLocal = box.activeSlot !== null ? box.activeSlot - box.position * 4 : null;
  const retractKey = `retract-${box.id}`;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {count > 1 && <span className="text-sm font-medium">{t.panel.aceN(box.position + 1)}</span>}
        {box.temp !== null && (
          <span className="flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs" title={t.panel.boxTemp}>
            <Thermometer className="size-3 text-orange-500" />
            {Math.round(box.temp)} °C
          </span>
        )}
        {box.humidity !== null && (
          <span className={cn("flex items-center gap-1 rounded-full px-2 py-0.5 text-xs", humid ? "bg-amber-500/15 text-amber-800 dark:text-amber-200" : "bg-muted")} title={t.panel.humidity}>
            <Droplets className={cn("size-3", humid ? "" : "text-sky-500")} />
            {Math.round(box.humidity)}%
          </span>
        )}
        {activeLocal !== null && !printing && (
          <Button className="ml-auto" size="xs" variant="ghost" disabled={!!pending[retractKey]} onClick={() => void act(retractKey, { kind: "retract", boxId: box.id }, t.panel.retractSent)}>
            {t.panel.retract}
          </Button>
        )}
      </div>

      <ul className="grid grid-cols-4 gap-2">
        {box.slots.map((s) => {
          const local = s.index - box.position * 4;
          const active = box.activeSlot === s.index;
          const feedKey = `feed-${s.index}`;
          return (
            <li
              key={s.index}
              className={cn(
                "relative flex flex-col items-center gap-1.5 rounded-2xl border p-2 pb-2.5 transition-[border-color,box-shadow,background-color] duration-300",
                active ? "border-primary/60 bg-primary/5 shadow-[0_0_0_3px_var(--selection)]" : "border-transparent bg-muted/40",
              )}
              aria-label={`${t.panel.slot(s.index + 1)}: ${s.loaded ? `${s.material} ${colorName(s.color)}` : t.panel.empty}`}
            >
              {s.rfid && s.loaded && <Tag className="absolute top-2 right-2 size-3 text-muted-foreground" aria-label={t.panel.rfid} />}
              <Spool color={s.color} loaded={s.loaded} active={active} drying={box.drying?.active} size={84} />
              <span className="max-w-full truncate text-sm font-medium">{s.loaded ? s.material || "—" : t.panel.empty}</span>
              <span className="max-w-full truncate text-xs text-muted-foreground">{s.loaded ? colorName(s.color) : " "}</span>
              <span
                className={cn(
                  "flex size-5 items-center justify-center rounded-full text-[10px] font-semibold",
                  active ? "bg-primary text-primary-foreground" : "bg-foreground/10 text-muted-foreground",
                )}
              >
                {s.index + 1}
              </span>
              {active ? (
                <span className="text-[11px] font-medium text-primary">{t.panel.feeding}</span>
              ) : s.loaded && !printing ? (
                <Button size="xs" variant="ghost" className="h-5" disabled={!!pending[feedKey]} onClick={() => void act(feedKey, { kind: "feed", boxId: box.id, slot: local }, t.panel.feedSent(s.index + 1))}>
                  {t.panel.feed}
                </Button>
              ) : (
                <span className="h-5" />
              )}
            </li>
          );
        })}
      </ul>

      {humid && !box.drying?.active && <p className="text-xs text-amber-700 dark:text-amber-300">{t.panel.humid}</p>}
      <DryControl box={box} pending={pending} act={act} />
      {box.autoFeed !== null && (
        <label className="flex items-center justify-between gap-3 text-sm" title={t.panel.autoFeedHint}>
          <span>{t.panel.autoFeed}</span>
          <Switch
            checked={box.autoFeed}
            disabled={!!pending[`auto-${box.id}`]}
            onCheckedChange={(on) => void act(`auto-${box.id}`, { kind: "autoFeed", boxId: box.id, on })}
          />
        </label>
      )}
    </div>
  );
}

export function AceCard({ ace, printing, pending, act }: { ace: AceUnit[]; printing: boolean; pending: Record<string, boolean>; act: Act }) {
  return (
    <Card title={t.panel.ace} icon={Layers3} className="xl:col-span-7">
      {ace.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t.panel.noAce}</p>
      ) : (
        <div className="flex flex-col gap-5">
          {ace.map((box) => (
            <Box key={box.id} box={box} count={ace.length} printing={printing} pending={pending} act={act} />
          ))}
        </div>
      )}
    </Card>
  );
}
