import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MeshReport } from "./types";
import { askSupportNeed, knownFalls, standing, supportAngle, type StandingPart } from "./supportNeed";

const need = vi.fn<(id: number, matrix: number[], angle: number) => Promise<number>>();
vi.mock("./api", () => ({ api: { supportNeed: (id: number, matrix: number[], angle: number) => need(id, matrix, angle) } }));

const report = { bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 } } } as unknown as MeshReport;
const part = (id: number, turn = 0): StandingPart => ({ id, report, placement: { x: 0, y: 0, rotation: [turn, 0, 0], scale: 1 } });

describe("supportNeed", () => {
  beforeEach(() => {
    need.mockReset();
  });

  it("asks once for each way a part stands, and knows the answer after that", async () => {
    need.mockImplementation(async (id) => (id === 1 ? 0 : 120));
    expect(knownFalls(30)(part(1))).toBeUndefined();
    expect(knownFalls(30, false)(part(1))).toBe(false);
    await askSupportNeed([part(1), part(2)], 30);
    await askSupportNeed([part(1), part(2)], 30);
    expect(need).toHaveBeenCalledTimes(2);
    expect(knownFalls(30)(part(1))).toBe(false);
    expect(knownFalls(30)(part(2))).toBe(true);
    // Moving it on the plate changes nothing; turning it does.
    expect(knownFalls(30)({ ...part(2), placement: { ...part(2).placement, x: 50 } })).toBe(true);
    expect(knownFalls(30)(part(2, 90))).toBeUndefined();
  });

  it("leaves it to the triangles when the engine has no answer", async () => {
    need.mockImplementation(() => Promise.reject(new Error("no")));
    await askSupportNeed([part(3)], 30);
    expect(knownFalls(30, false)(part(3))).toBeUndefined();
  });

  it("looks at parts where a plan leaves them, with the angle of the settings", () => {
    const placement = { x: 5, y: 5, rotation: [90, 0, 0] as [number, number, number], scale: 1 };
    expect(standing([part(1), part(2)], [{ id: 2, placement }]).map((p) => p.placement.rotation[0])).toEqual([0, 90]);
    expect(supportAngle({})).toBe(30);
    expect(supportAngle({ support_threshold_angle: 45 })).toBe(45);
  });
});
