import { describe, expect, it } from "vitest";
import { orientMatrix } from "../geometry";
import { EMPTY_PAINT, PaintStroke, paintedColors, type V3 } from "../paint";
import type { MeshReport } from "../types";
import { paintFor, sameShape } from "./copy";
import { NearestPoint } from "./nearest";
import { partsOf } from "./parts";
import { colorIn, viewOf } from "./picture";
import { ideasFor, paintIdea, palette, stepsOf, type Spool, type Subject } from "./suggest";
import { countSwaps } from "./swaps";
import { facing, flood, topologyOf } from "./topology";

/** Boxes side by side or stacked, as separate vertices per face like the app's meshes. */
function boxes(...list: [V3, V3][]) {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const [a, b] of list) {
    const c = (x: number, y: number, z: number): V3 => [x ? b[0] : a[0], y ? b[1] : a[1], z ? b[2] : a[2]];
    const faces = [
      [c(0, 0, 0), c(0, 1, 0), c(1, 1, 0), c(1, 0, 0)],
      [c(0, 0, 1), c(1, 0, 1), c(1, 1, 1), c(0, 1, 1)],
      [c(0, 0, 0), c(1, 0, 0), c(1, 0, 1), c(0, 0, 1)],
      [c(0, 1, 0), c(0, 1, 1), c(1, 1, 1), c(1, 1, 0)],
      [c(0, 0, 0), c(0, 0, 1), c(0, 1, 1), c(0, 1, 0)],
      [c(1, 0, 0), c(1, 1, 0), c(1, 1, 1), c(1, 0, 1)],
    ];
    for (const f of faces) {
      const base = positions.length / 3;
      for (const p of f) positions.push(...p);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

/** A plate of `n` × `n` squares with a square block standing in the middle, one closed surface: the shape of a sign. */
function sign(scale = 1, n = 12) {
  const positions: number[] = [];
  const indices: number[] = [];
  const quad = (...q: V3[]) => {
    const base = positions.length / 3;
    for (const p of q) positions.push(...p.map((x) => x * scale));
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  const up = (i: number, j: number) => i >= 4 && i < 8 && j >= 4 && j < 8;
  const [t, h] = [3, 6];
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const z = up(i, j) ? h : t;
      quad([i * 4, j * 4, 0], [i * 4, j * 4 + 4, 0], [i * 4 + 4, j * 4 + 4, 0], [i * 4 + 4, j * 4, 0]);
      quad([i * 4, j * 4, z], [i * 4 + 4, j * 4, z], [i * 4 + 4, j * 4 + 4, z], [i * 4, j * 4 + 4, z]);
      // Outer walls, and the walls of the block.
      const walls: [boolean, boolean, V3, V3][] = [
        [j === 0, up(i, j) && !up(i, j - 1), [i * 4, j * 4, 0], [i * 4 + 4, j * 4, 0]],
        [i === n - 1, up(i, j) && !up(i + 1, j), [i * 4 + 4, j * 4, 0], [i * 4 + 4, j * 4 + 4, 0]],
        [j === n - 1, up(i, j) && !up(i, j + 1), [i * 4 + 4, j * 4 + 4, 0], [i * 4, j * 4 + 4, 0]],
        [i === 0, up(i, j) && !up(i - 1, j), [i * 4, j * 4 + 4, 0], [i * 4, j * 4, 0]],
      ];
      for (const [outer, inner, a, b] of walls) {
        const at = (p: V3, zz: number): V3 => [p[0], p[1], zz];
        if (outer) quad(at(a, 0), at(b, 0), at(b, t), at(a, t));
        if (inner) quad(at(a, t), at(b, t), at(b, h), at(a, h));
      }
    }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

const STANDING = { x: 0, y: 0, rotation: [0, 0, 0] as V3, scale: 1 };
async function subject(mesh: ReturnType<typeof boxes>): Promise<Subject> {
  const max = [0, 1, 2].map((k) => Math.max(...[...mesh.positions].filter((_, i) => i % 3 === k))) as V3;
  const report = { bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: max[0], y: max[1], z: max[2] } } } as MeshReport;
  return { mesh, topology: await topologyOf(mesh), parts: await partsOf(mesh), orient: orientMatrix(report, STANDING), lift: max[2] / 2, height: max[2], layer: 0.2 };
}

const spools: Spool[] = [
  { slot: 1, color: "#f2f2f2", material: "PLA" },
  { slot: 2, color: "#d9480f", material: "PLA" },
  { slot: 3, color: "#1c7ed6", material: "PLA" },
  { slot: 4, color: "#111111", material: "PETG" },
];

describe("areas", () => {
  it("fills a face up to its edges, and the loose body with no limit", async () => {
    const mesh = boxes([[0, 0, 0], [10, 10, 10]], [[20, 0, 0], [30, 10, 10]]);
    const topology = await topologyOf(mesh);
    expect([...flood(topology, 2, 30, () => true).tris].sort()).toEqual([2, 3]);
    expect(flood(topology, 2, 180, () => true).tris.length).toBe(12);
    expect([...flood(topology, 2, 180, (t) => t !== 3).tris]).not.toContain(3);
  });

  it("leaves the other side of a thin wall alone", () => {
    const wall = boxes([[0, 0, 0], [20, 0.8, 20]]);
    const front = facing(wall, [4, 5, 6, 7], [0, -1, 0]);
    expect(front).toEqual([4, 5]);
  });

  it("tells a raised block from the plate it stands on", async () => {
    const mesh = sign();
    const { labels, counts } = await partsOf(mesh);
    expect(counts[2]).toBe(2);
    const block = [...labels[2]].filter((l) => l === 1).length;
    // 16 squares on top and 16 of wall, two triangles each.
    expect(block).toBe(64);
  });

  it("keeps a plain box as one shape", async () => {
    expect((await partsOf(boxes([[0, 0, 0], [10, 10, 10]]))).counts).toEqual([1, 1, 1]);
  });
});

describe("nearest point", () => {
  it("agrees with looking at all of them", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const points = Float32Array.from({ length: 900 }, (_, i) => random() * (i % 3 === 2 ? 0.1 : 1));
    const grid = new NearestPoint(points);
    for (let n = 0; n < 200; n++) {
      const q = [random() * 1.4 - 0.2, random() * 1.4 - 0.2, random() * 1.4 - 0.2] as V3;
      const d = (i: number) => Math.hypot(points[i * 3]! - q[0], points[i * 3 + 1]! - q[1], points[i * 3 + 2]! - q[2]);
      const best = Math.min(...Array.from({ length: 300 }, (_, i) => d(i)));
      expect(d(grid.find(...q))).toBeCloseTo(best, 6);
    }
  });
});

