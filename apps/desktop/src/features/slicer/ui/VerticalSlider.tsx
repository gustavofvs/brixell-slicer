import { useRef } from "react";

interface Props {
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
  label: string;
  valueText: string;
}

/** A tall slider (top = highest layer), drawn by us so it looks the same on macOS and Windows. */
export function VerticalSlider({ min, max, value, onChange, label, valueText }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const span = Math.max(1, max - min);
  const pct = ((value - min) / span) * 100;

  const fromPointer = (clientY: number) => {
    const r = track.current?.getBoundingClientRect();
    if (!r) return;
    const t = 1 - (clientY - r.top) / r.height;
    onChange(Math.round(min + Math.min(1, Math.max(0, t)) * span));
  };

  return (
    <div
      ref={track}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        fromPointer(e.clientY);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) fromPointer(e.clientY);
      }}
      onWheel={(e) => onChange(Math.min(max, Math.max(min, value + (e.deltaY < 0 ? 1 : -1))))}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 10 : 1;
        if (e.key === "ArrowUp" || e.key === "ArrowRight") onChange(Math.min(max, value + step));
        else if (e.key === "ArrowDown" || e.key === "ArrowLeft") onChange(Math.max(min, value - step));
        else if (e.key === "Home") onChange(min);
        else if (e.key === "End") onChange(max);
        else return;
        e.preventDefault();
      }}
      className="relative h-full w-8 touch-none"
    >
      <div className="absolute inset-y-0 left-1/2 w-1.5 -translate-x-1/2 rounded-full bg-white/10" />
      <div className="absolute bottom-0 left-1/2 w-1.5 -translate-x-1/2 rounded-full bg-gradient-to-t from-accent-strong to-accent" style={{ height: `${pct}%` }} />
      <div
        className="absolute left-1/2 size-5 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-white bg-accent shadow-[0_0_0_4px_oklch(0.7_0.19_292/0.25)]"
        style={{ bottom: `${pct}%` }}
      />
    </div>
  );
}
