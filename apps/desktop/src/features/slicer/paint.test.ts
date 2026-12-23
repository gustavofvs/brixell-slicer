import { describe, expect, it } from "vitest";
import { applyBrush, applyStroke, bigTrianglesNear, centroids, EMPTY_PAINT, finePieces, isEmptyPaint, leaves, underBrush } from "./paint";

describe("paint", () => {
  // Two triangles far apart.
  const mesh = {
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 10, 0, 0, 11, 0, 0, 10, 1, 0]),
    indices: new Uint32Array([0, 1, 2, 3, 4, 5]),
  };

  it("finds the triangles under the brush", () => {
    const c = centroids(mesh as never);
    expect(underBrush(c, [0.3, 0.3, 0], 1)).toEqual([0]);
    expect(underBrush(c, [5, 0, 0], 20).sort()).toEqual([0, 1]);
  });

  it("paints, keeps opposites apart and erases", () => {
    let p = applyStroke(EMPTY_PAINT, "supportEnforce", [0, 1], false);
    expect(p.supportEnforce).toEqual([0, 1]);
    p = applyStroke(p, "supportBlock", [1], false);
    expect(p.supportEnforce).toEqual([0]);
    expect(p.supportBlock).toEqual([1]);
    p = applyStroke(p, { color: 2 }, [1], false);
    p = applyStroke(p, { color: 3 }, [1], false);
    expect(p.colors).toEqual([[1, 3]]);
    p = applyStroke(applyStroke(p, "supportEnforce", [0], true), "supportBlock", [1], true);
    p = applyStroke(p, { color: 1 }, [1], true);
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

    it("finds the face though its center is far from the brush", () => {
      expect(bigTrianglesNear(big as never, [1, 1, 0], 2)).toEqual([0]);
      expect(bigTrianglesNear(big as never, [100, 100, 0], 2)).toEqual([]);
    });
  });
});
