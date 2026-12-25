import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { SettingValue } from "../../types";

/**
 * Small drawings of what each option prints, so a pattern is picked by its look and not by its
 * name. All drawn here, in code: 48 × 48, plastic in the text color, what changes in the accent.
 */

type Point = readonly [number, number];
const S = 48;

const line = (points: readonly Point[], closed = false) => `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}${closed ? "Z" : ""}`;

/** Parallel lines across the box at `angle` degrees, `gap` apart, moved by `shift` of a gap. */
function hatch(angle: number, gap: number, shift = 0): string {
  const a = (angle * Math.PI) / 180;
  const [dx, dy] = [Math.cos(a), -Math.sin(a)];
  const n = Math.ceil(40 / gap);
  let d = "";
  for (let i = -n; i <= n; i++) {
    const o = (i + shift) * gap;
    const [cx, cy] = [24 - dy * o, 24 + dx * o];
    d += line([
      [cx - dx * 40, cy - dy * 40],
      [cx + dx * 40, cy + dy * 40],
    ]);
  }
  return d;
}

function hexagons(r: number): string {
  let d = "";
  const [w, h] = [r * Math.sqrt(3), r * 1.5];
  for (let row = -1; row * h < S + r; row++) {
    for (let col = -1; col * w < S + w; col++) {
      const [cx, cy] = [col * w + (row % 2 ? w / 2 : 0), row * h];
      d += line(
        Array.from({ length: 6 }, (_, k) => [cx + r * Math.sin((k * Math.PI) / 3), cy + r * Math.cos((k * Math.PI) / 3)] as const),
        true,
      );
    }
  }
  return d;
}

function waves(gap: number, height: number, length: number, square = false): string {
  let d = "";
  for (let y = -gap; y < S + gap * 2; y += gap) {
    const flip = Math.round(y / gap) % 2 ? -1 : 1;
    const points: Point[] = [];
    for (let x = -2; x <= S + 2; x += square ? 1 : 2) {
      const s = Math.sin((x / length) * 2 * Math.PI) * flip;
      points.push([x, y + height * (square ? Math.max(-1, Math.min(1, s * 1.9)) : s)]);
    }
    d += line(points);
  }
  return d;
}

function rings(gap: number): string {
  let d = "";
  for (let i = gap; i < 22; i += gap) {
    const r = Math.max(1, 9 - i / 2);
    const [a, b] = [i + r, S - i - r];
    if (b <= a) break;
    d += `M${a} ${i}H${b}A${r} ${r} 0 0 1 ${S - i} ${a}V${b}A${r} ${r} 0 0 1 ${b} ${S - i}H${a}A${r} ${r} 0 0 1 ${i} ${b}V${a}A${r} ${r} 0 0 1 ${a} ${i}Z`;
  }
  return d;
}

const LIGHTNING = "M0 14 9 18 14 27 24 30M14 27 11 38 14 48M48 9 38 14 33 23 24 30M38 14 34 4M24 30 27 39 37 42 48 38M27 39 23 48M9 18 13 7 9 0";

/** Lines of a layer: `now` is the one on top, `below` the one under it. */
interface Fill {
  now: string;
  below?: string;
  /** Fills in one direction, first line to last: shown as a fade. */
  sweep?: boolean;
  width?: number;
}

