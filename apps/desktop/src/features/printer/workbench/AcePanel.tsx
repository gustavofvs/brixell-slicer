import { AlertTriangle, Droplets, Flame, Sparkles, Tag, Thermometer } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n/pt-BR";
import { hexOf } from "../aceSync";
import type { CloudAceBox, CloudAceSlot } from "../cloudApi";
import { rgbCss } from "../mapping";
import {
  checkDryingSafety,
  cycleHours,
  DRYING_PROFILES,
  profileForMaterial,
  recommendDrying,
  type DryingCycle,
} from "./dryingAdvisor";
import { FilamentSpool } from "./FilamentSpool";

interface AcePanelProps {
  boxes: CloudAceBox[];
  online: boolean;
  printing: boolean;
  onSetSlot: (boxId: number, localIndex: number, material: string, color: [number, number, number]) => Promise<void>;
  onSetAutoFeed: (boxId: number, enabled: boolean) => Promise<void>;
  onSetDrying: (boxId: number, active: boolean, targetTemp: number, durationMinutes: number) => Promise<void>;
}

const MATERIALS = ["PLA", "PETG", "ABS", "ASA", "TPU", "PA", "PC", "HIPS", "PLA SE"] as const;

const COLOR_SWATCHES: [number, number, number][] = [
  [255, 255, 255],
  [24, 24, 27],
  [148, 163, 184],
  [239, 68, 68],
  [249, 115, 22],
  [234, 179, 8],
  [34, 197, 94],
  [37, 99, 235],
  [139, 92, 246],
  [236, 72, 153],
];

const PRESET_KEYS = ["PLA", "PLA SILK", "PETG", "TPU", "ABS", "PA"] as const;

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  if (!/^[0-9a-f]{6}$/i.test(clean)) return [255, 255, 255];
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
}

export function AcePanel({ boxes, online, printing, onSetSlot, onSetAutoFeed, onSetDrying }: AcePanelProps) {
  if (boxes.length === 0) return null;

  return (
    <section className="flex flex-col gap-5 rounded-2xl border border-border bg-card p-5 shadow-card">
      {boxes.map((box, boxPos) => (
        <AceBoxView
          key={box.id}
          box={box}
          label={box.name ?? t.printer.workbench.ace.unitLabel(boxPos + 1)}
          online={online}
          printing={printing}
          onSetSlot={onSetSlot}
          onSetAutoFeed={onSetAutoFeed}
          onSetDrying={onSetDrying}
        />
      ))}
    </section>
  );
}

