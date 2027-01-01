import { useId, useRef, useState } from "react";
import { formatPlain } from "@/lib/format";
import { cn } from "@/lib/utils";

interface Props {
  label: string;
  /** Writes the axis letter at the start of the label in the color of its handle on the plate. */
  axis?: "x" | "y" | "z";
  value: number;
  onCommit: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** Digits shown when not editing; a finer `step` shows its own. */
  digits?: number;
  className?: string;
  /** Keep the label for screen readers only, when it is already shown nearby. */
  hideLabel?: boolean;
  /** Compact OrcaSlicer-style right-aligned inline box. */
  compact?: boolean;
  disabled?: boolean;
}

export const AXIS_TEXT = { x: "text-axis-x", y: "text-axis-y", z: "text-axis-z" } as const;

/**
 * A number box that only applies the value on Enter or when leaving the box,
 * so typing "1" on the way to "12" does not move the part around. Arrow keys
 * step the value (Shift = 10 steps). Out-of-range values are clamped.
 * Built here because Radix and shadcn/ui have no number field; it reuses the
 * shadcn Input look.
 */
export function NumberField({ label, axis, value, onCommit, min, max, step = 1, unit, digits = 2, className = "", hideLabel = false, compact = false, disabled = false }: Props) {
  const id = useId();
  const stepDigits = String(step).split(".")[1]?.length ?? 0;
  const places = Math.max(digits, stepDigits);
  // `+ 0` turns -0 into 0.
  const shown = formatPlain(Number(value.toFixed(places)) + 0, places);
  const [draft, setDraft] = useState(shown);
  // The value changed outside: the draft follows it, and the box keeps the focus.
  const [last, setLast] = useState(shown);
  if (last !== shown) {
    setLast(shown);
    setDraft(shown);
  }
  // Escape leaves the box too, and leaving applies what was typed.
  const dropped = useRef(false);

  const clamp = (n: number) => {
    let next = n;
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    return next;
  };

  const parse = (text: string) => (text.trim() === "" ? NaN : Number(text.replace(",", ".")));

  const commit = () => {
    const cancelled = dropped.current;
    dropped.current = false;
    // Untouched: a value with more digits than the box shows stays as it is.
    if (draft === shown) return;
    setDraft(shown);
    const parsed = parse(draft);
    if (cancelled || !Number.isFinite(parsed)) return;
    const next = clamp(parsed);
    if (next !== value) onCommit(next);
  };

  return (
    <label htmlFor={id} className={cn("flex min-w-0 flex-col gap-1 text-xs text-muted-foreground", className)}>
      {hideLabel ? <span className="sr-only">{label}</span> : axis ? (
        <span>
          <span className={cn("font-semibold", AXIS_TEXT[axis])}>{label.slice(0, 1)}</span>
          {label.slice(1)}
        </span>
      ) : (
        label
      )}
      <span
        className={cn(
          "flex items-center border border-input bg-card shadow-card transition-[border-color,box-shadow] duration-150 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/20 hover:border-border-strong dark:bg-white/[0.03]",
          compact ? "h-7 rounded-md px-2" : "h-8 rounded-lg px-2.5",
          disabled && "opacity-50",
        )}
      >
        <input
          id={id}
          inputMode="decimal"
          disabled={disabled}
          className={cn(
            "w-full min-w-0 bg-transparent text-foreground tabular-nums outline-none",
            compact ? "text-right text-xs font-medium" : "text-sm",
          )}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            else if (e.key === "Escape") {
              dropped.current = true;
              e.currentTarget.blur();
            } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const by = (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
              const typed = draft === shown ? value : parse(draft);
              const next = clamp(Math.round(((Number.isFinite(typed) ? typed : value) + by) / step) * step);
              setDraft(shown);
              if (next !== value) onCommit(Number(next.toFixed(6)));
            }
          }}
        />
        {unit && <span className={cn("ml-1 shrink-0 text-muted-foreground", compact ? "text-[10px]" : "text-xs")}>{unit}</span>}
      </span>
    </label>
  );
}
