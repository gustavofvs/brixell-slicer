import { useId, useState, type KeyboardEvent, type PointerEvent } from "react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import type { BedModel } from "../../slicer/viewport/bedModels";
import type { Spot, Volume } from "./headPosition";

const tx = () => t.printer.workbench.axis;

/** Metal around the printable area, and the front lip that carries the printer's name (mm). */
const RIM = 4;
const LIP = 14;
/** The Kobra 4's own sheet, as its print was drawn: 264 × 276 mm, 12 of them in front. */
const PRINT = { x: -2, y: -12, w: 264, h: 276 };

/** The nozzle glides like the axes do; whoever asked for less motion sees it jump. */
const GLIDE = "transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none";

const ticks = (size: number, every: number) => Array.from({ length: Math.floor(size / every) + 1 }, (_, i) => i * every);

interface PlateMapProps {
  volume: Volume;
  model: BedModel;
  at: Spot | null;
  /** Where the button under the pointer would take the nozzle. */
  target: Spot | null;
  /** Set while the person shows where the nozzle really is. */
  onPlace?: (spot: Spot) => void;
  onCancel?: () => void;
  className?: string;
}

/** The printer's plate seen from above, front edge down, with the nozzle over it. */
export function PlateMap({ volume: [w, d], model, at, target, onPlace, onCancel, className }: PlateMapProps) {
  const id = useId();
  const [aim, setAim] = useState<Spot>(at ?? [w / 2, d / 2]);
  const own = model.texture && w === 260 && d === 260 ? model.texture : null;
  const sheet = own ? PRINT : { x: -RIM, y: -LIP, w: w + RIM * 2, h: d + LIP + RIM };
  const pad = 3;
  // Bed Y grows to the back, drawing Y grows down.
  const up = (y: number) => d - y;
  const r = Math.max(w, d) / 40;
  const place = onPlace ? aim : at;

  const spotOf = (e: PointerEvent<SVGSVGElement>): Spot => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = sheet.x - pad + ((e.clientX - box.left) / box.width) * (sheet.w + pad * 2);
    const y = sheet.y + sheet.h + pad - ((e.clientY - box.top) / box.height) * (sheet.h + pad * 2);
    return [Math.round(Math.min(Math.max(x, 0), w)), Math.round(Math.min(Math.max(y, 0), d))];
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 1 : 10;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (by) setAim(([x, y]) => [Math.min(Math.max(x + by[0]!, 0), w), Math.min(Math.max(y + by[1]!, 0), d)]);
    else if (e.key === "Enter" || e.key === " ") onPlace?.(aim);
    else if (e.key === "Escape") onCancel?.();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <svg
      viewBox={`${sheet.x - pad} ${up(sheet.y + sheet.h) - pad} ${sheet.w + pad * 2} ${sheet.h + pad * 2}`}
      role={onPlace ? "application" : "img"}
      aria-label={onPlace ? tx().placeLabel(...aim) : at ? tx().plateAt(at[0], at[1]) : tx().plateUnknown}
      tabIndex={onPlace ? 0 : undefined}
      ref={onPlace ? focusOnce : undefined}
      onKeyDown={onPlace ? onKeyDown : undefined}
      onPointerMove={onPlace ? (e) => setAim(spotOf(e)) : undefined}
      onClick={onPlace ? () => onPlace(aim) : undefined}
      onPointerDown={onPlace ? (e) => setAim(spotOf(e)) : undefined}
      className={cn("block touch-none rounded-lg outline-none focus-visible:outline-2 focus-visible:outline-ring", onPlace && "cursor-crosshair", className)}
    >
      <defs>
        <radialGradient id={`${id}-sheet`}>
          <stop offset="0" stopColor="#444752" />
          <stop offset="1" stopColor="#2e3038" />
        </radialGradient>
        <pattern id={`${id}-blocked`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="2" height="6" fill="rgba(255,255,255,0.28)" />
        </pattern>
      </defs>

      <rect x={sheet.x} y={up(sheet.y + sheet.h)} width={sheet.w} height={sheet.h} rx="6" fill={`url(#${id}-sheet)`} stroke="#686c79" strokeWidth="1" />
      <g>
        {ticks(w, 10).map((x) => (
          <line key={`x${x}`} x1={x} x2={x} y1={0} y2={d} stroke="#fff" strokeOpacity={x % 50 === 0 ? 0.26 : 0.08} strokeWidth="0.6" />
        ))}
        {ticks(d, 10).map((y) => (
          <line key={`y${y}`} x1={0} x2={w} y1={up(y)} y2={up(y)} stroke="#fff" strokeOpacity={y % 50 === 0 ? 0.26 : 0.08} strokeWidth="0.6" />
        ))}
      </g>
      {model.blocked.map((b) => (
        <rect key={`${b.minX} ${b.minY}`} x={b.minX} y={up(b.maxY)} width={b.maxX - b.minX} height={b.maxY - b.minY} fill={`url(#${id}-blocked)`} />
      ))}
      {own ? (
        <image href={own} x={PRINT.x} y={up(PRINT.y + PRINT.h)} width={PRINT.w} height={PRINT.h} preserveAspectRatio="none" />
      ) : (
        <text x={w / 2} y={d + LIP / 2 + 2.6} textAnchor="middle" fontSize="7.5" fontWeight="600" fill="rgba(255,255,255,0.86)">
          {`${model.maker} ${model.name}`.trim()}
        </text>
      )}

      {place && !onPlace && target && (
        <g data-testid="head-target">
          <line x1={place[0]} y1={up(place[1])} x2={target[0]} y2={up(target[1])} stroke="#93c5fd" strokeWidth="1.6" strokeDasharray="4 3" />
          <circle cx={target[0]} cy={up(target[1])} r={r} fill="none" stroke="#93c5fd" strokeWidth="1.6" strokeDasharray="4 3" />
        </g>
      )}
      {place && (
        <>
          <g className={onPlace ? undefined : GLIDE} style={{ transform: `translateX(${place[0]}px)` }}>
            <line y1={0} y2={d} stroke="#60a5fa" strokeOpacity="0.55" strokeWidth="0.9" />
          </g>
          <g className={onPlace ? undefined : GLIDE} style={{ transform: `translateY(${up(place[1])}px)` }}>
            <line x1={0} x2={w} stroke="#60a5fa" strokeOpacity="0.55" strokeWidth="0.9" />
          </g>
          <g
            data-testid="head"
            className={onPlace ? undefined : GLIDE}
            style={{ transform: `translate(${place[0]}px, ${up(place[1])}px)` }}
          >
            <circle r={r} fill="#2563eb" stroke="#fff" strokeWidth="1.8" strokeDasharray={onPlace ? "4 3" : undefined} />
            <circle r={r * 0.28} fill="#fff" />
          </g>
        </>
      )}
    </svg>
  );
}

