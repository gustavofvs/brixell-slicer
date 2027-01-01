import { describe, expect, it } from "vitest";
import { EMPTY_PAINT, finePieces, isEmptyPaint, leaves, moveSlots, paintedColors, PaintStroke, trianglesNear, valueAt, type ObjectPaint, type PaintMode } from "./paint";

type Mesh = ConstructorParameters<typeof PaintStroke>[0];
type At = [number, number, number];
const applyStroke = (mesh: Mesh) => (paint: ObjectPaint, mode: PaintMode, tris: number[], erase: boolean) => {
  const stroke = new PaintStroke(mesh, paint, mode);
  stroke.fill(tris, erase);
  return stroke.finish();
};
const applyBrush = (paint: ObjectPaint, mode: PaintMode, mesh: Mesh, tris: number[], at: At, radius: number, erase: boolean) => {
  const stroke = new PaintStroke(mesh, paint, mode);
  stroke.brush(tris, at, radius, erase);
  return stroke.finish();
};

describe("paint", () => {
  // Two triangles far apart.
  const mesh = {
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 10, 0, 0, 11, 0, 0, 10, 1, 0]),
    indices: new Uint32Array([0, 1, 2, 3, 4, 5]),
  };

  it("finds the triangles under the brush", () => {
    expect(trianglesNear(mesh as never, [0.3, 0.3, 0], 1)).toEqual([0]);
    expect(trianglesNear(mesh as never, [5, 0, 0], 20)).toEqual([0, 1]);
  });

  it("paints rough walls beside the other kinds of paint", () => {
    const paint = applyStroke(mesh);
    const both = paint(paint(EMPTY_PAINT, "seamBlock", [0], false), "fuzzy", [0, 1], false);
    expect(both).toMatchObject({ seamBlock: [0], fuzzy: [0, 1] });
    expect(isEmptyPaint(paint({ ...EMPTY_PAINT, fuzzy: [1] }, "fuzzy", [1], true))).toBe(true);
    // Projects from before have no such list.
    expect(isEmptyPaint(EMPTY_PAINT)).toBe(true);
  });

  it("paints, keeps opposites apart and erases", () => {
    const stroke = applyStroke(mesh);
    let p = stroke(EMPTY_PAINT, "supportEnforce", [0, 1], false);
    expect(p.supportEnforce).toEqual([0, 1]);
    p = stroke(p, "supportBlock", [1], false);
    expect(p.supportEnforce).toEqual([0]);
    expect(p.supportBlock).toEqual([1]);
    p = stroke(p, { color: 2 }, [1], false);
    p = stroke(p, { color: 3 }, [1], false);
    expect(p.colors).toEqual([[1, 3]]);
    p = stroke(stroke(p, "supportEnforce", [0], true), "supportBlock", [1], true);
    p = stroke(p, { color: 1 }, [1], true);
    expect(isEmptyPaint(p)).toBe(true);
  });

  describe("on a big face", () => {
    // One 40 mm triangle: a 2 mm brush must not paint all of it.
    const big = { positions: new Float32Array([0, 0, 0, 40, 0, 0, 0, 40, 0]), indices: new Uint32Array([0, 1, 2]) };

    it("paints only a spot near the brush", () => {
      const p = applyBrush(EMPTY_PAINT, { color: 2 }, big as never, [0], [10, 10, 0], 2, false);
      expect(p.colors).toEqual([]);
      const tree = p.fine?.color?.[0];
      expect(tree).toBeDefined();
      const pieces = leaves(tree!);
      // Painted area close to π·2², far less than the 800 mm² face.
      const area = pieces.reduce((a, { corners: [x, y, z] }) => a + Math.abs((y[0] - x[0]) * (z[1] - x[1]) - (z[0] - x[0]) * (y[1] - x[1])) * 800, 0);
      expect(area).toBeGreaterThan(Math.PI * 4 * 0.5);
      expect(area).toBeLessThan(Math.PI * 4 * 2);
      // Every piece sits near the brush.
      for (const { corners } of pieces) {
        for (const [u, v] of corners) expect(Math.hypot(u * 40 - 10, v * 40 - 10)).toBeLessThan(2 + 40 / 2 ** 7 * 2 + 1);
      }
      expect(finePieces(p).every((x) => x[0] === 0 && x[1] === 12 && x.length === 8)).toBe(true);
      expect(isEmptyPaint(p)).toBe(false);
    });

    it("erasing the spot leaves the face clean", () => {
      let p = applyBrush(EMPTY_PAINT, "supportEnforce", big as never, [0], [10, 10, 0], 2, false);
      p = applyBrush(p, "supportEnforce", big as never, [0], [10, 10, 0], 3, true);
      expect(isEmptyPaint(p)).toBe(true);
    });

    it("a brush over the whole face paints it whole", () => {
      const p = applyBrush(EMPTY_PAINT, "seamBlock", big as never, [0], [10, 10, 0], 100, false);
      expect(p.seamBlock).toEqual([0]);
      expect(p.fine?.seam?.[0]).toBeUndefined();
    });

    it("paints a band between two heights and only there", () => {
      const s = new PaintStroke(big as never, EMPTY_PAINT, { color: 3 });
      s.band([0], [0, 1, 0], 0, 10, 20, 0.4, false);
      const tree = s.finish().fine!.color![0]!;
      expect(valueAt(tree, 0.1, 15 / 40)).toBe(3);
      expect(valueAt(tree, 0.1, 5 / 40)).toBe(0);
      expect(valueAt(tree, 0.1, 25 / 40)).toBe(0);
    });

    it("reads back every piece where it was painted", () => {
      const p = applyBrush(EMPTY_PAINT, { color: 2 }, big as never, [0], [10, 10, 0], 4, false);
      const tree = p.fine!.color![0]!;
      for (const { corners, value } of leaves(tree, true)) {
        const u = (corners[0][0] + corners[1][0] + corners[2][0]) / 3;
        const v = (corners[0][1] + corners[1][1] + corners[2][1]) / 3;
        expect(valueAt(tree, u, v)).toBe(value);
      }
    });

    it("changes one colour for another inside a face too", () => {
      const p = applyBrush(EMPTY_PAINT, { color: 2 }, big as never, [0], [10, 10, 0], 4, false);
      const s = new PaintStroke(big as never, p, { color: 4 });
      s.fill([0], false, 2);
      expect(paintedColors(s.finish())).toEqual([[0, 4]]);
      expect(paintedColors(moveSlots(p, (c) => c - 1))).toEqual([[0, 1]]);
    });

    it("finds the face though its center is far from the brush", () => {
      expect(trianglesNear(big as never, [1, 1, 0], 2)).toEqual([0]);
      expect(trianglesNear(big as never, [100, 100, 0], 2)).toEqual([]);
    });
  });
});
