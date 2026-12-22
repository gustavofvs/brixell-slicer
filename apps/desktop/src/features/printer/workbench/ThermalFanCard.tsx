import { Fan, Snowflake } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { t } from "@/i18n/pt-BR";
import { cn } from "@/lib/utils";
import type { FanChannel, Temperatures } from "../cloudApi";
import { panel, pillBtn, pillInput } from "./pillStyles";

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

export function ThermalFanCard({ temperatures, jobTargetNozzle, jobTargetBed, jobFanSpeed, online, onSetTemperature, onSetFan }: ThermalFanCardProps) {
  const [channel, setChannel] = useState<FanChannel>("part");
  const [draftFan, setDraftFan] = useState<number | null>(null);
  const fanValue = draftFan ?? (channel === "part" ? (jobFanSpeed ?? 0) : 0);
  const tx = t.printer.workbench.thermal;

  const combos = [
    { label: tx.presetPla, nozzle: 210, bed: 60 },
    { label: tx.presetPetg, nozzle: 240, bed: 75 },
    { label: tx.presetAbs, nozzle: 260, bed: 100 },
    { label: tx.presetSwap, nozzle: 220, bed: 0 },
  ];

  return (
    <section className={cn(panel, "divide-y divide-border overflow-hidden")}>
      <div className="grid grid-cols-2 divide-x divide-border max-[720px]:grid-cols-1 max-[720px]:divide-x-0 max-[720px]:divide-y">
        <Heater
          label={tx.nozzle}
          current={temperatures.nozzle}
          target={jobTargetNozzle ?? temperatures.targetNozzle ?? 0}
          min={temperatures.nozzleLimit?.[0] ?? 0}
          max={temperatures.nozzleLimit?.[1] ?? 320}
          presets={NOZZLE_PRESETS}
          online={online}
          onSet={(temp) => onSetTemperature(temp, null)}
        />
        <Heater
          label={tx.bed}
          current={temperatures.bed}
          target={jobTargetBed ?? temperatures.targetBed ?? 0}
          min={temperatures.bedLimit?.[0] ?? 0}
          max={temperatures.bedLimit?.[1] ?? 110}
          presets={BED_PRESETS}
          online={online}
          onSet={(temp) => onSetTemperature(null, temp)}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-6 py-5">
        <h3 className="text-sm font-semibold">{tx.presetsTitle}</h3>
        <div className="flex flex-wrap items-center gap-2">
          {combos.map((c) => (
            <Button
              key={c.label}
              size="sm"
              variant="ghost"
              disabled={!online}
              className={cn("tabular-nums", pillBtn())}
              onClick={() => void onSetTemperature(c.nozzle, c.bed)}
            >
              {c.label}
            </Button>
          ))}
          <Button size="sm" variant="ghost" disabled={!online} className={pillBtn()} onClick={() => void onSetTemperature(0, 0)}>
            <Snowflake />
            {tx.coolDown}
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-4 px-6 py-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Fan
              className={cn("size-4 text-muted-foreground", fanValue > 0 && "animate-spin motion-reduce:animate-none")}
              style={{ animationDuration: fanValue > 60 ? "1.1s" : "2.4s" }}
            />
            {tx.fanTitle}
            <span className="font-num font-normal text-muted-foreground">{fanValue}%</span>
          </h3>
          <div className="flex items-center gap-1.5" role="group" aria-label={tx.fanTitle}>
            {(["part", "aux", "box"] as const).map((ch) => (
              <Button
                key={ch}
                size="sm"
                variant="ghost"
                aria-pressed={channel === ch}
                className={pillBtn(channel === ch ? "active" : "default")}
                onClick={() => {
                  setChannel(ch);
                  setDraftFan(null);
                }}
              >
                {tx.fanChannels[ch]}
              </Button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-4">
          <Slider
            min={0}
            max={100}
            step={5}
            disabled={!online}
            value={[fanValue]}
            thumbLabel={tx.fanTitle}
            onValueChange={([v]) => setDraftFan(v ?? 0)}
            onValueCommit={([v]) => void onSetFan(v ?? 0, channel)}
            className="flex-1"
          />
          <div className="flex gap-1.5">
            {FAN_PRESETS.map((pct) => (
              <Button
                key={pct}
                size="sm"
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

interface HeaterProps {
  label: string;
  current: number | null;
  /** 0 means off. */
  target: number;
  min: number;
  max: number;
  presets: number[];
  online: boolean;
  onSet: (temp: number) => Promise<void>;
}

/** One heater: what it reads now, where it is going, and the ways to change it. */
function Heater({ label, current, target, min, max, presets, online, onSet }: HeaterProps) {
  const [draft, setDraft] = useState("");
  const tx = t.printer.workbench.thermal;
  const at = (temp: number) => Math.max(0, Math.min(100, (temp / max) * 100));

  const apply = () => {
    const parsed = Number(draft);
    if (!draft.trim() || !Number.isFinite(parsed)) return;
    setDraft("");
    void onSet(Math.max(min, Math.min(max, Math.round(parsed))));
  };

  return (
    <div className="flex flex-col gap-5 p-6">
      <div>
        <h3 className="text-sm font-semibold">{label}</h3>
        <p className="mt-1 flex items-baseline gap-3">
          <span className="font-num text-5xl leading-none tracking-tight">{current !== null ? `${current}°` : "—"}</span>
          <span className="text-sm text-muted-foreground tabular-nums">{target > 0 ? tx.target(target) : tx.off}</span>
        </p>
      </div>

      {/* The bar is the whole range of the heater; the tick is where it is going. */}
      <div>
        <div className="relative h-2 rounded-full bg-muted" aria-hidden="true">
          <div className="h-full rounded-full bg-orange-500 transition-[width] duration-500" style={{ width: `${at(current ?? 0)}%` }} />
          {target > 0 && (
            <span
              className="absolute -top-1 h-4 w-0.5 -translate-x-1/2 rounded-full bg-foreground transition-[left] duration-500"
              style={{ left: `${at(target)}%` }}
            />
          )}
        </div>
        <p className="mt-2 flex justify-between text-xs text-muted-foreground tabular-nums" aria-hidden="true">
          <span>0°</span>
          <span>{max}°</span>
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {presets
          .filter((v) => v <= max)
          .map((temp) => (
            <Button
              key={temp}
              size="sm"
              variant="ghost"
              disabled={!online}
              aria-pressed={target === temp}
              className={cn("tabular-nums", pillBtn(target === temp ? "active" : "default"))}
              onClick={() => void onSet(temp)}
            >
              {temp === 0 ? tx.off : `${temp}°`}
            </Button>
          ))}
        <form
          className="flex min-w-36 flex-1 gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            apply();
          }}
        >
          <Input
            type="number"
            min={min}
            max={max}
            disabled={!online}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={tx.other}
            aria-label={`${label}: ${tx.limitHint(min, max)}`}
            className={cn("h-8 min-w-0 flex-1 font-num text-sm", pillInput)}
          />
          {draft.trim() !== "" && (
            <Button type="submit" size="sm" variant="ghost" disabled={!online} className={pillBtn("active")}>
              {tx.apply}
            </Button>
          )}
        </form>
      </div>
    </div>
  );
}