function focusOnce(el: SVGSVGElement | null) {
  el?.focus();
}

interface HeightMapProps {
  height: number;
  at: number | null;
  target: number | null;
  className?: string;
}

/** The nozzle over the plate seen from the side. */
export function HeightMap({ height, at, target, className }: HeightMapProps) {
  // Same scale for every printer: 200 units of travel, whatever its height.
  const y = (z: number) => 212 - (z / height) * 200;
  const every = height > 300 ? 100 : 50;
  const nozzle = "M-13 -22 h26 v11 l-9 7 v2 l-2.5 2 h-3 l-2.5 -2 v-2 l-9 -7 z";
  return (
    <svg viewBox="0 -14 92 240" role="img" aria-label={at === null ? tx().heightUnknown : tx().heightAt(at)} className={cn("block", className)}>
      {ticks(height, every).map((z) => (
        <g key={z} className="text-muted-foreground">
          <line x1="26" x2="86" y1={y(z)} y2={y(z)} stroke="currentColor" strokeOpacity="0.28" strokeWidth="0.8" />
          <text x="21" y={y(z) + 3.2} textAnchor="end" fontSize="9" fill="currentColor" className="tabular-nums">
            {z}
          </text>
        </g>
      ))}
      <rect x="26" y="212" width="60" height="6" rx="2" fill="#444752" stroke="#686c79" strokeWidth="0.8" />
      {at !== null && target !== null && (
        <path d={nozzle} fill="none" className="text-primary dark:text-ring" stroke="currentColor" strokeWidth="1.4" strokeDasharray="3 2.5" transform={`translate(56 ${y(target)})`} />
      )}
      {at !== null && (
        <g className={GLIDE} style={{ transform: `translate(56px, ${y(at)}px)` }}>
          <path d={nozzle} fill="#2563eb" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" />
        </g>
      )}
    </svg>
  );
}
