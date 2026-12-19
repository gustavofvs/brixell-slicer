import { describe, expect, it } from "vitest";
import { applyStroke, centroids, EMPTY_PAINT, isEmptyPaint, underBrush } from "./paint";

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
});
