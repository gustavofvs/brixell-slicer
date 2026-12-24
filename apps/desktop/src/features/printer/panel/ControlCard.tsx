import { Fan, Flame, Gauge, Lightbulb, Loader2, Thermometer } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n/pt-BR";
import { cn } from "@/lib/utils";
import type { LiveStatus, PrinterAction } from "../cloudApi";
import { Card } from "./Card";
import { atTarget, HEAT_PRESETS, heatShare, isRunning, type TempSample } from "./live";
import { TempChart } from "./TempChart";

type Act = (key: string, action: PrinterAction, done?: string) => Promise<boolean>;

const NOZZLE_MAX = 300;
const BED_MAX = 110;

function TempTile({
  name,
  current,
  target,
  range,
  max,
  tone,
  busy,
  onSet,
}: {
  name: string;
  current: number | null;
  target: number | null;
  range: [number, number] | null;
  max: number;
  tone: "orange" | "sky";
  busy: boolean;
  onSet: (n: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const lo = range?.[0] ?? 0;
  const hi = Math.min(range?.[1] ?? max, max);
  const n = Number(value);
  const valid = value.trim() !== "" && Number.isInteger(n) && (n === 0 || (n >= lo && n <= hi));
  const on = target !== null && target > 0;
  const share = heatShare(current, target);
  const state = !on ? t.panel.off : atTarget(current, target) ? t.panel.reached : t.panel.heating;
  const bar = tone === "orange" ? "bg-orange-500" : "bg-sky-500";

  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl bg-muted/50 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {tone === "orange" ? <Flame className="size-3.5 text-orange-500" /> : <Thermometer className="size-3.5 text-sky-500" />}
          {name}
        </span>
        <Popover
          open={open}
          onOpenChange={(o) => {
            setOpen(o);
            if (o) setValue(target ? String(Math.round(target)) : "");
          }}
        >
          <PopoverTrigger asChild>
            <Button variant="ghost" size="xs" disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : null}
              {t.panel.setTemp}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-60 p-3" align="end">
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!valid) return;
                setOpen(false);
                onSet(n);
              }}
            >
              <label className="text-xs font-medium" htmlFor={`temp-${name}`}>
                {t.panel.setTempTitle} · {name}
              </label>
              <div className="flex items-center gap-2">
                <Input id={`temp-${name}`} inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value.replace(/[^0-9]/g, ""))} autoFocus />
                <span className="text-sm text-muted-foreground">°C</span>
              </div>
              <p className={cn("text-xs", valid || value === "" ? "text-muted-foreground" : "text-destructive")}>{t.panel.tempRange(lo, hi)}</p>
              <div className="flex justify-between gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setOpen(false);
                    onSet(0);
                  }}
                >
                  {t.panel.heatOff}
                </Button>
                <Button type="submit" size="sm" disabled={!valid}>
                  {t.panel.apply}
                </Button>
              </div>
            </form>
          </PopoverContent>
        </Popover>
      </div>
      <p className="flex items-baseline gap-1">
        <span className="text-2xl font-semibold tabular-nums tracking-tight">{current === null ? "—" : Math.round(current)}</span>
        <span className="text-sm text-muted-foreground">°C</span>
        <span className="ml-auto truncate text-xs text-muted-foreground">{on && target !== null ? t.panel.target(Math.round(target)) : ""}</span>
      </p>
      <div className="h-1.5 overflow-hidden rounded-full bg-foreground/10">
        <motion.div className={cn("h-full rounded-full", bar)} initial={false} animate={{ width: `${on ? share * 100 : 0}%` }} transition={{ duration: 0.6 }} />
      </div>
      <span className="text-[11px] text-muted-foreground">{state}</span>
    </div>
  );
}

