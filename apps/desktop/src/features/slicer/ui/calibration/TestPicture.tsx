import { RadioGroup as RadioPrimitive } from "radix-ui";
import type { CSSProperties, ReactNode } from "react";
import { t } from "@/i18n";
import { readableOn } from "@/lib/color";
import { cn } from "@/lib/utils";
import { calibrationValueText } from "../../calibrationText";
import type { CalibrationKind, CalibrationLevel } from "../../calibration";

interface Props {
  kind: CalibrationKind;
  levels: readonly CalibrationLevel[];
  /** Of the plastic it is printed in. */
  color: string;
  /** Height of the print, mm. */
  height: number;
  chosen?: number | null;
  /** Without it the picture only shows what will be printed. */
  onChoose?: (level: number) => void;
}

/** Light from the left on the plastic, and the lines of its layers. */
const plastic = (color: string, round = false): CSSProperties => ({
  backgroundColor: color,
  color: readableOn(color),
  backgroundImage: `repeating-linear-gradient(0deg, rgb(0 0 0 / 0.09) 0 1px, transparent 1px 4px), linear-gradient(90deg, ${
    round ? "rgb(0 0 0 / 0.3), rgb(255 255 255 / 0.24) 32%, rgb(0 0 0 / 0.06) 62%, rgb(0 0 0 / 0.4)" : "rgb(255 255 255 / 0.16), transparent 45%, rgb(0 0 0 / 0.16)"
  })`,
});

/** The tower's slope, wider at the top of each block, like the printed one. */
const SLOPE = "polygon(0 0, 100% 0, 68% 100%, 0 100%)";

/**
 * The test as it comes off the printer, with the same numbers. Each level is
 * a choice: the person points at the drawing instead of measuring the print.
 */
export function TestPicture({ kind, levels, color, height, chosen = null, onChoose }: Props) {
  const numbered = levels.every((l) => l.label !== "");
  if (!numbered) return <PlainTower kind={kind} levels={levels} color={color} height={height} chosen={chosen} />;
  const flat = kind === "flow";
  const body = levels.map((level, i) => (
    <Level key={i} index={i} level={level} kind={kind} chosen={chosen} pick={!!onChoose}>
      <Slice kind={kind} color={color} label={level.label} first={i === 0} last={i === levels.length - 1} tall={levels.length <= 6} />
    </Level>
  ));
  const className = flat ? "grid grid-cols-3 gap-2.5" : "flex w-fit flex-col-reverse items-center";
  const frame = (inner: ReactNode) => (
    <div className="flex flex-col items-center">
      {inner}
      {!flat && <span aria-hidden="true" className="h-1.5 w-44 rounded-full bg-foreground/12" />}
    </div>
  );
  if (!onChoose) return frame(<div role="img" aria-label={t.calibration.parts[kind === "flow" ? "tiles" : kind]} className={className}>{body}</div>);
  return frame(
    <RadioPrimitive.Root
      aria-label={t.calibration.pickTitle[kind]}
      value={chosen === null ? "" : String(chosen)}
      onValueChange={(v) => onChoose(Number(v))}
      className={className}
    >
      {body}
    </RadioPrimitive.Root>,
  );
}

function Level({ index, level, kind, chosen, pick, children }: { index: number; level: CalibrationLevel; kind: CalibrationKind; chosen: number | null; pick: boolean; children: ReactNode }) {
  if (!pick) return <div aria-hidden="true">{children}</div>;
  const on = chosen === index;
  return (
    <RadioPrimitive.Item
      value={String(index)}
      aria-label={kind === "temperature" || kind === "flow" ? calibrationValueText(kind, level.value) : t.calibration.level(level.label)}
      className={cn(
        "relative outline-none transition-[opacity,transform,filter] duration-150 ease-out-soft hover:z-10 hover:brightness-110 focus-visible:z-20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-[0.98]",
        chosen !== null && !on && "opacity-45 hover:opacity-80",
        on && "z-10 scale-[1.06]",
      )}
    >
      {children}
    </RadioPrimitive.Item>
  );
}

function Slice({ kind, color, label, first, last, tall }: { kind: CalibrationKind; color: string; label: string; first: boolean; last: boolean; tall: boolean }) {
  const h = tall ? "h-11" : "h-8";
  const text = "text-sm font-bold tabular-nums";
  switch (kind) {
    case "flow":
      return (
        <span style={plastic(color)} className={cn("flex size-15 items-center justify-center rounded-md shadow-card", text)}>
          {label}
        </span>
      );
    case "temperature":
      return (
        <span style={{ ...plastic(color), clipPath: SLOPE }} className={cn("flex w-32 items-center pl-7", h, text)}>
          {label}
        </span>
      );
    case "pressureAdvance":
      return (
        <span style={plastic(color)} className={cn("flex w-32 items-center justify-center", h, last && "rounded-t-sm", text)}>
          {label}
        </span>
      );
    case "maxSpeed":
      return (
        <span style={plastic(color, true)} className={cn("flex w-28 items-center justify-center", h, last && "rounded-t-sm", text)}>
          {label}
        </span>
      );
    case "retraction":
      return (
        <span className="flex flex-col">
          <span className="flex w-40 justify-between px-1">
            <span style={plastic(color)} className={cn("flex w-10 items-center justify-center", h, last && "rounded-t-sm", text)}>
              {label}
            </span>
            <span style={plastic(color)} className={cn("w-10", h, last && "rounded-t-sm")} />
          </span>
          {first && <span style={plastic(color)} className="h-2 w-40 rounded-sm" />}
        </span>
      );
  }
}

/** More levels than there is room for numbers: a plain tower with a ruler. */
function PlainTower({ kind, levels, color, height, chosen }: Omit<Props, "onChoose">) {
  const level = chosen == null ? undefined : levels[chosen];
  const ticks = Array.from({ length: Math.floor(height / 10) + 1 }, (_, i) => i * 10);
  return (
    <div role="img" aria-label={t.calibration.parts[kind === "flow" ? "tiles" : kind]} className="relative h-72 w-40">
      <div style={plastic(color, kind === "maxSpeed")} className={cn("absolute inset-y-0 right-0 rounded-t-sm", kind === "retraction" ? "w-28 [clip-path:polygon(0_0,30%_0,30%_96%,70%_96%,70%_0,100%_0,100%_100%,0_100%)]" : "w-28")} />
      {ticks.map((mm) => (
        <span key={mm} style={{ bottom: `${(mm / height) * 100}%` }} className="absolute left-0 flex w-11 translate-y-1/2 items-center justify-end gap-1 text-[10px] text-muted-foreground tabular-nums">
          {mm}
          <span className="h-px w-2 bg-border-strong" />
        </span>
      ))}
      {level && (
        <span
          style={{ bottom: `${((level.from + (levels[1]!.from - levels[0]!.from) / 2) / height) * 100}%` }}
          className="absolute right-0 h-0.5 w-32 translate-y-1/2 rounded-full bg-primary shadow-[0_0_0_2px_var(--background)] transition-[bottom] duration-200 ease-out-soft"
        />
      )}
    </div>
  );
}