function AceBoxView({
  box,
  label,
  online,
  printing,
  onSetSlot,
  onSetAutoFeed,
  onSetDrying,
}: {
  box: CloudAceBox;
  label: string;
  online: boolean;
  printing: boolean;
  onSetSlot: AcePanelProps["onSetSlot"];
  onSetAutoFeed: AcePanelProps["onSetAutoFeed"];
  onSetDrying: AcePanelProps["onSetDrying"];
}) {
  const recommendation = recommendDrying(box.slots);
  const [selectedPreset, setSelectedPreset] = useState<string>(() => recommendation.materials[0] ?? "PLA");
  const [cycle, setCycle] = useState<DryingCycle>("recommended");
  const [dryTemp, setDryTemp] = useState<number>(recommendation.temp);
  const [dryHours, setDryHours] = useState<number>(recommendation.hours);

  const drying = box.drying;
  const isDrying = !!drying?.active;
  const activeProfile = profileForMaterial(selectedPreset);
  const safetyWarning = checkDryingSafety(box.slots, dryTemp);

  const applyPreset = (key: string) => {
    const profile = DRYING_PROFILES[key] ?? profileForMaterial(key);
    setSelectedPreset(key);
    setDryTemp(profile.temp);
    setDryHours(cycleHours(profile, cycle));
  };

  const applyCycle = (next: DryingCycle) => {
    setCycle(next);
    setDryHours(cycleHours(activeProfile, next));
  };

  const applyRecommended = () => {
    setDryTemp(recommendation.temp);
    setDryHours(recommendation.hours);
    setCycle("recommended");
    if (recommendation.materials[0]) {
      setSelectedPreset(recommendation.materials[0]);
    }
  };

  const dryPct =
    drying && drying.durationMinutes > 0
      ? Math.max(0, Math.min(100, Math.round(((drying.durationMinutes - drying.remainingMinutes) / drying.durationMinutes) * 100)))
      : 0;

  return (
    <div className="flex flex-col gap-5 border-t border-border pt-5 first:border-t-0 first:pt-0">
      {/* Unit header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="text-base font-semibold">{label}</h2>
          {box.temp !== null && (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground tabular-nums">
              <Thermometer className="size-3" />
              {t.printer.workbench.ace.temp(box.temp)}
            </span>
          )}
          {box.humidity !== null && (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground tabular-nums">
              <Droplets className="size-3" />
              {t.printer.workbench.ace.humidity(box.humidity)}
            </span>
          )}
        </div>
        {box.autoFeed !== null && (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>{t.printer.workbench.ace.autoFeed}</span>
            <Switch
              checked={box.autoFeed}
              disabled={!online}
              aria-label={t.printer.workbench.ace.autoFeed}
              onCheckedChange={(checked) => void onSetAutoFeed(box.id, checked)}
            />
          </label>
        )}
      </div>

      {/* Animated spool rack */}
      <div className="grid grid-cols-4 gap-3 max-[640px]:grid-cols-2">
        {box.slots.map((slot, localIdx) => {
          const isFeeding = box.loadedSlot === localIdx && printing;
          return (
            <SpoolCard
              key={slot.index}
              slot={slot}
              boxId={box.id}
              localIndex={localIdx}
              feeding={isFeeding}
              online={online}
              onSave={onSetSlot}
            />
          );
        })}
      </div>

      {/* Smart drying studio */}
      <div className={`flex flex-col gap-3.5 rounded-xl p-4 ${isDrying ? "bg-amber-500/10" : "bg-muted/50"}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flame className={`size-4 ${isDrying ? "text-amber-600 dark:text-amber-400" : "text-primary"}`} />
            <h3 className="text-sm font-semibold">{t.printer.workbench.ace.drying.title}</h3>
          </div>
          {isDrying && drying && (
            <Button
              size="xs"
              variant="outline"
              disabled={!online}
              onClick={() => void onSetDrying(box.id, false, drying.targetTemp || 45, 0)}
            >
              {t.printer.workbench.ace.drying.stop}
            </Button>
          )}
        </div>

        {isDrying && drying ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs font-medium text-amber-800 dark:text-amber-200 tabular-nums">
              <span>
                {t.printer.workbench.ace.drying.active(
                  drying.targetTemp,
                  t.printer.workbench.task.minutesShort(drying.remainingMinutes),
                )}
              </span>
              <span>{dryPct}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-background/80">
              <div className="h-full rounded-full bg-amber-500 transition-[width] duration-500" style={{ width: `${dryPct}%` }} />
            </div>
          </div>
        ) : (
          <>
            {/* Brix recommendation strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background/70 px-3 py-2.5">
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold">{t.printer.workbench.ace.drying.recommended}</span>
                    {recommendation.mixedCap && recommendation.limitingMaterial && (
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-2xs font-medium text-amber-800 dark:text-amber-300">
                        {t.printer.workbench.ace.drying.mixedCap(recommendation.limitingMaterial)}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">{recommendation.reason}</p>
                </div>
              </div>
              <Button size="xs" variant="outline" disabled={!online} onClick={applyRecommended}>
                {t.printer.workbench.ace.drying.useRecommended}
              </Button>
            </div>

            {/* Material presets */}
            <div className="flex flex-wrap items-center gap-1.5">
              {PRESET_KEYS.map((key) => {
                const p = DRYING_PROFILES[key]!;
                const selected = dryTemp === p.temp && selectedPreset.toUpperCase() === key;
                return (
                  <Button
                    key={key}
                    size="xs"
                    variant={selected ? "default" : "outline"}
                    disabled={!online}
                    onClick={() => applyPreset(key)}
                    title={p.summary}
                  >
                    {p.material} · {p.temp}°C
                  </Button>
                );
              })}
            </div>

            {/* Cycle selector + fine-tune + start */}
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex items-center gap-1" role="group" aria-label={t.printer.workbench.ace.drying.presets}>
                {(["quick", "recommended", "deep"] as const).map((c) => (
                  <Button
                    key={c}
                    size="xs"
                    variant={cycle === c ? "secondary" : "ghost"}
                    disabled={!online}
                    onClick={() => applyCycle(c)}
                  >
                    {t.printer.workbench.ace.drying.cycles[c]}
                  </Button>
                ))}
              </div>

              <div className="flex flex-wrap items-end gap-2">
                <label className="flex flex-col gap-0.5 text-2xs text-muted-foreground">
                  {t.printer.workbench.ace.drying.tempLabel}
                  <Input
                    type="number"
                    min={35}
                    max={65}
                    disabled={!online}
                    value={dryTemp}
                    onChange={(e) => setDryTemp(Math.max(35, Math.min(65, Number(e.target.value) || 45)))}
                    className="h-7 w-16 bg-background text-xs tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-2xs text-muted-foreground">
                  {t.printer.workbench.ace.drying.hoursLabel}
                  <Input
                    type="number"
                    min={1}
                    max={12}
                    disabled={!online}
                    value={dryHours}
                    onChange={(e) => setDryHours(Math.max(1, Math.min(12, Number(e.target.value) || 4)))}
                    className="h-7 w-14 bg-background text-xs tabular-nums"
                  />
                </label>
                <Button size="sm" disabled={!online} onClick={() => void onSetDrying(box.id, true, dryTemp, dryHours * 60)}>
                  <Flame />
                  {t.printer.workbench.ace.drying.start}
                </Button>
              </div>
            </div>

            {safetyWarning && (
              <p role="alert" className="flex items-center gap-1.5 rounded-lg bg-warning/12 px-3 py-1.5 text-xs text-warning">
                <AlertTriangle className="size-3.5 shrink-0" />
                {safetyWarning}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function SpoolCard({
  slot,
  boxId,
  localIndex,
  feeding,
  online,
  onSave,
}: {
  slot: CloudAceSlot;
  boxId: number;
  localIndex: number;
  feeding: boolean;
  online: boolean;
  onSave: AcePanelProps["onSetSlot"];
}) {
  const [open, setOpen] = useState(false);
  const [material, setMaterial] = useState(slot.material || "PLA");
  const [hex, setHex] = useState(hexOf(slot.color));

  const handleOpen = (next: boolean) => {
    if (next) {
      setMaterial(slot.material || "PLA");
      setHex(hexOf(slot.color));
    }
    setOpen(next);
  };

  const save = async () => {
    setOpen(false);
    await onSave(boxId, localIndex, material, hexToRgb(hex));
  };

  const activeRing = feeding ? { boxShadow: `0 0 0 2px ${rgbCss(slot.color)}` } : undefined;

  return (
    <Popover open={open} onOpenChange={handleOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={!online}
          aria-label={t.printer.workbench.ace.editSlot(slot.index + 1)}
          style={activeRing}
          className="group relative flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-2 py-3 text-center transition-colors outline-none hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
        >
          <div className="flex w-full items-center justify-between px-1 text-2xs text-muted-foreground">
            <span className="font-mono font-semibold tabular-nums">#{slot.index + 1}</span>
            {slot.rfid ? (
              <span className="inline-flex items-center gap-0.5 text-muted-foreground" title={t.printer.rfid}>
                <Tag className="size-2.5" />
                {t.printer.workbench.ace.rfid}
              </span>
            ) : feeding ? (
              <span className="font-medium text-primary">{t.printer.workbench.ace.feeding}</span>
            ) : null}
          </div>

          <FilamentSpool color={slot.color} material={slot.material} loaded={slot.loaded} feeding={feeding} rfid={slot.rfid} size={86} />

          <div className="flex flex-col items-center gap-0.5">
            <span className="text-xs font-semibold">{slot.loaded ? slot.material || "PLA" : t.printer.workbench.ace.empty}</span>
            {slot.loaded && <span className="font-mono text-2xs text-muted-foreground uppercase tabular-nums">{hexOf(slot.color)}</span>}
          </div>
        </button>
      </PopoverTrigger>

      <PopoverContent className="flex w-64 flex-col gap-3 p-4">
        <p className="text-sm font-semibold">{t.printer.workbench.ace.editSlot(slot.index + 1)}</p>
        {slot.rfid && <p className="text-2xs text-muted-foreground">{t.printer.workbench.ace.rfidNotice}</p>}

        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t.printer.workbench.ace.material}
          <Select value={material} onValueChange={setMaterial}>
            <SelectTrigger size="sm" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MATERIALS.map((m) => (
                <SelectItem key={m} value={m}>
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-muted-foreground">{t.printer.workbench.ace.color}</span>
          <div className="flex flex-wrap gap-1.5">
            {COLOR_SWATCHES.map((rgb) => {
              const swatchHex = hexOf(rgb);
              return (
                <button
                  key={swatchHex}
                  type="button"
                  aria-label={swatchHex}
                  onClick={() => setHex(swatchHex)}
                  className={`size-6 rounded-full border transition-transform hover:scale-110 ${
                    hex.toLowerCase() === swatchHex.toLowerCase() ? "ring-2 ring-primary ring-offset-2 ring-offset-popover" : "border-border-strong"
                  }`}
                  style={{ background: rgbCss(rgb) }}
                />
              );
            })}
          </div>
          <div className="mt-1 flex items-center gap-2">
            <input
              type="color"
              value={hex}
              onChange={(e) => setHex(e.target.value)}
              aria-label={t.printer.workbench.ace.color}
              className="h-7 w-9 cursor-pointer rounded border border-input bg-transparent p-0.5"
            />
            <Input
              value={hex}
              onChange={(e) => setHex(e.target.value)}
              className="h-7 flex-1 font-mono text-xs uppercase tabular-nums"
            />
          </div>
        </div>

        <Button size="sm" onClick={() => void save()}>
          {t.printer.workbench.ace.saveSlot}
        </Button>
      </PopoverContent>
    </Popover>
  );
}