export function ControlCard({ status, samples, pending, act }: { status: LiveStatus; samples: TempSample[]; pending: Record<string, boolean>; act: Act }) {
  const { temps, job, device } = status;
  const running = isRunning(job);
  const jobFan = running ? job?.fanPercent ?? null : null;
  // What the user set last; the printer's own report wins once it has one.
  const [fanDraft, setFanDraft] = useState<number | null>(null);
  const [lightDraft, setLightDraft] = useState<boolean | null>(null);
  const fan = fanDraft ?? jobFan ?? 0;
  const light = lightDraft ?? device.lightOn ?? false;

  const first = samples[0];
  const latest = samples[samples.length - 1];
  const minutes = first && latest && samples.length > 1 ? Math.max(1, Math.round((latest.at - first.at) / 60_000)) : 0;
  const speedModes = running && job ? job.speedModes : [];

  const setTemp = (what: "nozzle" | "bed", n: number) =>
    void act(what, { kind: "temperature", [what]: n }, t.panel.tempSent(what === "nozzle" ? t.panel.nozzle : t.panel.bed, n));

  return (
    <Card title={t.panel.temps} icon={Thermometer} className="xl:col-span-5">
      <div className="grid grid-cols-2 gap-2">
        <TempTile
          name={t.panel.nozzle}
          current={temps.nozzle}
          target={temps.nozzleTarget}
          range={temps.nozzleRange}
          max={NOZZLE_MAX}
          tone="orange"
          busy={!!pending.nozzle}
          onSet={(n) => setTemp("nozzle", n)}
        />
        <TempTile name={t.panel.bed} current={temps.bed} target={temps.bedTarget} range={temps.bedRange} max={BED_MAX} tone="sky" busy={!!pending.bed} onSet={(n) => setTemp("bed", n)} />
      </div>

      <TempChart samples={samples} label={minutes ? t.panel.chartLabel(minutes) : t.panel.chartWaiting} />

      {!running && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-muted-foreground">{t.panel.preheat}</span>
          {HEAT_PRESETS.map((p) => (
            <Button
              key={p.material}
              size="xs"
              variant="outline"
              disabled={!!pending.preheat}
              aria-label={t.panel.preheatFor(p.material)}
              onClick={() => void act("preheat", { kind: "temperature", nozzle: p.nozzle, bed: p.bed }, t.panel.preheatFor(p.material))}
            >
              {p.material}
            </Button>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-3 border-t border-border pt-3">
        <div className="flex items-center gap-3">
          <span className="flex w-36 shrink-0 items-center gap-1.5 text-sm">
            <Fan className={cn("size-4 text-muted-foreground", fan > 0 && "animate-spin [animation-duration:1.2s]")} />
            {t.panel.fan}
          </span>
          <Slider
            value={[fan]}
            min={0}
            max={100}
            step={5}
            thumbLabel={t.panel.fan}
            onValueChange={([v]) => setFanDraft(v ?? 0)}
            onValueCommit={([v]) =>
              void act("fan", { kind: "fan", percent: v ?? 0 }, t.panel.fanSent(v ?? 0)).then((ok) => {
                if (!ok || jobFan !== null) setFanDraft(null);
              })
            }
          />
          <span className="w-10 text-right text-sm tabular-nums">{fan}%</span>
        </div>

        {speedModes.length > 0 && job && (
          <div className="flex items-center gap-3">
            <span className="flex w-36 shrink-0 items-center gap-1.5 text-sm">
              <Gauge className="size-4 text-muted-foreground" />
              {t.panel.speed}
            </span>
            <div className="flex flex-1 gap-1 rounded-lg bg-muted p-0.5" role="radiogroup" aria-label={t.panel.speed}>
              {speedModes.map((m) => {
                const name = t.panel.speedNames[m.mode] ?? m.title;
                const active = job.speedMode === m.mode;
                return (
                  <button
                    key={m.mode}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={!!pending.speed}
                    onClick={() => void act("speed", { kind: "speedMode", projectId: job.projectId, mode: m.mode }, t.panel.speedSent(name))}
                    className={cn(
                      "flex-1 truncate rounded-md px-2 py-1 text-xs font-medium transition-colors",
                      active ? "bg-card text-foreground shadow-card" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <label className="flex items-center gap-3 text-sm">
          <span className="flex w-36 shrink-0 items-center gap-1.5">
            <Lightbulb className={cn("size-4", light ? "text-amber-400" : "text-muted-foreground")} />
            {t.panel.light}
          </span>
          <Switch
            checked={light}
            disabled={!!pending.light}
            onCheckedChange={(on) => {
              setLightDraft(on);
              void act("light", { kind: "light", on, lightType: device.lightType }, on ? t.panel.lightOn : t.panel.lightOff).then((ok) => {
                if (!ok || device.lightOn !== null) setLightDraft(null);
              });
            }}
          />
        </label>
      </div>
    </Card>
  );
}
