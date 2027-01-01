import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MeshReport, SupportNeed } from "./types";
import { askSupportNeed, knownFalls, plateNeed, standing, supportAngle, type StandingPart } from "./supportNeed";

const need = vi.fn<(solids: { id: number; matrix: number[]; negative: boolean }[], angle: number, materials: string[]) => Promise<SupportNeed>>();
vi.mock("./api", () => ({ api: { supportNeed: (...args: Parameters<typeof need>) => need(...args) } }));

const report = { bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 } } } as unknown as MeshReport;
const part = (id: number, turn = 0): StandingPart => ({ id, report, placement: { x: 0, y: 0, rotation: [turn, 0, 0], scale: 1 } });

const pla = { angle: 30, materials: ["PLA"] };
const falls = (area: number): SupportNeed => ({ area, places: area > 0 ? 2 : 0, floating: area > 0 ? 1 : 0, serious: area > 100 ? 1 : 0 });

describe("supportNeed", () => {
  beforeEach(() => {
    need.mockReset();
  });

  it("asks once for each way a part stands, and knows the answer after that", async () => {
    need.mockImplementation(async ([solid]) => falls(solid!.id === 1 ? 0 : 120));
    expect(knownFalls(pla)(part(1))).toBeUndefined();
    expect(knownFalls(pla, false)(part(1))).toBe(false);
    await askSupportNeed([part(1), part(2)], pla);
    await askSupportNeed([part(1), part(2)], pla);
    expect(need).toHaveBeenCalledTimes(2);
    expect(knownFalls(pla)(part(1))).toBe(false);
    expect(knownFalls(pla)(part(2))).toBe(true);
    // Moving it on the plate changes nothing; turning it does.
    expect(knownFalls(pla)({ ...part(2), placement: { ...part(2).placement, x: 50 } })).toBe(true);
    expect(knownFalls(pla)(part(2, 90))).toBeUndefined();
  });

  it("says what automatic supports will do with the whole plate, once each part was looked at", async () => {
    need.mockImplementation(async ([solid]) => falls(solid!.id === 11 ? 0 : 50));
    const plate = [part(11), part(12), part(13)];
    await askSupportNeed(plate.slice(0, 2), pla);
    expect(plateNeed(plate, pla)).toBeUndefined();
    await askSupportNeed(plate, pla);
    expect(plateNeed(plate, pla)).toEqual({ area: 100, places: 4, floating: 2, serious: 0 });
    expect(plateNeed(plate.slice(0, 1), pla)?.places).toBe(0);
    // Another material holds itself over less air: it is another question.
    expect(plateNeed(plate, { ...pla, materials: ["TPU"] })).toBeUndefined();
  });

  it("warns only about what falls badly", async () => {
    need.mockImplementation(async ([solid]) => falls(solid!.id === 21 ? 20 : 120));
    await askSupportNeed([part(21), part(22)], pla);
    expect(knownFalls(pla)(part(21))).toBe(true);
    expect(knownFalls(pla, false, true)(part(21))).toBe(false);
    expect(knownFalls(pla, false, true)(part(22))).toBe(true);
  });

  it("looks at a part with what is attached to it", async () => {
    need.mockImplementation(async (solids) => falls(solids.length));
    const attached = (kind: "part" | "negative" | "modifier", x: number) =>
      ({ id: 9, report, kind, offset: [x, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], settings: {} }) as unknown as NonNullable<StandingPart["volumes"]>[number];
    const whole = { ...part(4), volumes: [attached("part", 20), attached("negative", 0), attached("modifier", 0)] };
    await askSupportNeed([whole], pla);
    const [solids] = need.mock.calls[0]!;
    expect(solids.map((s) => s.negative)).toEqual([false, false, true]);
    // Both boxes are centred on their own middle: only the offset is left between them.
    expect(solids[1]!.matrix[12]! - solids[0]!.matrix[12]!).toBeCloseTo(20);
    // Moved on the part, it holds something else.
    expect(knownFalls(pla)(whole)).toBe(true);
    expect(knownFalls(pla)({ ...whole, volumes: [attached("part", 5)] })).toBeUndefined();
  });

  it("leaves it to the triangles when the engine has no answer", async () => {
    need.mockImplementation(() => Promise.reject(new Error("no")));
    await askSupportNeed([part(3)], pla);
    expect(knownFalls(pla, false)(part(3))).toBeUndefined();
  });

  it("looks at parts where a plan leaves them, with the angle of the settings", () => {
    const placement = { x: 5, y: 5, rotation: [90, 0, 0] as [number, number, number], scale: 1 };
    expect(standing([part(1), part(2)], [{ id: 2, placement }]).map((p) => p.placement.rotation[0])).toEqual([0, 90]);
    expect(supportAngle({})).toBe(30);
    expect(supportAngle({ support_threshold_angle: 45 })).toBe(45);
  });
});