/** `gap` between lines; a solid surface uses a small one. */
function fill(pattern: string, gap: number, turn = 0): Fill {
  const a = 45 + turn;
  switch (pattern) {
    case "rectilinear":
    case "zig-zag":
    case "default":
      return { now: hatch(a, gap), below: hatch(a + 90, gap) };
    case "alignedrectilinear":
      return { now: hatch(a, gap) };
    case "monotonic":
      return { now: hatch(a, gap), sweep: true };
    case "monotonicline":
      return { now: hatch(a, gap * 1.35), sweep: true, width: 1.1 };
    case "grid":
    case "rectilinear-grid":
      return { now: hatch(a, gap * 1.3) + hatch(a + 90, gap * 1.3) };
    case "line":
      return { now: hatch(a - 12, gap * 1.2), below: hatch(a + 12, gap * 1.2) };
    case "triangles":
      return { now: hatch(turn, gap * 1.6) + hatch(60 + turn, gap * 1.6) + hatch(120 + turn, gap * 1.6) };
    case "tri-hexagon":
      return { now: hatch(turn, gap * 1.8, 0.5) + hatch(60 + turn, gap * 1.8, 0.5) + hatch(120 + turn, gap * 1.8, 0.5) };
    case "cubic":
      return { now: hatch(turn, gap * 1.8, 0.22) + hatch(60 + turn, gap * 1.8, 0.22) + hatch(120 + turn, gap * 1.8, 0.22) };
    case "adaptivecubic":
      return { now: `${hatch(45, gap * 3)}${hatch(135, gap * 3)}M12 0 0 12M24 0 0 24M36 48 48 36M24 48 48 24M36 0 48 12M24 0 48 24M12 48 0 36M24 48 0 24M6 0 0 6M42 48 48 42M42 0 48 6M6 48 0 42` };
    case "gyroid":
      return { now: waves(gap * 1.15, gap * 0.42, gap * 3.2) };
    case "honeycomb":
      return { now: hexagons(gap * 0.95) };
    case "3dhoneycomb":
      return { now: waves(gap * 1.15, gap * 0.36, gap * 2.6, true) };
    case "crosshatch":
      return { now: hatch(0, gap), below: hatch(90, gap) };
    case "concentric":
      return { now: rings(gap * 0.8) };
    case "lightning":
      return { now: LIGHTNING, width: 1.8 };
    case "rectilinear_interlaced":
      return { now: hatch(0, gap), below: hatch(90, gap) };
    case "auto":
      return { now: hatch(0, gap) };
    default:
      return { now: "" };
  }
}

function Pattern({ pattern, gap, turn, wall = true }: { pattern: string; gap: number; turn?: number; wall?: boolean }) {
  const id = useId();
  const { now, below, sweep, width = 1.5 } = fill(pattern, gap, turn);
  return (
    <>
      <defs>
        <clipPath id={`${id}c`}>
          <rect x="4" y="4" width="40" height="40" rx="7" />
        </clipPath>
        {sweep && (
          <linearGradient id={`${id}g`} gradientUnits="userSpaceOnUse" x1="8" y1="8" x2="40" y2="40">
            <stop offset="0" stopColor="currentColor" stopOpacity="0.95" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0.28" />
          </linearGradient>
        )}
      </defs>
      <g clipPath={`url(#${id}c)`} fill="none" strokeWidth={width} strokeLinejoin="round">
        {below && <path d={below} stroke="currentColor" opacity="0.25" />}
        <path d={now} stroke={sweep ? `url(#${id}g)` : "currentColor"} opacity={sweep ? 1 : 0.85} />
      </g>
      {wall && <rect x="4" y="4" width="40" height="40" rx="7" fill="none" stroke="currentColor" strokeWidth="2" />}
    </>
  );
}

const ACCENT = "text-primary dark:text-ring";

/** Plastic seen from the side: a filled shape with its layer lines. */
function Plastic({ d, layers = true }: { d: string; layers?: boolean }) {
  const id = useId();
  return (
    <>
      <path d={d} fill="currentColor" opacity="0.2" />
      {layers && (
        <>
          <clipPath id={id}>
            <path d={d} />
          </clipPath>
          <path clipPath={`url(#${id})`} d="M0 8H48M0 12H48M0 16H48M0 20H48M0 24H48M0 28H48M0 32H48M0 36H48M0 40H48" stroke="currentColor" strokeWidth="0.8" opacity="0.3" />
        </>
      )}
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" opacity="0.75" />
    </>
  );
}

const BED = <path d="M4 44H44" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity="0.4" />;
const Accent = ({ d, filled = false, width = 2.4 }: { d: string; filled?: boolean; width?: number }) => (
  <path className={ACCENT} d={d} fill={filled ? "currentColor" : "none"} stroke={filled ? "none" : "currentColor"} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
);
const Dots = ({ at, faint = false }: { at: readonly Point[]; faint?: boolean }) => (
  <g className={ACCENT} fill="currentColor" opacity={faint ? 0.4 : 1}>
    {at.map(([x, y]) => (
      <circle key={`${x},${y}`} cx={x} cy={y} r="2" />
    ))}
  </g>
);