describe("repeating a painting", () => {
  it("gives the same file opened twice exactly the same paint", async () => {
    const a = sign();
    const moved = { positions: a.positions.map((x, i) => x + [5, -3, 0][i % 3]!), indices: a.indices.slice() };
    expect(sameShape(a, moved)).toBe(true);
    const paint = { ...EMPTY_PAINT, colors: [[3, 2]] as [number, number][], seamEnforce: [1] };
    expect(await paintFor(a, paint, moved)).toBe(paint);
    expect(sameShape(a, sign(2))).toBe(false);
  });

  it("paints a bigger version of the part in the same places", async () => {
    const a = sign();
    const { labels } = await partsOf(a);
    const stroke = new PaintStroke(a, EMPTY_PAINT, { color: 2 });
    stroke.fill([...labels[2].keys()].filter((t) => labels[2][t] === 1), false);
    const big = sign(2.5);
    const got = paintedColors(await paintFor(a, stroke.finish(), big))!;
    const wanted = new Set([...labels[2].keys()].filter((t) => labels[2][t] === 1));
    const whole = got.filter(([t]) => wanted.has(t)).length;
    expect(whole).toBeGreaterThanOrEqual(wanted.size * 0.95);
    // Spilling is only possible right at the foot of the block.
    expect(got.length).toBeLessThan(wanted.size * 1.6);
  });
});

