import { type CSSProperties, type ReactNode, useId } from "react";
import { luminance } from "@/lib/color";
import { cn } from "@/lib/utils";
import type { SettingValue } from "../../types";

/** Drawn in the filament of the plate (`.plastic` in styles.css), kept apart from the panel when both are black or white. */
export function plasticStyle(color = "#8a8a94"): CSSProperties {
  const light = luminance(color) ?? 0.3;
  return { "--filament": color, "--keep-on-dark": light < 0.12 ? "38%" : "84%", "--keep-on-light": light > 0.5 ? "52%" : "90%" } as CSSProperties;
}

/** The lines of an infill, crossing both ways: closer together the denser it is. */
function InfillLines({ width, height, density, pitch, stroke }: { width: number; height: number; density: number; pitch: number; stroke: number }) {
  if (density <= 0) return null;
  const gap = Math.max(stroke * 1.6, pitch / (density / 100));
  const count = Math.ceil((width + height) / gap) + 1;
  const d = Array.from({ length: count }, (_, i) => {
    const at = (i - 0.5) * gap;
    return `M${at - height} ${height}L${at} 0M${at - height} 0L${at} ${height}`;
  }).join("");
  return <path d={d} fill="none" strokeWidth={stroke} style={{ stroke: "color-mix(in oklab, var(--plastic) 62%, transparent)" }} />;
}

/** Half the width of the dome at a height, both from 0 to 1: straight at the foot, where only walls show, then round, where layers do. */
const dome = (y: number) => (y < 0.2 ? 1 : Math.sqrt(Math.max(0, 1 - ((y - 0.2) / 0.8) ** 2)));

/** So many layers fit the part drawn here, a dome a few millimeters tall. */
const layersIn = (mm: number, tall: number) => Math.min(64, Math.max(4, Math.round(tall / Math.max(0.04, mm))));

const W = 300;
const H = 98;
const R = 108;
const WALL = 4.4;
/** Closed layers under the plate side and over the infill. */
const SHELL = 3;

/**
 * The part the choices make: its skin on the left, cut open on the right. Layer
 * height, walls and infill are the real ones, so each choice can be seen before slicing.
 */
export function PieceFigure({ layer, walls, infill }: { layer: number; walls: number; infill: number }) {
  const id = useId();
  const n = layersIn(layer, 3.8);
  const h = H / n;
  const half = (i: number) => R * dome((i + 0.5) / n);
  const c = W / 2;
  const rows = Array.from({ length: n }, (_, i) => {
    const w = half(i);
    // Closed where nothing prints above it, as a slicer does.
    const above = i + SHELL < n ? half(i + SHELL) : 0;
    const inner = i < SHELL ? 0 : Math.max(0, Math.min(w, above) - Math.max(1, walls) * WALL);
    return { y: H - (i + 1) * h, w, inner };
  });
  const bead = h * (h > 3 ? 0.9 : 0.84);
  return (
    <svg viewBox={`0 0 ${W} ${H + 5}`} className="w-full" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-skin`} gradientUnits="userSpaceOnUse" x1={c - R} x2={c}>
          <stop offset="0" style={{ stopColor: "color-mix(in oklab, var(--plastic) 62%, black)" }} />
          <stop offset="0.5" style={{ stopColor: "var(--plastic)" }} />
          <stop offset="1" style={{ stopColor: "color-mix(in oklab, var(--plastic) 76%, white)" }} />
        </linearGradient>
        <clipPath id={`${id}-inside`}>
          {rows.map((r, i) => r.inner > 0 && <rect key={i} x={c + 2} y={r.y - 0.1} width={r.inner} height={h + 0.2} />)}
        </clipPath>
      </defs>
      <rect x="8" y={H + 1} width={W - 16} height="2" rx="1" fill="currentColor" opacity="0.16" />
      {rows.map((r, i) => (
        <rect key={i} x={c - r.w} y={r.y} width={Math.max(0, r.w - 2)} height={bead} rx={Math.min(bead / 2, 3)} fill={`url(#${id}-skin)`} />
      ))}
      <g clipPath={`url(#${id}-inside)`}>
        <rect x={c} width={R} height={H} style={{ fill: "color-mix(in oklab, var(--plastic) 14%, transparent)" }} />
        <g transform={`translate(${c} 0)`}>
          <InfillLines width={R} height={H} density={infill} pitch={3.6} stroke={1.5} />
        </g>
      </g>
      {rows.map((r, i) => {
        const from = c + 2 + r.inner;
        const solid = Math.max(0, c + r.w - from);
        const count = Math.max(1, Math.round(solid / WALL));
        return Array.from({ length: count }, (_, k) => (
          <rect
            key={`${i}-${k}`}
            x={from + (k * solid) / count}
            y={r.y}
            width={Math.max(0.5, solid / count - 0.7)}
            height={bead}
            rx={Math.min(bead / 2, 1.8)}
            style={{ fill: "var(--plastic)" }}
          />
        ));
      })}
    </svg>
  );
}