const CUP = "M9 11C9 4 39 4 39 11V38C39 45 9 45 9 38Z";
const ROWS = [16, 21, 26, 31, 36];

function Seam({ option }: { option: string }) {
  const scattered: Point[] = [[14, 16], [31, 21], [20, 26], [35, 31], [16, 36]];
  return (
    <>
      <Plastic d={CUP} />
      <ellipse cx="24" cy="11" rx="15" ry="5" fill="none" stroke="currentColor" strokeWidth="1.6" opacity="0.75" />
      {option === "aligned" && <Dots at={ROWS.map((y) => [28, y] as const)} />}
      {option === "nearest" && <Dots at={ROWS.map((y, i) => [[15, 17, 15, 32, 33][i]!, y] as const)} />}
      {option === "random" && <Dots at={scattered} />}
      {option === "back" && (
        <>
          <Dots at={[[24, 6.5]]} />
          <Dots at={ROWS.map((y) => [24, y] as const)} faint />
        </>
      )}
    </>
  );
}

function Ironing({ option }: { option: string }) {
  return (
    <>
      <Plastic d="M5 44V26H24V12H43V44Z" />
      {option !== "no ironing" && <Accent d="M25 12H42" width={3.4} />}
      {(option === "top" || option === "solid") && <Accent d="M6 26H23" width={3.4} />}
      {option === "solid" && <Accent d="M8 38H40M27 19H40" width={2} />}
    </>
  );
}

function Generator({ option }: { option: string }) {
  const wedge = "M4 24 44 9V39Z";
  return (
    <>
      <path d={wedge} fill="currentColor" opacity="0.12" />
      <path d={wedge} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" opacity="0.6" />
      {option === "arachne" ? <Accent filled d="M9 23.4 42 14V20L9 24ZM9 24 42 28V34L9 24.6ZM22 23.4 42 22V26L22 24.6Z" /> : <Accent d="M20 21.6 41 14M20 26.4 41 34M31 21.4 41 18.4M31 26.6 41 29.6" width={2.8} />}
    </>
  );
}

function WallOrder({ option }: { option: string }) {
  const out = option.startsWith("outer");
  return (
    <>
      <path d="M6 44V22A16 16 0 0 1 22 6H44" fill="none" stroke="currentColor" strokeWidth="6" opacity={0.75} className={out ? ACCENT : undefined} />
      <path d="M16 44V26A10 10 0 0 1 26 16H44" fill="none" stroke="currentColor" strokeWidth="6" opacity={0.75} className={out ? undefined : ACCENT} />
      <text x="34" y="38" textAnchor="middle" fontSize="15" fontWeight="600" fill="currentColor">
        {out ? "1→" : "←1"}
      </text>
    </>
  );
}

function Direction({ option }: { option: string }) {
  const ccw = "M34.6 13.4A15 15 0 1 0 39 24M34.6 13.4 27.6 12.4M34.6 13.4 33.2 20.2";
  return (
    <>
      <circle cx="24" cy="24" r="7" fill="currentColor" opacity="0.2" />
      {option !== "cw" && <Accent d={ccw} />}
      {option === "cw" && (
        <g transform="matrix(-1 0 0 1 48 0)">
          <Accent d={ccw} />
        </g>
      )}
      {option === "auto" && (
        <text x="24" y="28.5" textAnchor="middle" fontSize="12" fontWeight="700" fill="currentColor">
          A
        </text>
      )}
    </>
  );
}

const TABLE = "M5 6H43V14H15V44H5Z";
const TRUNK = "M30 44V34M30 34 22 24V17M30 34 30 17M30 34 39 24V17";
const POSTS = "M21 17V44M26 17V44M31 17V44M36 17V44M41 17V44";

