import { beforeAll, describe, expect, it } from "vitest";
import { BoxGeometry } from "three";
import { footprint, orientMatrix, volumeMatrix } from "../geometry";
import type { Feature } from "../measure/features";
import { standing } from "../measure/useLook";
import { meshCache } from "../meshCache";
import type { V3 } from "../paint";
import type { PlateObject } from "../state";
import { assembled, canMeet, detached, FIT, motionOf, riseOf, type Hold } from "./assemble";

const BED = { minX: 0, minY: 0, maxX: 250, maxY: 250, blocked: [] } as never;

/** A box of these sizes in the cache and on the plate. */
function box(id: number, [w, d, h]: V3, x: number, y: number, rotation: V3 = [0, 0, 0], more: Partial<PlateObject> = {}): PlateObject {
  const g = new BoxGeometry(w, d, h);
  const mesh = { positions: g.getAttribute("position").array as Float32Array, indices: new Uint32Array(g.index!.array) };
  meshCache.set(id, mesh as never);
  const report = { triangleCount: 12, bounds: { min: { x: -w / 2, y: -d / 2, z: -h / 2 }, max: { x: w / 2, y: d / 2, z: h / 2 } } } as PlateObject["report"];
  const placement = { x, y, rotation, scale: 1 };
  return { id, name: `box ${id}`, source: "", report, placement, footprint: footprint(mesh.positions, orientMatrix(report, placement)), filament: 1, addedAt: 0, ...more };
}

/** A face of 2 mm around a point. */
function face(at: V3, normal: V3): Feature {
  const [u, v]: [V3, V3] = normal[2] ? [[1, 0, 0], [0, 1, 0]] : normal[0] ? [[0, 1, 0], [0, 0, 1]] : [[1, 0, 0], [0, 0, 1]];
  const p = (a: number, b: number) => at.map((c, i) => c + u[i]! * a + v[i]! * b);
  return { kind: "plane", at, normal, skin: new Float32Array([...p(-1, -1), ...p(1, -1), ...p(1, 1), ...p(-1, -1), ...p(1, 1), ...p(-1, 1)]) };
}

/** Where the corners of a mesh end up on the plate. */
function room(id: number, m: { elements: number[] | readonly number[] }) {
  const p = meshCache.get(id)!.positions;
  const e = m.elements;
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const c = e[k]! * p[i]! + e[4 + k]! * p[i + 1]! + e[8 + k]! * p[i + 2]! + e[12 + k]!;
      low[k] = Math.min(low[k]!, c);
      high[k] = Math.max(high[k]!, c);
    }
  return [...low, ...high].map((n) => Math.round(n * 100) / 100 + 0);
}

let base: PlateObject;
let post: PlateObject;
beforeAll(() => {
  base = box(701, [40, 40, 10], 100, 100);
  post = box(702, [10, 10, 30], 200, 50);
});
const hold = (object: number, feature: Feature, part: number | null = null): Hold => ({ object, part, feature });

describe("assemble", () => {
  it("puts the bottom of one on top of the other, in the middle", () => {
    const next = assembled([base, post], hold(702, face([200, 50, 0], [0, 0, -1])), hold(701, face([100, 100, 10], [0, 0, 1])), FIT);
    expect(next).toHaveLength(1);
    const [whole] = next;
    expect(room(702, volumeMatrix(whole!, whole!.volumes![0]!))).toEqual([95, 95, 10, 105, 105, 40]);
    expect(whole!.footprint.height).toBeCloseTo(40);
  });

  it("turns a side face down, with a gap, and keeps its filament", () => {
    const red = { ...post, filament: 2 };
    const next = assembled([base, red], hold(702, face([205, 50, 15], [1, 0, 0])), hold(701, face([100, 100, 10], [0, 0, 1])), { ...FIT, gap: 0.2 });
    const volume = next[0]!.volumes![0]!;
    expect(volume.filament).toBe(2);
    expect(room(702, volumeMatrix(next[0]!, volume))).toEqual([85, 95, 10.2, 115, 105, 20.2]);
  });

  it("works on a turned target and when the two faces look the same way", () => {
    const turned = box(703, [40, 40, 10], 100, 100, [90, 0, 30]);
    const top = turned.footprint.height;
    const next = assembled([turned, post], hold(702, face([200, 50, 0], [0, 0, -1])), hold(703, face([100, 100, top], [0, 0, 1])), { ...FIT, flip: true });
    const r = room(702, volumeMatrix(next[0]!, next[0]!.volumes![0]!));
    expect(r[2]).toBeCloseTo(top - 30, 1);
    expect(r[5]).toBeCloseTo(top, 1);
  });

  it("only slides corners, and goes straight to the other face without centering", () => {
    const m = motionOf({ kind: "point", at: [1, 2, 3] }, { kind: "point", at: [4, 4, 4] }, FIT);
    expect(m.elements.slice(12, 15)).toEqual([3, 2, 1]);
    const straight = motionOf(face([200, 50, 0], [0, 0, -1]), face([100, 100, 10], [0, 0, 1]), { ...FIT, centered: false });
    expect(straight.elements.slice(12, 15).map((n) => Math.round(n * 1e6) / 1e6)).toEqual([0, 0, 10]);
  });

  it("moves one part inside its object, whichever was clicked first, and lets go of it", () => {
    const [whole] = assembled([base, post], hold(702, face([200, 50, 0], [0, 0, -1])), hold(701, face([100, 100, 10], [0, 0, 1])), FIT);
    const side = face([120, 100, 5], [1, 0, 0]);
    const foot = face([100, 100, 10], [0, 0, -1]);
    const aside = [
      assembled([whole!], hold(701, foot, 702), hold(701, side), FIT),
      assembled([whole!], hold(701, side), hold(701, foot, 702), FIT),
    ].map(([o]) => room(702, volumeMatrix(o!, o!.volumes![0]!)));
    expect(aside[0]).toEqual([120, 95, 0, 150, 105, 10]);
    expect(aside[1]).toEqual(aside[0]);

    const apart = detached([whole!], 701, 702, BED, 5);
    expect(apart.map((o) => o.id)).toEqual([701, 702]);
    expect(apart[0]!.volumes).toBeUndefined();
    expect(apart[0]!.footprint.height).toBeCloseTo(10);
    const free = room(702, standing(apart[1]!));
    expect([free[2], free[5]]).toEqual([0, 30]);
  });

  it("knows two places on the same piece, and lifts what would sink when spread", () => {
    expect(canMeet(hold(1, base as never), hold(1, base as never))).toBe(false);
    expect(canMeet(hold(1, base as never), hold(1, base as never, 5))).toBe(true);
    const [whole] = assembled([base, post], hold(702, face([200, 50, 0], [0, 0, -1])), hold(701, face([100, 100, 10], [0, 0, 1])), FIT);
    expect(riseOf(whole!, 1, meshCache.getAny)).toBe(0);
    const [under] = assembled([base, post], hold(701, face([100, 100, 10], [0, 0, 1])), hold(702, face([200, 50, 0], [0, 0, -1])), FIT);
    expect(riseOf(under!, 1, meshCache.getAny)).toBeCloseTo(20);
  });
});
