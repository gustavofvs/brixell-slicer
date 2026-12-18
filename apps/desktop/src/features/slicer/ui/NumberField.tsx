import { useId, useState } from "react";

interface Props {
  label: string;
  value: number;
  onCommit: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** Digits shown when not editing. */
  digits?: number;
  className?: string;
  /** Keep the label for screen readers only, when it is already shown nearby. */
  hideLabel?: boolean;
}

/**
 * A number box that only applies the value on Enter or when leaving the box,
 * so typing "1" on the way to "12" does not move the part around.
 * Out-of-range values are clamped instead of rejected.
 */
export function NumberField(props: Props) {
  // Re-mount when the outside value changes, so the draft never goes stale.
  return <Field key={props.value} {...props} />;
}

function Field({ label, value, onCommit, min, max, step = 1, unit, digits = 2, className = "", hideLabel = false }: Props) {
  const id = useId();
  const shown = Number.isInteger(value) ? String(value) : value.toFixed(digits).replace(/\.?0+$/, "");
  const [draft, setDraft] = useState(shown);

  const commit = () => {
    const parsed = Number(draft.replace(",", "."));
    if (draft.trim() === "" || !Number.isFinite(parsed)) {
      setDraft(shown);
      return;
    }
    let next = parsed;
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    if (next !== value) onCommit(next);
    else setDraft(shown);
  };

  return (
    <label htmlFor={id} className={`flex min-w-0 flex-col gap-1 text-xs text-muted ${className}`}>
      {hideLabel ? <span className="sr-only">{label}</span> : label}
      <span className="flex h-8 items-center rounded-lg border border-border bg-surface-sunken px-2.5 focus-within:border-accent">
        <input
          id={id}
          inputMode="decimal"
          className="w-full min-w-0 bg-transparent text-sm text-fg tabular-nums outline-none"
          value={draft}
          step={step}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              setDraft(shown);
              e.currentTarget.blur();
            }
          }}
        />
        {unit && <span className="ml-1 shrink-0 text-xs text-muted">{unit}</span>}
      </span>
    </label>
  );
}
