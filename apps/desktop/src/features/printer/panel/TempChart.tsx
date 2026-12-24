import { useMemo } from "react";
import type { TempSample } from "./live";

const W = 320;
const H = 96;
const PAD = 4;

type Key = "nozzle" | "bed";

function path(samples: TempSample[], key: Key | `${Key}Target`, x: (at: number) => number, y: (v: number) => number): string {
  let d = "";
  let open = false;
  for (const s of samples) {
    const v = s[key];
    if (v === null) {
      open = false;
      continue;
    }
    d += `${open ? "L" : "M"}${x(s.at).toFixed(1)} ${y(v).toFixed(1)} `;
    open = true;
  }
  return d.trim();
}

/** Nozzle and bed over the last minutes, with their targets dashed. */
export function TempChart({ samples, label }: { samples: TempSample[]; label: string }) {
  const chart = useMemo(() => {
    const first = samples[0];
    const latest = samples[samples.length - 1];
    if (samples.length < 2 || !first || !latest) return null;
    const from = first.at;
    const to = latest.at;
    const values = samples.flatMap((s) => [s.nozzle, s.bed, s.nozzleTarget, s.bedTarget]).filter((v): v is number => v !== null);
    const top = Math.max(60, ...values) * 1.08;
    const x = (at: number) => PAD + ((at - from) / Math.max(1, to - from)) * (W - PAD * 2);
    const y = (v: number) => H - PAD - (Math.max(0, v) / top) * (H - PAD * 2);
    return {
      nozzle: path(samples, "nozzle", x, y),
      bed: path(samples, "bed", x, y),
      nozzleTarget: path(samples, "nozzleTarget", x, y),
      bedTarget: path(samples, "bedTarget", x, y),
      minutes: Math.round((to - from) / 60_000),
    };
  }, [samples]);

  if (!chart) {
    return <div className="flex h-24 items-center justify-center rounded-xl bg-muted/50 text-xs text-muted-foreground">{label}</div>;
  }
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-24 w-full overflow-visible" role="img" aria-label={label} preserveAspectRatio="none">
      {[0.25, 0.5, 0.75].map((f) => (
        <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} stroke="currentColor" strokeOpacity="0.06" vectorEffect="non-scaling-stroke" />
      ))}
      <path d={chart.nozzleTarget} fill="none" stroke="var(--color-orange-500, #f97316)" strokeOpacity="0.5" strokeDasharray="4 4" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
      <path d={chart.bedTarget} fill="none" stroke="var(--color-sky-500, #0ea5e9)" strokeOpacity="0.5" strokeDasharray="4 4" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
      <path d={chart.bed} fill="none" stroke="var(--color-sky-500, #0ea5e9)" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <path d={chart.nozzle} fill="none" stroke="var(--color-orange-500, #f97316)" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
