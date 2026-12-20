import { AlertTriangle, Droplets, Flame, Play, RefreshCw, Sparkles, Tag, Thermometer, Undo2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n/pt-BR";
import { cn } from "@/lib/utils";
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
import {
  CAPACITY_PRESETS,
  DEFAULT_CAPACITY_GRAMS,
  formatGrams,
  spoolFillLevel,
  type SpoolInventory,
} from "./filamentTracker";
import { pillBtn, pillInput, pillSelectTrigger } from "./pillStyles";

interface AcePanelProps {
  boxes: CloudAceBox[];
  spools: SpoolInventory;
  online: boolean;
  printing: boolean;
  onUpdateSpoolWeight: (slot: CloudAceSlot, remainingGrams: number, capacityGrams: number) => void;
  onSetSlot: (boxId: number, localIndex: number, material: string, color: [number, number, number]) => Promise<void>;
  onSetAutoFeed: (boxId: number, enabled: boolean) => Promise<void>;
  onSetDrying: (boxId: number, active: boolean, targetTemp: number, durationMinutes: number) => Promise<void>;
  onRefreshAce: () => Promise<void>;
  onFeedSlot: (boxId: number, localIndex: number) => Promise<void>;
  onRetract: (boxId: number) => Promise<void>;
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
const FILL_PRESETS = [100, 75, 50, 25, 10, 0] as const;

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  if (!/^[0-9a-f]{6}$/i.test(clean)) return [255, 255, 255];
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
}

export function AcePanel({
  boxes,
  spools,
  online,
  printing,
  onUpdateSpoolWeight,
  onSetSlot,
  onSetAutoFeed,
  onSetDrying,
  onRefreshAce,
  onFeedSlot,
  onRetract,
}: AcePanelProps) {
  if (boxes.length === 0) return null;

  return (
    <section className="flex flex-col gap-5 rounded-2xl border border-border bg-card p-5 shadow-card">
      {boxes.map((box, boxPos) => (
        <AceBoxView
          key={box.id}
          box={box}
          spools={spools}
          label={box.name ?? t.printer.workbench.ace.unitLabel(boxPos + 1)}
          online={online}
          printing={printing}
          onUpdateSpoolWeight={onUpdateSpoolWeight}
          onSetSlot={onSetSlot}
          onSetAutoFeed={onSetAutoFeed}
          onSetDrying={onSetDrying}
          onRefreshAce={onRefreshAce}
          onFeedSlot={onFeedSlot}
          onRetract={onRetract}
        />
      ))}
    </section>
  );
}

function AceBoxView({
  box,
  spools,
  label,
  online,
  printing,
  onUpdateSpoolWeight,
  onSetSlot,
  onSetAutoFeed,
  onSetDrying,
  onRefreshAce,
  onFeedSlot,
  onRetract,
}: {
  box: CloudAceBox;
  spools: SpoolInventory;
  label: string;
  online: boolean;
  printing: boolean;
  onUpdateSpoolWeight: AcePanelProps["onUpdateSpoolWeight"];
  onSetSlot: AcePanelProps["onSetSlot"];
  onSetAutoFeed: AcePanelProps["onSetAutoFeed"];
  onSetDrying: AcePanelProps["onSetDrying"];
  onRefreshAce: AcePanelProps["onRefreshAce"];
  onFeedSlot: AcePanelProps["onFeedSlot"];
  onRetract: AcePanelProps["onRetract"];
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
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold">{label}</h2>
          {box.temp !== null && (
            <span className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-foreground font-num">
              <Thermometer className="size-3" />
              {t.printer.workbench.ace.temp(box.temp)}
            </span>
          )}
          {box.humidity !== null && (
            <span className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-foreground font-num">
              <Droplets className="size-3" />
              {t.printer.workbench.ace.humidity(box.humidity)}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="xs" variant="ghost" disabled={!online} className={pillBtn()} onClick={() => void onRefreshAce()}>
            <RefreshCw />
            {t.printer.workbench.ace.refreshSensors}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={!online || printing}
            className={pillBtn()}
            onClick={() => void onRetract(box.id)}
          >
            <Undo2 />
            {t.printer.workbench.ace.retract}
          </Button>
          {box.autoFeed !== null && (
            <label className="ml-1 flex items-center gap-2 text-xs text-muted-foreground">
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
      </div>

      {/* 3D perforated spool rack */}
      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-4 gap-3 max-[680px]:grid-cols-2">
          {box.slots.map((slot, localIdx) => {
            const isFeeding = box.loadedSlot === localIdx && printing;
            return (
              <SpoolCard
                key={slot.index}
                slot={slot}
                tracked={spools[String(slot.index)]}
                boxId={box.id}
                localIndex={localIdx}
                feeding={isFeeding}
                printing={printing}
                online={online}
                onUpdateWeight={onUpdateSpoolWeight}
                onSave={onSetSlot}
                onFeed={onFeedSlot}
              />
            );
          })}
        </div>
        <p className="text-center text-2xs text-muted-foreground">{t.printer.workbench.ace.inspect3dHint}</p>
      </div>

      {/* Smart drying studio */}
      <div className={`flex flex-col gap-3.5 rounded-2xl border p-4 ${isDrying ? "border-amber-500/40 bg-amber-500/8" : "border-border bg-transparent"}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flame className={`size-4 ${isDrying ? "text-amber-600 dark:text-amber-400" : "text-primary"}`} />
            <h3 className="text-sm font-semibold">{t.printer.workbench.ace.drying.title}</h3>
          </div>
          {isDrying && drying && (
            <Button
              size="xs"
              variant="ghost"
              disabled={!online}
              className={pillBtn("danger")}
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
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-amber-500 transition-[width] duration-500" style={{ width: `${dryPct}%` }} />
            </div>
          </div>
        ) : (
          <>
            {/* Brix recommendation strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-3 py-2.5">
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold">{t.printer.workbench.ace.drying.recommended}</span>
                    {recommendation.mixedCap && recommendation.limitingMaterial && (
                      <span className="rounded-full border border-amber-500/45 px-2 py-0.5 text-2xs font-medium text-amber-800 dark:text-amber-300">
                        {t.printer.workbench.ace.drying.mixedCap(recommendation.limitingMaterial)}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">{recommendation.reason}</p>
                </div>
              </div>
              <Button size="xs" variant="ghost" disabled={!online} className={pillBtn("active")} onClick={applyRecommended}>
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
                    variant="ghost"
                    disabled={!online}
                    className={pillBtn(selected ? "active" : "default")}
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
              <div className="flex items-center gap-1.5" role="group" aria-label={t.printer.workbench.ace.drying.presets}>
                {(["quick", "recommended", "deep"] as const).map((c) => (
                  <Button
                    key={c}
                    size="xs"
                    variant="ghost"
                    disabled={!online}
                    className={pillBtn(cycle === c ? "active" : "default")}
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
                    className={cn("h-7 w-16 text-xs font-num", pillInput)}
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
                    className={cn("h-7 w-14 text-xs font-num", pillInput)}
                  />
                </label>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!online}
                  className={pillBtn("active")}
                  onClick={() => void onSetDrying(box.id, true, dryTemp, dryHours * 60)}
                >
                  <Flame />
                  {t.printer.workbench.ace.drying.start}
                </Button>
              </div>
            </div>

            {safetyWarning && (
              <p role="alert" className="flex items-center gap-1.5 rounded-xl border border-warning/40 px-3 py-1.5 text-xs text-warning">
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
  tracked,
  boxId,
  localIndex,
  feeding,
  printing,
  online,
  onUpdateWeight,
  onSave,
  onFeed,
}: {
  slot: CloudAceSlot;
  tracked: SpoolInventory[string] | undefined;
  boxId: number;
  localIndex: number;
  feeding: boolean;
  printing: boolean;
  online: boolean;
  onUpdateWeight: AcePanelProps["onUpdateSpoolWeight"];
  onSave: AcePanelProps["onSetSlot"];
  onFeed: AcePanelProps["onFeedSlot"];
}) {
  const [open, setOpen] = useState(false);
  const [material, setMaterial] = useState(slot.material || "PLA");
  const [hex, setHex] = useState(hexOf(slot.color));

  const capacity = tracked?.capacityGrams ?? DEFAULT_CAPACITY_GRAMS;
  const remaining = tracked?.remainingGrams ?? capacity;
  const level = spoolFillLevel(remaining, capacity);

  const [draftCap, setDraftCap] = useState(capacity);
  const [draftGrams, setDraftGrams] = useState(remaining);

  const handleOpen = (next: boolean) => {
    if (next) {
      setMaterial(slot.material || "PLA");
      setHex(hexOf(slot.color));
      setDraftCap(capacity);
      setDraftGrams(remaining);
    }
    setOpen(next);
  };

  const applyWeight = (nextGrams: number, nextCap = draftCap) => {
    const clampedCap = Math.max(50, Math.min(10_000, Math.round(nextCap)));
    const clampedGrams = Math.max(0, Math.min(clampedCap, Math.round(nextGrams * 10) / 10));
    setDraftCap(clampedCap);
    setDraftGrams(clampedGrams);
    onUpdateWeight(slot, clampedGrams, clampedCap);
  };

  const save = async () => {
    setOpen(false);
    await onSave(boxId, localIndex, material, hexToRgb(hex));
  };

  const barColor =
    level.status === "critical" || level.status === "empty"
      ? "var(--destructive)"
      : level.status === "low"
        ? "#f59e0b"
        : rgbCss(slot.color);

  const badgeText =
    level.status === "empty"
      ? t.printer.workbench.ace.weight.emptyBadge
      : level.status === "critical"
        ? t.printer.workbench.ace.weight.criticalBadge
        : level.status === "low"
          ? t.printer.workbench.ace.weight.lowBadge
          : null;

  const badgeClass =
    level.status === "critical" || level.status === "empty"
      ? "border-destructive/45 text-destructive"
      : "border-amber-500/50 text-amber-700 dark:text-amber-300";

  const draftLevel = spoolFillLevel(draftGrams, draftCap);

  return (
    <Popover open={open} onOpenChange={handleOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t.printer.workbench.ace.editSlot(slot.index + 1)}
          onClick={(e) => {
            if (e.shiftKey) e.preventDefault();
          }}
          className={cn(
            "group relative flex flex-col items-center gap-2 rounded-2xl border bg-transparent px-2.5 py-3 text-center transition-colors outline-none hover:border-border-strong hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring",
            feeding ? "border-primary/70" : "border-border",
          )}
        >
          <div className="flex w-full items-center justify-between px-0.5 text-2xs text-muted-foreground">
            <span className="font-num">#{slot.index + 1}</span>
            {slot.rfid ? (
              <span className="inline-flex items-center gap-0.5 text-muted-foreground" title={t.printer.rfid}>
                <Tag className="size-2.5" />
                {t.printer.workbench.ace.rfid}
              </span>
            ) : feeding ? (
              <span className="font-medium text-primary">{t.printer.workbench.ace.feeding}</span>
            ) : null}
          </div>

          <FilamentSpool
            color={slot.color}
            material={slot.material}
            loaded={slot.loaded}
            feeding={feeding}
            rfid={slot.rfid}
            remainingGrams={remaining}
            capacityGrams={capacity}
            size={92}
          />

          <div className="flex w-full flex-col items-center gap-1">
            <div className="flex flex-wrap items-center justify-center gap-1">
              <span className="text-xs font-semibold">{slot.loaded ? slot.material || "PLA" : t.printer.workbench.ace.empty}</span>
              {slot.loaded && badgeText && (
                <span className={cn("rounded-full border px-1.5 py-px text-2xs leading-tight font-medium", badgeClass)}>
                  {badgeText}
                </span>
              )}
            </div>
            {slot.loaded && (
              <>
                <span className="text-2xs text-foreground font-num">
                  {formatGrams(remaining)} <span className="text-muted-foreground">· {level.percent}%</span>
                </span>
                <div className="h-1 w-full max-w-[84px] overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full transition-[width] duration-300"
                    style={{ width: `${level.percent}%`, backgroundColor: barColor }}
                  />
                </div>
              </>
            )}
          </div>
        </button>
      </PopoverTrigger>

      <PopoverContent className="flex w-76 flex-col gap-3.5 p-4">
        {/* Live 3D preview header */}
        <div className="flex items-center gap-3">
          <FilamentSpool
            size={68}
            color={hexToRgb(hex)}
            material={material}
            loaded={slot.loaded}
            remainingGrams={draftGrams}
            capacityGrams={draftCap}
          />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{t.printer.workbench.ace.editSlot(slot.index + 1)}</p>
            {slot.loaded ? (
              <p className="mt-0.5 text-xs text-muted-foreground font-num">
                <strong className="text-foreground">{formatGrams(draftGrams)}</strong>{" "}
                {t.printer.workbench.ace.weight.ofCapacity(formatGrams(draftCap))} · {draftLevel.percent}%
              </p>
            ) : (
              <p className="mt-0.5 text-xs text-muted-foreground">{t.printer.workbench.ace.empty}</p>
            )}
          </div>
        </div>

        {/* Remaining grams tracker */}
        {slot.loaded && (
          <div className="flex flex-col gap-2.5 border-t border-border pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium">{t.printer.workbench.ace.weight.remaining}</span>
              <div className="flex items-center gap-1">
                <Input
                  type="number"
                  min={0}
                  max={draftCap}
                  value={Math.round(draftGrams)}
                  aria-label={t.printer.workbench.ace.weight.remaining}
                  onChange={(e) => applyWeight(Number(e.target.value) || 0)}
                  className={cn("h-7 w-20 text-right text-xs font-num", pillInput)}
                />
                <span className="text-xs text-muted-foreground">g</span>
              </div>
            </div>

            <Slider
              min={0}
              max={draftCap}
              step={10}
              value={[Math.round(draftGrams)]}
              thumbLabel={t.printer.workbench.ace.weight.remaining}
              onValueChange={([v]) => applyWeight(v ?? 0)}
            />

            <div className="flex flex-wrap gap-1">
              {FILL_PRESETS.map((pct) => {
                const target = Math.round((draftCap * pct) / 100);
                return (
                  <Button
                    key={pct}
                    size="xs"
                    variant="ghost"
                    className={cn("tabular-nums", pillBtn(draftLevel.percent === pct ? "active" : "default"))}
                    onClick={() => applyWeight(target)}
                  >
                    {pct === 100 ? t.printer.workbench.ace.weight.newSpool : `${pct}%`}
                  </Button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-1 text-2xs text-muted-foreground">{t.printer.workbench.ace.weight.capacity}:</span>
              {CAPACITY_PRESETS.map((cap) => (
                <Button
                  key={cap}
                  size="xs"
                  variant="ghost"
                  className={cn("tabular-nums", pillBtn(draftCap === cap ? "active" : "default"))}
                  onClick={() => applyWeight(cap === draftCap ? draftGrams : Math.min(draftGrams, cap), cap)}
                >
                  {cap >= 1000 ? `${cap / 1000} kg` : `${cap} g`}
                </Button>
              ))}
            </div>
            <p className="text-2xs text-muted-foreground">{t.printer.workbench.ace.weight.saveCloudOnlyHint}</p>
          </div>
        )}

        {/* Cloud material / color / feed */}
        <div className="flex flex-col gap-2.5 border-t border-border pt-3">
          {slot.rfid && <p className="text-2xs text-muted-foreground">{t.printer.workbench.ace.rfidNotice}</p>}

          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t.printer.workbench.ace.material}
            <Select value={material} onValueChange={setMaterial}>
              <SelectTrigger size="sm" className={cn("w-full", pillSelectTrigger)}>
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
                className="h-7 w-9 cursor-pointer rounded-full border border-input bg-transparent p-0.5"
              />
              <Input
                value={hex}
                onChange={(e) => setHex(e.target.value)}
                className={cn("h-7 flex-1 font-mono text-xs uppercase tabular-nums", pillInput)}
              />
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            {slot.loaded && (
              <Button
                size="sm"
                variant="ghost"
                disabled={!online || printing}
                className={cn("flex-1", pillBtn())}
                onClick={() => {
                  setOpen(false);
                  void onFeed(boxId, localIndex);
                }}
              >
                <Play />
                {t.printer.workbench.ace.feedSlot}
              </Button>
            )}
            <Button size="sm" variant="ghost" disabled={!online} className={cn("flex-1", pillBtn("active"))} onClick={() => void save()}>
              {t.printer.workbench.ace.saveSlot}
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
