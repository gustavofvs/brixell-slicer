import { BufferGeometry, Float32BufferAttribute } from "three";

/** One slice of a handle: how far along it (px) and half its width there. */
type Station = [x: number, w: number];
/** A corner of the outline and how round it is. */
type Corner = [x: number, w: number, round: number];

const THICK = 3.6;
/** Close enough for the double arrow to bend around a ring without showing corners. */
const STEP = 2.5;
const AROUND = 24;

/** The outline from tail to tip with its corners rounded, cut in short steps. */
function outline(corners: Corner[]): Station[] {
  const path: Station[] = [];
  const to = (x: number, w: number) => {
    const last = path[path.length - 1];
    if (last) {
      const steps = Math.ceil(Math.hypot(x - last[0], w - last[1]) / STEP);
      for (let i = 1; i < steps; i++) path.push([last[0] + ((x - last[0]) * i) / steps, last[1] + ((w - last[1]) * i) / steps]);
    }
    path.push([x, w]);
  };
  corners.forEach(([x, w, round], i) => {
    const a = corners[i - 1];
    const b = corners[i + 1];
    if (!a || !b || round === 0) return to(x, w);
    const towards = ([tx, tw]: Corner): Station => {
      const far = Math.hypot(tx - x, tw - w);
      const k = Math.min(round, far / 2) / far;
      return [x + (tx - x) * k, w + (tw - w) * k];
    };
    const p = towards(a);
    const q = towards(b);
    to(...p);
    for (let s = 1; s <= 6; s++) {
      const t = s / 6;
      const l = (1 - t) * (1 - t);
      const m = 2 * t * (1 - t);
      path.push([l * p[0] + m * x + t * t * q[0], l * p[1] + m * w + t * t * q[1]]);
    }
  });
  return path;
}

/** A soft, flat solid with that outline: a slab with rounded edges all around. */
function solid(stations: Station[]): BufferGeometry {
  const position: number[] = [];
  const index: number[] = [];
  const round = (n: number) => Math.sign(n) * Math.abs(n) ** 0.55;
  for (const [x, w] of stations) {
    const thick = THICK * Math.sqrt(Math.min(1, w / 4));
    for (let i = 0; i < AROUND; i++) {
      const a = (i / AROUND) * Math.PI * 2;
      position.push(x, w * round(Math.cos(a)), thick * round(Math.sin(a)));
    }
  }
  for (let s = 0; s < stations.length - 1; s++)
    for (let i = 0; i < AROUND; i++) {
      const a = s * AROUND + i;
      const b = s * AROUND + ((i + 1) % AROUND);
      index.push(a, b, a + AROUND, b, b + AROUND, a + AROUND);
    }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(position, 3));
  g.setIndex(index);
  // Facing out: the slices run along +X and around X by the right hand.
  g.computeVertexNormals();
  return g;
}

const SHAFT = 4.6;
const HEAD = 13;

/** Length of each handle on the screen, in pixels. */
export const LENGTH = { arrow: 58, stretch: 48, both: 54, turn: 62 } as const;
export type HandleShape = "arrow" | "stretch" | "both";

const arrow = (l: number): Corner[] => [
  [0, 0, 0],
  [0, SHAFT, 4],
  [l - 21, SHAFT, 2],
  [l - 20, HEAD, 4.5],
  [l, 0, 0],
];
/** Arrow heads at both ends, around the middle. */
const both = (l: number, head: number): Corner[] => {
  const half: Corner[] = [
    [l / 2 - head - 1, SHAFT - 0.6, 2],
    [l / 2 - head, HEAD - 1.5, 4],
    [l / 2, 0, 0],
  ];
  return [...half.map(([x, w, r]): Corner => [-x, w, r]).reverse(), ...half];
};

/** Cuts the tip a little before the end, so it ends round instead of sharp. */
const blunt = (stations: Station[], ends: "tip" | "both"): Station[] => {
  const keep = stations.filter(([, w], i) => w > 2.2 || (ends === "tip" && i < stations.length / 2));
  const cap = ([x, w]: Station, side: 1 | -1): Station[] =>
    [0.35, 0.65, 0.85, 1].map((t) => [x + side * w * 0.9 * Math.sin((t * Math.PI) / 2), w * Math.cos((t * Math.PI) / 2)]);
  const last = keep[keep.length - 1]!;
  const first = keep[0]!;
  return [...(ends === "both" ? cap(first, -1).reverse() : []), ...keep, ...cap(last, 1)];
};

const made = new Map<string, BufferGeometry>();
const once = (name: string, make: () => BufferGeometry) => {
  const have = made.get(name);
  if (have) return have;
  const g = make();
  made.set(name, g);
  return g;
};

/** The handles' shapes, one pixel per unit, along +X and lying flat. Shared: never dispose them. */
export function shape(name: HandleShape | "turn"): BufferGeometry {
  return once(name, () => {
    if (name === "arrow") return solid(blunt(outline(arrow(LENGTH.arrow)), "tip"));
    if (name === "both") return solid(blunt(outline(both(LENGTH.both, 16)), "both"));
    if (name === "turn") return solid(blunt(outline(both(LENGTH.turn, 16)), "both"));
    const l = LENGTH.stretch;
    // A block at the end instead of a point: this one stretches.
    return solid(
      outline([
        [0, 0, 0],
        [0, SHAFT, 4],
        [l - 17, SHAFT, 1.5],
        [l - 16, 9.5, 4],
        [l, 9.5, 4],
        [l, 0, 0],
      ]),
    );
  });
}

/** A thin tube around the whole turn: X is the angle, Y and Z the tube in pixels. */
export function ring(): BufferGeometry {
  return once("ring", () => {
    const TURN = 160;
    const TUBE = 10;
    const position: number[] = [];
    const normal: number[] = [];
    const index: number[] = [];
    for (let s = 0; s <= TURN; s++)
      for (let i = 0; i < TUBE; i++) {
        const a = (i / TUBE) * Math.PI * 2;
        position.push((s / TURN) * Math.PI * 2 - Math.PI, 1.7 * Math.cos(a), 1.7 * Math.sin(a));
        normal.push(0, Math.cos(a), Math.sin(a));
        if (s === TURN) continue;
        const p = s * TUBE + i;
        const q = s * TUBE + ((i + 1) % TUBE);
        index.push(p, p + TUBE, q, q, p + TUBE, q + TUBE);
      }
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(position, 3));
    g.setAttribute("normal", new Float32BufferAttribute(normal, 3));
    g.setIndex(index);
    return g;
  });
}