function Support({ option }: { option: string }) {
  const painted = option.includes("manual");
  return (
    <>
      {BED}
      <Plastic d={TABLE} layers={false} />
      {painted && <path d="M26 14H43" stroke="currentColor" strokeWidth="3.4" className={ACCENT} />}
      {option.startsWith("tree") ? <Accent d={painted ? "M34 44V32M34 32 29 24V18M34 32 40 24V18" : TRUNK} width={2.6} /> : <Accent d={painted ? "M28 18V44M34 18V44M40 18V44" : POSTS} width={1.8} />}
    </>
  );
}

const STYLES: Record<string, ReactNode> = {
  default: <Accent d="M21 17V44M27 17V44M33 17V44M39 17V44M19 17H42" width={1.8} />,
  grid: <Accent d="M20 17V44M27 17V44M34 17V44M41 17V44M20 17H41M20 26H41M20 35H41M20 44H41" width={1.6} />,
  snug: <Accent d="M20 17H42V44H20ZM27 17V44M35 17V44" width={1.8} />,
  tree_slim: <Accent d="M24 17 29 30V44M33 17 29 30M40 17 38 28V44" width={1.8} />,
  tree_strong: <Accent d="M23 17 31 31V43M39 17 31 31" width={5} />,
  tree_hybrid: <Accent d="M20 17V30M25 17V30M30 17V30M18 24H32M25 30V44M40 17 34 32 25 38" width={2} />,
  organic: <Accent d="M21 17C22 28 31 27 31 44M31 17C30 27 31 32 31 44M41 17C40 28 31 28 31 44" width={2.8} />,
};

function Brim({ option }: { option: string }) {
  const outer = option === "outer_only" || option === "outer_and_inner";
  const inner = option === "inner_only" || option === "outer_and_inner";
  return (
    <>
      {outer && <rect x="4" y="4" width="40" height="40" rx="8" className={ACCENT} fill="currentColor" opacity="0.45" />}
      {option === "auto_brim" && <rect x="5" y="5" width="38" height="38" rx="8" className={ACCENT} fill="none" stroke="currentColor" strokeWidth="2.4" strokeDasharray="4 4" />}
      {option === "brim_ears" && (
        <g className={ACCENT} fill="currentColor" opacity="0.5">
          {([[11, 11], [37, 11], [11, 37], [37, 37]] as const).map(([x, y]) => (
            <circle key={`${x}${y}`} cx={x} cy={y} r="7.5" />
          ))}
        </g>
      )}
      <path d="M13 11H35A2 2 0 0 1 37 13V35A2 2 0 0 1 35 37H13A2 2 0 0 1 11 35V13A2 2 0 0 1 13 11ZM24 16A8 8 0 1 0 24 32A8 8 0 1 0 24 16Z" fillRule="evenodd" fill="currentColor" opacity="0.8" className="text-muted-foreground" />
      {inner && <circle cx="24" cy="24" r="6" className={ACCENT} fill="none" stroke="currentColor" strokeWidth="4" opacity="0.7" />}
    </>
  );
}

/** A closed outline around the middle, smooth or rough. */
function outline(r: number, rough: number, square = true): string {
  const n = 64;
  return line(
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * 2 * Math.PI;
      const box = square ? 1 / Math.pow(Math.abs(Math.cos(a)) ** 6 + Math.abs(Math.sin(a)) ** 6, 1 / 6) : 1;
      // A fixed zigzag with an uneven height: the drawing never changes between renders.
      const bump = rough * (i % 2 ? 1 : -1) * (0.55 + 0.45 * Math.sin(i * 7.3));
      return [24 + (r * box + bump) * Math.cos(a), 24 + (r * box + bump) * Math.sin(a)] as const;
    }),
    true,
  );
}

function Fuzzy({ option }: { option: string }) {
  const [out, holes, within] = [option !== "none", option === "all" || option === "allwalls", option === "allwalls"];
  return (
    <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
      <path d={outline(18, out ? 1.7 : 0)} className={out ? ACCENT : undefined} opacity={out ? 1 : 0.75} />
      <path d={outline(13.5, within ? 1.2 : 0)} className={within ? ACCENT : undefined} opacity={within ? 1 : 0.35} />
      <path d={outline(7, holes ? 1.4 : 0, false)} className={holes ? ACCENT : undefined} opacity={holes ? 1 : 0.75} />
    </g>
  );
}

