import { useRef, useState } from "react";
import { RadioGroup as RadioPrimitive } from "radix-ui";
import { cn } from "@/lib/utils";

export interface Stop {
  value: string;
  label: string;
}

/**
 * A slider whose stops are options, not numbers: drag the thumb or click a stop, arrow
 * keys go from one to the next. Lives inside a RadioGroup, so a setting that matches no
 * stop has no thumb instead of a wrong one. The plate is only told when the drag ends.
 */
export function StopSlider({ stops, value, onPick, onDrag }: { stops: Stop[]; value: string | null; onPick: (value: string) => void; onDrag: (value: string | null) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<number | null>(null);
  const picked = stops.findIndex((s) => s.value === value);
  const at = held ?? picked;
  const last = Math.max(1, stops.length - 1);

  const under = (x: number) => {
    const box = track.current!.getBoundingClientRect();
    return Math.min(stops.length - 1, Math.max(0, Math.round(((x - box.left) / (box.width || 1)) * last)));
  };
  const hold = (i: number | null) => {
    setHeld(i);
    onDrag(i === null ? null : stops[i]!.value);
  };

  return (
    <div
      className="touch-none px-2.5 py-1"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        hold(under(e.clientX));
      }}
      onPointerMove={(e) => {
        if (held === null) return;
        const i = under(e.clientX);
        if (i !== held) hold(i);
      }}
      onPointerUp={() => {
        if (held === null) return;
        if (held !== picked) onPick(stops[held]!.value);
        hold(null);
      }}
      onPointerCancel={() => hold(null)}
    >
      <div ref={track} className="relative h-6">
        <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full bg-foreground/12">
          <span
            className="block size-full origin-left bg-foreground/75 transition-transform duration-200 ease-out-soft motion-reduce:transition-none"
            style={{ transform: `scaleX(${Math.max(0, at) / last})` }}
          />
        </span>
        {stops.map((s, i) => (
          <RadioPrimitive.Item
            key={s.value}
            value={s.value}
            aria-label={s.label}
            className="group/stop absolute top-0 flex size-6 -translate-x-1/2 items-center justify-center rounded-full outline-none focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
            style={{ left: `${(i / last) * 100}%` }}
          >
            <span className={cn("size-1.5 rounded-full transition-colors duration-150 group-hover/stop:bg-foreground", i <= at ? "bg-foreground" : "bg-foreground/40")} />
          </RadioPrimitive.Item>
        ))}
        {/* As wide as the track, so moving it by its own width goes from end to end. */}
        <span
          aria-hidden="true"
          className={cn("pointer-events-none absolute inset-0 z-10 transition-[transform,opacity] duration-200 ease-out-soft motion-reduce:transition-none", at < 0 && "opacity-0")}
          style={{ transform: `translateX(${(Math.max(0, at) / last) * 100}%)` }}
        >
          <span
            className={cn(
              "absolute top-1/2 left-0 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-border bg-white shadow-[0_1px_4px_rgb(0_0_0/0.35)] transition-transform duration-150",
              held !== null && "scale-115",
            )}
          />
        </span>
      </div>
    </div>
  );
}
