import { Fan, Flame, Snowflake } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { t } from "@/i18n/pt-BR";
import { cn } from "@/lib/utils";
import type { FanChannel, Temperatures } from "../cloudApi";
import { pillBtn, pillInput } from "./pillStyles";

interface ThermalFanCardProps {
  temperatures: Temperatures;
  jobTargetNozzle: number | null;
  jobTargetBed: number | null;
  jobFanSpeed: number | null;
  online: boolean;
  onSetTemperature: (nozzle: number | null, bed: number | null) => Promise<void>;
  onSetFan: (speedPct: number, channel: FanChannel) => Promise<void>;
}

const NOZZLE_PRESETS = [0, 210, 240, 260];
const BED_PRESETS = [0, 60, 75, 100];
const FAN_PRESETS = [0, 50, 100];

export function ThermalFanCard({
  temperatures,
  jobTargetNozzle,
  jobTargetBed,
  jobFanSpeed,
  online,
  onSetTemperature,
  onSetFan,
}: ThermalFanCardProps) {
  const nozzleMin = temperatures.nozzleLimit?.[0] ?? 0;
  const nozzleMax = temperatures.nozzleLimit?.[1] ?? 320;
  const bedMin = temperatures.bedLimit?.[0] ?? 0;
  const bedMax = temperatures.bedLimit?.[1] ?? 110;

  const currentNozzle = temperatures.nozzle;
  const targetNozzle = jobTargetNozzle ?? temperatures.targetNozzle ?? 0;
  const currentBed = temperatures.bed;
  const targetBed = jobTargetBed ?? temperatures.targetBed ?? 0;

  const [nozzleInput, setNozzleInput] = useState("");
  const [bedInput, setBedInput] = useState("");
  const [channel, setChannel] = useState<FanChannel>("part");
  const [draftFan, setDraftFan] = useState<number | null>(null);
  const fanValue = draftFan ?? (channel === "part" ? (jobFanSpeed ?? 0) : 0);

  const applyCustomNozzle = () => {
    const parsed = Number(nozzleInput);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.max(nozzleMin, Math.min(nozzleMax, Math.round(parsed)));
    setNozzleInput("");
    void onSetTemperature(clamped, null);
  };

  const applyCustomBed = () => {
    const parsed = Number(bedInput);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.max(bedMin, Math.min(bedMax, Math.round(parsed)));
    setBedInput("");
    void onSetTemperature(null, clamped);
  };

  const heatingPct = (current: number | null, target: number) => {
    if (current === null || target <= 0) return 0;
    return Math.max(0, Math.min(100, Math.round((current / target) * 100)));
  };

  const combos = [
    { label: t.printer.workbench.thermal.presetPla, nozzle: 210, bed: 60 },
    { label: t.printer.workbench.thermal.presetPetg, nozzle: 240, bed: 75 },
    { label: t.printer.workbench.thermal.presetAbs, nozzle: 260, bed: 100 },
    { label: t.printer.workbench.thermal.presetSwap, nozzle: 220, bed: 0 },
  ];

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-card">
      {/* Material quick combos */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {combos.map((c) => (
            <Button
              key={c.label}
              size="xs"
              variant="ghost"
              disabled={!online}
              className={pillBtn()}
              onClick={() => void onSetTemperature(c.nozzle, c.bed)}
            >
              {c.label}
            </Button>
          ))}
        </div>
        <Button variant="ghost" size="sm" disabled={!online} className={pillBtn()} onClick={() => void onSetTemperature(0, 0)}>
          <Snowflake />
          {t.printer.workbench.thermal.coolDown}
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-4 max-[640px]:grid-cols-1">
        {/* Nozzle */}
        <div className="flex flex-col gap-2.5 rounded-2xl border border-border bg-transparent p-4">
          <div className="flex items-baseline justify-between gap-2">
            <span className="flex items-center gap-1.5 text-sm font-medium">
              <Flame className="size-4 text-orange-500" />
              {t.printer.workbench.thermal.nozzle}
            </span>
            <span className="font-mono text-lg font-semibold tabular-nums">
              {currentNozzle !== null ? `${currentNozzle}°C` : "—"}
            </span>
          </div>
          <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
            <span>{targetNozzle > 0 ? t.printer.workbench.thermal.target(targetNozzle) : t.printer.workbench.thermal.off}</span>
            <span>{t.printer.workbench.thermal.limitHint(nozzleMin, nozzleMax)}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-background">
            <div
              className="h-full rounded-full bg-orange-500 transition-[width] duration-500"
              style={{ width: `${heatingPct(currentNozzle, targetNozzle)}%` }}
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {NOZZLE_PRESETS.filter((v) => v <= nozzleMax).map((temp) => (
              <Button
                key={temp}
                size="xs"
                variant="ghost"
                disabled={!online}
                className={cn("tabular-nums", pillBtn(targetNozzle === temp ? "active" : "default"))}
                onClick={() => void onSetTemperature(temp, null)}
              >
                {temp === 0 ? t.printer.workbench.thermal.off : `${temp}°`}
              </Button>
            ))}
          </div>
          <form
            className="flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              applyCustomNozzle();
            }}
          >
            <Input
              type="number"
              min={nozzleMin}
              max={nozzleMax}
              disabled={!online}
              value={nozzleInput}
              onChange={(e) => setNozzleInput(e.target.value)}
              placeholder={`${nozzleMin}–${nozzleMax}°C`}
              aria-label={t.printer.workbench.thermal.nozzle}
              className={cn("h-7 flex-1 text-xs tabular-nums", pillInput)}
            />
            <Button type="submit" size="xs" variant="ghost" disabled={!online || !nozzleInput.trim()} className={pillBtn("active")}>
              {t.printer.workbench.thermal.apply}
            </Button>
          </form>
        </div>

        {/* Bed */}
        <div className="flex flex-col gap-2.5 rounded-2xl border border-border bg-transparent p-4">
          <div className="flex items-baseline justify-between gap-2">
            <span className="flex items-center gap-1.5 text-sm font-medium">
              <Flame className="size-4 text-primary" />
              {t.printer.workbench.thermal.bed}
            </span>
            <span className="font-mono text-lg font-semibold tabular-nums">
              {currentBed !== null ? `${currentBed}°C` : "—"}
            </span>
          </div>
          <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
            <span>{targetBed > 0 ? t.printer.workbench.thermal.target(targetBed) : t.printer.workbench.thermal.off}</span>
            <span>{t.printer.workbench.thermal.limitHint(bedMin, bedMax)}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-background">
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-500"
              style={{ width: `${heatingPct(currentBed, targetBed)}%` }}
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {BED_PRESETS.filter((v) => v <= bedMax).map((temp) => (
              <Button
                key={temp}
                size="xs"
                variant="ghost"
                disabled={!online}
                className={cn("tabular-nums", pillBtn(targetBed === temp ? "active" : "default"))}
                onClick={() => void onSetTemperature(null, temp)}
              >
                {temp === 0 ? t.printer.workbench.thermal.off : `${temp}°`}
              </Button>
            ))}
          </div>
          <form
            className="flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              applyCustomBed();
            }}
          >
            <Input
              type="number"
              min={bedMin}
              max={bedMax}
              disabled={!online}
              value={bedInput}
              onChange={(e) => setBedInput(e.target.value)}
              placeholder={`${bedMin}–${bedMax}°C`}
              aria-label={t.printer.workbench.thermal.bed}
              className={cn("h-7 flex-1 text-xs tabular-nums", pillInput)}
            />
            <Button type="submit" size="xs" variant="ghost" disabled={!online || !bedInput.trim()} className={pillBtn("active")}>
              {t.printer.workbench.thermal.apply}
            </Button>
          </form>
        </div>
      </div>

      {/* Fan control */}
      <div className="flex flex-col gap-2.5 border-t border-border pt-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Fan
              className={`size-4 text-muted-foreground ${fanValue > 0 ? "animate-spin" : ""}`}
              style={{ animationDuration: fanValue > 60 ? "1.1s" : "2.4s" }}
            />
            <span className="text-sm font-medium">{t.printer.workbench.thermal.fanTitle}</span>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">{fanValue}%</span>
          </div>
          <div className="flex items-center gap-1.5" role="group" aria-label={t.printer.workbench.thermal.fanTitle}>
            {(["part", "aux", "box"] as const).map((ch) => (
              <Button
                key={ch}
                size="xs"
                variant="ghost"
                className={pillBtn(channel === ch ? "active" : "default")}
                onClick={() => {
                  setChannel(ch);
                  setDraftFan(null);
                }}
              >
                {t.printer.workbench.thermal.fanChannels[ch]}
              </Button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Slider
            min={0}
            max={100}
            step={5}
            disabled={!online}
            value={[fanValue]}
            thumbLabel={t.printer.workbench.thermal.fanTitle}
            onValueChange={([v]) => setDraftFan(v ?? 0)}
            onValueCommit={([v]) => void onSetFan(v ?? 0, channel)}
            className="flex-1"
          />
          <div className="flex gap-1.5">
            {FAN_PRESETS.map((pct) => (
              <Button
                key={pct}
                size="xs"
                variant="ghost"
                disabled={!online}
                className={cn("tabular-nums", pillBtn(fanValue === pct ? "active" : "default"))}
                onClick={() => {
                  setDraftFan(pct);
                  void onSetFan(pct, channel);
                }}
              >
                {pct}%
              </Button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