function Noise({ option }: { option: string }) {
  if (option === "voronoi") return <Accent d="M4 14 14 18 20 8 18 4M14 18 16 30 28 32 34 20 20 8M34 20 44 16M28 32 32 44M16 30 6 38 4 38M6 38 12 44" width={1.8} />;
  const at = (x: number): number => {
    const a = (x / 48) * 2 * Math.PI;
    if (option === "classic") return Math.sin(x * 12.9) * 6;
    const s = Math.sin(a * 2) * 6 + Math.sin(a * 5 + 1) * 2.4;
    if (option === "billow") return 5 - Math.abs(s) * 1.5;
    if (option === "ridgedmulti") return Math.abs(s) * 1.5 - 5;
    return s;
  };
  const step = option === "classic" ? 3 : 1;
  const top = Array.from({ length: 40 / step + 1 }, (_, i) => [4 + i * step, 20 + at(4 + i * step)] as const);
  return (
    <>
      <path d={`${line(top)}L44 42H4Z`} fill="currentColor" opacity="0.2" />
      <Accent d={line(top)} />
    </>
  );
}

function Sequence({ option }: { option: string }) {
  const byObject = option === "by object";
  const numbers = byObject ? ["3", "2", "1", "6", "5", "4"] : ["5", "3", "1", "6", "4", "2"];
  return (
    <>
      {BED}
      {numbers.map((n, i) => {
        const [x, y] = [i < 3 ? 6 : 27, 7 + (i % 3) * 12.3];
        const first = byObject ? i < 3 : i % 3 === 2;
        return (
          <g key={n} className={first ? ACCENT : undefined}>
            <rect x={x} y={y} width="15" height="11" rx="2" fill="currentColor" opacity={first ? 0.35 : 0.18} />
            <text x={x + 7.5} y={y + 8.8} textAnchor="middle" fontSize="9" fontWeight="700" fill="currentColor">
              {n}
            </text>
          </g>
        );
      })}
    </>
  );
}

function Scarf({ option }: { option: string }) {
  const joint = (y: number, ramp: boolean) =>
    ramp ? (
      <>
        <path d={`M4 ${y}H34L18 ${y + 10}H4Z`} fill="currentColor" opacity="0.35" />
        <path className={ACCENT} d={`M44 ${y + 10}H20L36 ${y}H44Z`} fill="currentColor" opacity="0.85" />
      </>
    ) : (
      <path d={`M4 ${y}H23V${y + 10}H4ZM25 ${y}H44V${y + 10}H25Z`} fill="currentColor" opacity="0.4" />
    );
  return (
    <>
      {joint(9, option !== "none")}
      {joint(29, option === "all")}
    </>
  );
}

const ART: Record<string, (option: string) => ReactNode> = {
  sparse_infill_pattern: (o) => <Pattern pattern={o} gap={8} />,
  top_surface_pattern: (o) => <Pattern pattern={o} gap={4} />,
  bottom_surface_pattern: (o) => <Pattern pattern={o} gap={4} />,
  internal_solid_infill_pattern: (o) => <Pattern pattern={o} gap={4} />,
  support_base_pattern: (o) => <Pattern pattern={o} gap={8} wall={o === "hollow"} />,
  support_interface_pattern: (o) => <Pattern pattern={o} gap={4.5} wall={false} />,
  ironing_pattern: (o) => <Pattern pattern={o} gap={3.4} />,
  seam_position: (o) => <Seam option={o} />,
  ironing_type: (o) => <Ironing option={o} />,
  wall_generator: (o) => <Generator option={o} />,
  wall_sequence: (o) => <WallOrder option={o} />,
  wall_direction: (o) => <Direction option={o} />,
  support_type: (o) => <Support option={o} />,
  support_style: (o) => (
    <>
      {BED}
      <Plastic d={TABLE} layers={false} />
      {STYLES[o]}
    </>
  ),
  brim_type: (o) => <Brim option={o} />,
  fuzzy_skin: (o) => <Fuzzy option={o} />,
  fuzzy_skin_noise_type: (o) => <Noise option={o} />,
  print_sequence: (o) => <Sequence option={o} />,
  seam_slope_type: (o) => <Scarf option={o} />,
};