/** The same dome, small: what a finish does to a curve. */
export function LayerSteps({ layer }: { layer: number }) {
  const n = layersIn(layer, 1.5);
  const h = 26 / n;
  return (
    <svg viewBox="0 0 40 28" className="w-full max-w-10" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => {
        const w = 18 * dome((i + 0.5) / n);
        return <rect key={i} x={20 - w} y={27 - (i + 1) * h} width={w * 2} height={h * 0.82} rx={Math.min(h * 0.3, 1)} style={{ fill: "var(--plastic)" }} />;
      })}
    </svg>
  );
}

const box = "0 0 64 46";

/** A slice of the part seen from above: its walls and the infill they hold. */
export function StrengthArt({ walls, infill }: { walls: number; infill: number }) {
  const id = useId();
  const pitch = 2.5;
  const inset = Math.max(1, walls) * pitch;
  return (
    <svg viewBox={box} className="w-full max-w-16" aria-hidden="true">
      <clipPath id={id}>
        <rect x={10 + inset} y={2 + inset} width={44 - 2 * inset} height={42 - 2 * inset} rx={Math.max(1, 10 - inset)} />
      </clipPath>
      <g clipPath={`url(#${id})`}>
        <g transform="translate(10 2)">
          <InfillLines width={44} height={42} density={infill} pitch={1.9} stroke={1.1} />
        </g>
      </g>
      {Array.from({ length: Math.max(1, walls) }, (_, k) => {
        const at = (k + 0.5) * pitch;
        return (
          <rect
            key={k}
            x={10 + at}
            y={2 + at}
            width={44 - 2 * at}
            height={42 - 2 * at}
            rx={Math.max(1, 10 - at)}
            fill="none"
            strokeWidth={1.8}
            style={{ stroke: "var(--plastic)" }}
          />
        );
      })}
    </svg>
  );
}

const Plate = () => <rect x="3" y="43.5" width="58" height="1.6" rx="0.8" fill="currentColor" opacity="0.22" />;

const posts = (from: number, to: number, y1: number, y2: number) =>
  Array.from({ length: Math.round((to - from) / 4) + 1 }, (_, i) => `M${from + i * 4} ${y1}V${y2}`).join("");

/** One arm hangs over the plate and the other over the part itself: that is all that tells the choices apart. Dashed while the app decides. */
const supportArt = (id: string) => (
  <>
    <path d="M9 4h46a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H37v15h18a2 2 0 0 1 2 2v13H27V13H9a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" style={{ fill: "var(--plastic)" }} />
    {id === "auto" && <path d={posts(9, 21, 15, 43)} fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="2.8 2.4" opacity="0.6" />}
    {(id === "plate" || id === "everywhere") && <path d={posts(9, 21, 15, 43)} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity="0.55" />}
    {id === "everywhere" && <path d={posts(42, 54, 15, 26)} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity="0.55" />}
  </>
);

/** A thin tall part and the flat rim that holds it down. */
const adhesionArt = (id: string) => (
  <>
    <rect x="24" y="4" width="16" height="39" rx="2" style={{ fill: "var(--plastic)" }} />
    {id === "brim" && <path d="M8 41.2H23M41 41.2H56" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" opacity="0.6" />}
    {id === "auto" && <path d="M14 41.2H23M41 41.2H50" fill="none" stroke="currentColor" strokeWidth="3" strokeDasharray="2.4 2" opacity="0.5" />}
  </>
);

function Scene({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <svg viewBox={box} className={cn("w-full max-w-16 text-foreground", className)} aria-hidden="true">
      <Plate />
      {children}
    </svg>
  );
}

/** Four side by side, with names of different lengths: one size for all. */
export const SupportArt = ({ id }: { id: string }) => <Scene className="max-w-10">{supportArt(id)}</Scene>;
export const AdhesionArt = ({ id }: { id: string }) => <Scene>{adhesionArt(id)}</Scene>;

/** A setting as a number to draw with. */
export const drawn = (value: SettingValue | undefined, fallback: number): number => {
  const n = Number(value ?? fallback);
  return Number.isFinite(n) ? n : fallback;
};

/** Caption of one half of the drawing. */
export const Caption = ({ className, children }: { className?: string; children: ReactNode }) => (
  <span className={cn("absolute top-2.5 text-2xs text-muted-foreground", className)}>{children}</span>
);
