import { describe, expect, it } from "vitest";
import { along, route, sliceLoops, thread } from "./toolpath";

/** A 10 mm cube as unindexed triangles: the four walls are enough to cut it. */
function walls(x: number): number[] {
  const corners: [number, number][] = [
    [x, 0],
    [x + 10, 0],
    [x + 10, 10],
    [x, 10],
  ];
  return corners.flatMap(([ax, ay], i) => {
    const [bx, by] = corners[(i + 1) % 4] as [number, number];
    return [ax, ay, 0, bx, by, 0, bx, by, 10, ax, ay, 0, bx, by, 10, ax, ay, 10];
  });
}

describe("sliceLoops", () => {
  it("chains the cut of each solid into one closed outline", () => {
    const loops = sliceLoops([...walls(0), ...walls(30)], null, 4);
    expect(loops).toHaveLength(2);
    for (const loop of loops) {
      expect(loop.slice(0, 2)).toEqual(loop.slice(-2));
      expect(route([loop]).at.at(-1)).toBeCloseTo(40);
    }
  });

  it("is empty above the part", () => {
    expect(sliceLoops(walls(0), null, 12)).toEqual([]);
  });
});

describe("along", () => {
  const way = route(sliceLoops([...walls(0), ...walls(30)], null, 4));

  it("travels without laying plastic between outlines", () => {
    const first = route(sliceLoops(walls(0), null, 4)).at.at(-1)!;
    expect(along(way, first + 1)?.lays).toBe(false);
    expect(along(way, 5)?.lays).toBe(true);
  });

  it("goes round again past the end", () => {
    const total = way.at.at(-1)!;
    expect(along(way, total + 3)).toEqual(along(way, 3));
    expect(along({ points: [], at: [], lays: [] }, 3)).toBeNull();
  });
});

describe("thread", () => {
  it("leaves the nozzle and lands on the part, swaying only in between", () => {
    const tip = { x: 0, y: 0, z: 30 };
    const up = { x: 0, y: 0, z: 1 };
    const end = { x: 20, y: 0, z: 5 };
    const at = (s: number) => thread({ x: 0, y: 0, z: 0 }, tip, up, end, 32, s, 1);
    expect(at(0)).toEqual(tip);
    expect(at(1).x).toBeCloseTo(20);
    expect(at(1).y).toBeCloseTo(0);
    expect(at(1).z).toBeCloseTo(5);
    expect(Math.abs(at(0.5).y)).toBeGreaterThan(0.1);
  });

  it("stays in one piece while a loop runs down it", () => {
    const tip = { x: 0, y: 0, z: 30 };
    const end = { x: 60, y: 0, z: 5 };
    for (let time = 0; time < 6; time += 0.1) {
      let before = tip;
      for (let i = 1; i <= 56; i++) {
        const now = thread({ x: 0, y: 0, z: 0 }, tip, { x: 0, y: 0, z: 1 }, end, 65, i / 56, time);
        expect(Math.hypot(now.x - before.x, now.y - before.y, now.z - before.z)).toBeLessThan(10);
        before = now;
      }
    }
  });
});
