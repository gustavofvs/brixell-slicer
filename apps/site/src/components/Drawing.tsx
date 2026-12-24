import type { CSSProperties, ReactNode } from "react";

/** What a print looks like cut in half, drawn bead by bead: one drawing for each guide, by its number. */
const W = 320;
const H = 200;
const BED = 172;

interface Bead {
  d: string;
  /** Thickness of the line. */
  t: number;
  color?: string;
  dash?: string;
}

const line = (x1: number, x2: number, y: number): string => `M${x1} ${y}H${x2}`;
/** A pile of beads from the bed up. `edge` gives the two sides at each height, from 0 to 1. */
function pile(rows: number, t: number, edge: (h: number, row: number) => [number, number] | null, more?: Partial<Bead>): Bead[] {
  return Array.from({ length: rows }, (_, row): Bead | null => {
    const sides = edge(rows === 1 ? 0 : row / (rows - 1), row);
    const y = BED - t / 2 - row * t;
    return sides && { d: line(sides[0] + t / 2, sides[1] - t / 2, y), t: t - 1.6, ...more };
  }).filter((b) => b !== null);
}

interface Picture {
  beads: Bead[];
  /** Thin lines over or under the beads. */
  pen?: ReactNode;
}

const dome = (cx: number, r: number, h: number): [number, number] => {
  const half = r * Math.sqrt(1 - (h * 0.97) ** 2);
  return [cx - half, cx + half];
};

const PICTURES: Record<string, () => Picture> = {
  // The model on one side, its layers on the other.
  "01": () => ({
    beads: pile(11, 11, (h) => [160, dome(160, 118, h)[1]]),
    pen: <path d="M160 48A118 124 0 0 0 42 172H160M160 48C104 78 88 124 88 172M46 140H160M66 100H160M102 66H160" />,
  }),
  // Triangles of an STL and the print they become.
  "02": () => ({
    beads: pile(11, 11, (h) => [178 + h * 54, 296 - h * 54]),
    pen: <path d="M20 172H138L79 51ZM79 51 60 172M79 51 104 172M49.5 111.5 60 172 91 132 104 172 M49.5 111.5 91 132 108.5 111.5" />,
  }),
  // Round beads that touch the bed at a point: the first layer let go on one side.
  "10": () => ({
    beads: Array.from({ length: 5 }, (_, i) => ({ d: `M${64 + i} ${165 - i * 13}Q150 ${164 - i * 13} 254 ${128 - i * 13}`, t: 11.4 })),
    pen: <path d="M196 168Q226 166 262 146M214 170Q240 170 268 160" strokeDasharray="1 7" />,
  }),
  // Two towers with hairs between them.
  "11": () => ({
    beads: [...pile(12, 11, () => [52, 112]), ...pile(12, 11, () => [208, 268])],
    pen: <path d="M106 60Q160 76 214 58M106 82Q150 104 214 80M106 101Q170 116 214 104M106 126Q156 150 214 124M106 146Q168 160 214 148" />,
  }),
  // The corners pull up while the middle stays.
  "12": () => ({
    beads: Array.from({ length: 7 }, (_, i) => ({ d: `M${40 + i * 1.5} ${138 - i * 11}Q88 ${166 - i * 11} 160 ${166 - i * 11}T${280 - i * 1.5} ${138 - i * 11}`, t: 9.6 })),
    pen: <path d="M34 162V148M29 153L34 147L39 153M286 162V148M281 153L286 147L291 153" />,
  }),
  // From one layer on, everything sits to the side.
  "13": () => ({ beads: pile(12, 11, (_, row) => (row < 6 ? [76, 204] : [112, 240])) }),
  // Beads that end before the line does.
  "14": () => ({
    beads: pile(11, 11.5, () => [70, 250]).map((b, i) => (i % 4 === 0 ? b : { ...b, t: 5 + ((i * 7) % 4), dash: `${26 + ((i * 17) % 30)} ${12 + ((i * 11) % 16)}` })),
  }),
  // It opens between two layers.
  "15": () => ({
    beads: [...pile(6, 11, () => [96, 224]), ...Array.from({ length: 6 }, (_, i) => ({ d: `M${99 + i * 2.7} ${94 - i * 10.6}L${213 + i * 2.7} ${66 - i * 10.6}`, t: 9.4 }))],
  }),
  // The same dome with thick and with thin layers.
  "20": () => ({
    beads: [...pile(6, 20, (h) => [dome(154, 116, h * 0.94)[0], 154]), ...pile(20, 6, (h) => [166, dome(166, 116, h)[1]])],
  }),
  // Seen from above: the walls, and little inside.
  "21": () => ({
    beads: [
      { d: "M84 34H236Q250 34 250 48V152Q250 166 236 166H84Q70 166 70 152V48Q70 34 84 34Z", t: 9 },
      { d: "M90 45H230Q239 45 239 54V146Q239 155 230 155H90Q81 155 81 146V54Q81 45 90 45Z", t: 9 },
      ...[0, 1, 2, 3].map((i) => ({ d: `M${88 + i * 36} 148L${124 + i * 36} 52`, t: 5 })),
      ...[0, 1, 2, 3].map((i) => ({ d: `M${124 + i * 36} 148L${88 + i * 36} 52`, t: 5 })),
      { d: "M88 100H232", t: 5 },
    ],
  }),
  // An arm in the air, held by posts that come off.
  "22": () => ({
    beads: [...pile(12, 11, (h) => (h < 0.62 ? [64, 112] : [64, 262]))],
    pen: <path d="M134 172V98M154 172V98M174 172V98M194 172V98M214 172V98M234 172V98M254 172V98M134 154L154 136L134 118M174 154L194 136L174 118M214 154L234 136L214 118" />,
  }),
  // Four materials.
  "23": () => ({
    beads: ["#f4511e", "#1450e0", "#12b8a0", "#e39a00"].flatMap((color, i) => pile([8, 9, 6, 11][i]!, 11, () => [32 + i * 68, 84 + i * 68], { color })),
  }),
};

export const hasDrawing = (order: string) => order in PICTURES;

export function Drawing({ order, className }: { order: string; className?: string }) {
  const { beads, pen } = PICTURES[order]!();
  return (
    <svg className={`drawing ${className ?? ""}`} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      {order !== "21" && <path className="drawing-bed" d={`M14 ${BED + 2}H${W - 14}`} />}
      {pen && <g className="drawing-pen">{pen}</g>}
      {beads.map((b, i) => (
        <g key={i} className="bead" style={{ "--i": i, "--w": `${b.t}px`, color: b.color } as CSSProperties}>
          <path d={b.d} strokeDasharray={b.dash} />
          <path d={b.d} strokeDasharray={b.dash} />
        </g>
      ))}
    </svg>
  );
}
