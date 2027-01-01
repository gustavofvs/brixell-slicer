import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type { MeshData } from "../api";
import type { PlateObject } from "../state";
import { meshCache } from "../meshCache";
import { useCut, type CutTool } from "./useCut";

/** A 40 mm block in the middle of the plate. */
const block = {
  id: 901,
  name: "block",
  report: { bounds: { min: { x: -20, y: -20, z: 0 }, max: { x: 20, y: 20, z: 40 } } },
  filament: 1,
  placement: { x: 130, y: 130, rotation: [0, 0, 0], scale: 1 },
  footprint: { minX: -20, maxX: 20, minY: -20, maxY: 20, height: 40, lift: 20 },
  addedAt: 0,
} as unknown as PlateObject;

function soup(): Float32Array {
  const c = [-20, 20].flatMap((x) => [-20, 20].flatMap((y) => [0, 40].map((z) => [x, y, z])));
  const quads = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
  return Float32Array.from(quads.flatMap((q) => [0, 1, 2, 0, 2, 3].flatMap((i) => c[q[i]!]!)));
}

const open = () => {
  const view = renderHook(() => useCut(block));
  return { tool: () => view.result.current!, does: (run: (t: CutTool) => void) => act(() => run(view.result.current!)) };
};

describe("useCut", () => {
  beforeEach(() => {
    const positions = soup();
    meshCache.set(block.id, { positions, normals: new Float32Array(positions.length), indices: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i) } as unknown as MeshData);
  });

  it("starts through the middle and keeps the part on both sides", () => {
    const { tool, does } = open();
    expect(tool().ready).toBe(true);
    expect(-tool().section.min[2]).toBeCloseTo(20);
    does((t) => t.setDepth(500));
    expect(tool().misses).toBe(false);
  });

  it("spreads the connectors again when the plane moves, until one is moved by hand", () => {
    const { tool, does } = open();
    does((t) => t.setJoint("plug"));
    expect(tool().pins).toHaveLength(2);
    does((t) => t.spread(4));
    does((t) => t.setDepth(12));
    expect(tool().pins).toHaveLength(4);
    expect(tool().ready).toBe(true);
    does((t) => t.movePins([{ id: t.pins[0]!.id, x: 19.5, y: 0 }]));
    expect(tool().misfits.get(tool().pins[0]!.id)).toBe("edge");
    expect(tool().ready).toBe(false);
    does((t) => t.removePins([t.pins[0]!.id]));
    expect(tool().pins).toHaveLength(3);
    expect(tool().ready).toBe(true);
  });

  it("says when fewer connectors fit than asked, and never cuts without any", () => {
    const { tool, does } = open();
    does((t) => t.setJoint("plug"));
    does((t) => t.setLook({ size: 24 }));
    expect(tool().pins).toHaveLength(1);
    expect(tool().asked).toBe(2);
    does((t) => t.setLook({ size: 60 }));
    expect(tool().pins).toHaveLength(0);
    expect(tool().ready).toBe(false);
  });

  it("turns the upper half over for a dovetail, which has its tongue on the cut face", () => {
    const { tool, does } = open();
    does((t) => t.change({ shape: "dovetail" }));
    expect(tool().options()).toMatchObject({ upper: "flip", joint: { kind: "dovetail" } });
  });
});