/** Settings whose options have a drawing. */
export const hasArt = (id: string) => id in ART;

export function OptionArt({ id, option, className }: { id: string; option: string; className?: string }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className={cn("shrink-0 text-foreground/80", className)}>
      {ART[id]?.(option)}
    </svg>
  );
}

const num = (value: SettingValue | undefined, or: number) => (typeof value === "number" && Number.isFinite(value) ? value : or);

/** Drawings that follow the value of now: how full, how many walls, how thick each layer. */
const LIVE: Record<string, (values: Record<string, SettingValue | undefined>) => ReactNode> = {
  sparse_infill_density: (v) => {
    const density = num(v.sparse_infill_density, 15);
    const pattern = String(v.sparse_infill_pattern ?? "grid");
    return <Pattern pattern={density <= 0 ? "none" : pattern} gap={Math.min(20, Math.max(2.2, 120 / Math.max(density, 1)))} />;
  },
  infill_direction: (v) => <Pattern pattern={String(v.sparse_infill_pattern ?? "grid")} gap={8} turn={num(v.infill_direction, 45) - 45} />,
  wall_loops: (v) => {
    const loops = Math.min(8, Math.max(0, num(v.wall_loops, 2)));
    return (
      <>
        <Pattern pattern="alignedrectilinear" gap={7} wall={false} />
        <rect x="4" y="4" width="40" height="40" rx="7" className="text-popover" fill="currentColor" opacity="0.35" />
        {Array.from({ length: loops }, (_, i) => (
          <rect key={i} x={4 + i * 2.6} y={4 + i * 2.6} width={40 - i * 5.2} height={40 - i * 5.2} rx={Math.max(1, 7 - i)} className={ACCENT} fill="none" stroke="currentColor" strokeWidth="1.7" />
        ))}
      </>
    );
  },
  layer_height: (v) => {
    const step = Math.min(12, Math.max(1.6, num(v.layer_height, 0.2) * 22));
    const rows = Math.floor(38 / step);
    return (
      <g className={ACCENT} fill="currentColor">
        {Array.from({ length: rows }, (_, i) => {
          const y = 44 - (i + 1) * step;
          const x = 44 - Math.sqrt(Math.max(0, 38 * 38 - (44 - y - step / 2) ** 2));
          return <rect key={i} x={x} y={y} width={44 - x} height={step * 0.86} rx={Math.min(2, step / 3)} opacity="0.75" />;
        })}
      </g>
    );
  },
  top_shell_layers: (v) => <Shell layers={num(v.top_shell_layers, 4)} top />,
  bottom_shell_layers: (v) => <Shell layers={num(v.bottom_shell_layers, 3)} />,
  support_threshold_angle: (v) => {
    const a = (Math.min(89, Math.max(1, num(v.support_threshold_angle, 30))) * Math.PI) / 180;
    const [x, y] = [8 + 34 * Math.cos(a), 42 - 34 * Math.sin(a)];
    return (
      <>
        <path d={`M8 42H42A34 34 0 0 0 ${x} ${y}Z`} className={ACCENT} fill="currentColor" opacity="0.35" />
        <path d="M8 42H43" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" opacity="0.6" />
        <Accent d={`M8 42 ${x} ${y}`} />
      </>
    );
  },
};

function Shell({ layers, top = false }: { layers: number; top?: boolean }) {
  const n = Math.min(10, Math.max(0, layers));
  return (
    <>
      <Pattern pattern="alignedrectilinear" gap={8} />
      <g className={ACCENT} fill="currentColor">
        {Array.from({ length: n }, (_, i) => (
          <rect key={i} x="6" width="36" height="2" rx="1" y={top ? 6 + i * 2.9 : 40 - i * 2.9} />
        ))}
      </g>
    </>
  );
}

export const hasLiveArt = (id: string) => id in LIVE;

export function LiveArt({ id, values, className }: { id: string; values: Record<string, SettingValue | undefined>; className?: string }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className={cn("shrink-0 text-foreground/80", className)}>
      {LIVE[id]?.(values)}
    </svg>
  );
}
