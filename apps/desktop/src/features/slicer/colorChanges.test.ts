import { renderHook, act } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { changeMoves, changesUntil } from "./colorChanges";
import type { SliceResult } from "./types";
import { usePreview } from "./usePreview";
import { BEAD } from "./viewport/beads";

vi.mock("./api", () => ({ api: { toolpaths: () => new Promise(() => {}) } }));

const sliced = (gramsPerFilament: number[]) => ({ gcodePath: gramsPerFilament.join(), summary: { gramsPerFilament } }) as unknown as SliceResult;

describe("filament changes in the preview", () => {
  it("counts the ones up to a move", () => {
    const tools = [0, 0, 1, 1, 0, 2];
    const beads = new Uint16Array(tools.length * BEAD);
    tools.forEach((tool, i) => (beads[i * BEAD + BEAD - 1] = tool * 256 + 3));
    const moves = changeMoves({ beads });
    expect([...moves]).toEqual([2, 4, 5]);
    expect([0, 1, 2, 3, 4, 5].map((m) => changesUntil(moves, m))).toEqual([0, 0, 1, 1, 2, 3]);
  });

  it("opens a print of several colors in its colors, and one of a single color by line type", () => {
    const { result, rerender } = renderHook(({ r }) => usePreview(r), { initialProps: { r: sliced([3, 0]) } });
    expect(result.current.colorBy).toBe("feature");
    act(() => result.current.setColorBy("feature"));
    rerender({ r: sliced([3, 2]) });
    expect(result.current.colorBy).toBe("filament");
    act(() => result.current.setColorBy("feature"));
    rerender({ r: sliced([4, 2]) });
    expect(result.current.colorBy).toBe("feature");
    act(() => result.current.setColorBy("speed"));
    rerender({ r: sliced([3, 0]) });
    expect(result.current.colorBy).toBe("speed");
  });
});