describe("filament changes", () => {
  it("counts one between two bands and one per layer for a colour beside another", () => {
    const row = { up: [0, 0, 1] as V3, offset: 0 };
    const tower = boxes([[0, 0, 0], [10, 10, 10]], [[0, 0, 10], [10, 10, 20]]);
    expect(countSwaps(tower, row, 0.2, 1, (t) => (t < 12 ? 0 : 2))).toBe(1);
    expect(countSwaps(tower, row, 0.2, 1, () => 0)).toBe(0);
    // Only the lid painted, then everything but the lid and the side on the plate.
    const box = boxes([[0, 0, 0], [10, 10, 10]]);
    expect(countSwaps(box, row, 0.2, 1, (t) => (t === 2 || t === 3 ? 2 : 0))).toBe(3);
    expect(countSwaps(box, row, 0.2, 1, (t) => (t < 4 ? 0 : 2))).toBe(3);
    const pair = boxes([[0, 0, 0], [10, 10, 10]], [[20, 0, 0], [30, 10, 10]]);
    expect(countSwaps(pair, row, 0.2, 1, (t) => (t < 12 ? 0 : 2))).toBe(50);
  });
});

describe("suggestions", () => {
  it("uses only the part's material and tells colours apart", () => {
    expect(palette(spools, 1).map((s) => s.slot)).not.toContain(4);
    expect(palette([...spools, { slot: 5, color: "#f0f0f0", material: "PLA" }], 1).map((s) => s.slot)).not.toContain(5);
    expect(palette(spools, 2)[0]!.slot).toBe(2);
  });

  it("finds the step of a sign and paints what is above it with one change", async () => {
    const s = await subject(sign());
    expect(stepsOf(s)[0]).toBeCloseTo(3, 0);
    const ideas = ideasFor(s, palette(spools, 1).slice(0, 2));
    const bands = ideas.find((i) => i.kind === "bands")!;
    expect(bands.swaps).toBe(1);
    const paint = paintIdea(bands, s.mesh, s.parts, undefined, s.orient, s.lift, s.layer)!;
    const top = paintedColors(paint)!;
    const { labels } = s.parts;
    // The block, and nothing of the plate below it.
    expect(top.filter(([t]) => labels[2][t] === 0)).toEqual([]);
    expect(top.length).toBeGreaterThanOrEqual(32);
  });

  it("highlights the raised shape and keeps support paint", async () => {
    const s = await subject(sign());
    const details = ideasFor(s, palette(spools, 1)).find((i) => i.kind === "details")!;
    const paint = paintIdea(details, s.mesh, s.parts, { ...EMPTY_PAINT, supportEnforce: [0], colors: [[0, 3]] }, s.orient, s.lift, s.layer)!;
    expect(paint.supportEnforce).toEqual([0]);
    expect(paint.colors.length).toBe(64);
    expect(new Set(paint.colors.map(([, c]) => c)).size).toBe(1);
  });

  it("offers nothing with one colour, and other combinations with more", async () => {
    const s = await subject(sign());
    expect(ideasFor(s, palette(spools, 1).slice(0, 1))).toEqual([]);
    const at = (turn: number) => JSON.stringify(ideasFor(s, palette(spools, 1), turn).map((i) => i.fill));
    expect(at(1)).not.toBe(at(0));
    for (let turn = 0; turn < 9; turn++)
      for (const i of ideasFor(s, palette(spools, 1), turn)) {
        expect(i.slots.every((x) => x >= 1 && x <= 3)).toBe(true);
        expect(i.slots.length).toBeGreaterThan(1);
      }
  });

  it("draws the part with its top in the picture", async () => {
    const s = await subject(sign());
    const view = viewOf(s.mesh, s.orient, s.lift, 80, 60);
    const seen = view.tri.filter((t) => t >= 0);
    expect(seen.length).toBeGreaterThan(1000);
    expect(Math.max(...view.z)).toBeCloseTo(6, 3);
    const dots = colorIn(view, () => [255, 0, 0]);
    expect(dots[3]).toBe(0);
    expect(dots.some((_, i) => i % 4 === 0 && dots[i]! > 200)).toBe(true);
  });
});
