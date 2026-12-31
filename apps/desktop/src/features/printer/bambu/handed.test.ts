import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CloudJob } from "../cloudApi";
import { colorPlanOf } from "../colorPlan";
import { partOf } from "../livePart";
import { expectHanded, type HandedPlate } from "./handed";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: vi.fn() }));

const plate: HandedPlate = {
  name: "Caixa",
  gcode: "/tmp/plate.gcode",
  colors: ["#f00", "#0f0"],
  byHand: false,
  layers: 100,
  seconds: 600,
  changes: [{ layer: 3, to: 2, seconds: 60 }],
};
const job = (over: Partial<CloudJob>) => ({ printerId: -1, projectId: 8, name: "Caixa", state: "printing", ...over }) as CloudJob;

const answer = (now: CloudJob | null) =>
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === "bambu_printers"
      ? [
          { id: -1, model: "Bambu Lab A1" },
          { id: -2, model: "Bambu Lab H2D" },
        ]
      : cmd === "bambu_job"
        ? now
        : undefined,
  );
const kept = () =>
  vi
    .mocked(invoke)
    .mock.calls.filter(([cmd]) => cmd === "keep_printing_gcode")
    .map(([, args]) => args);

describe("a plate handed to Bambu Connect", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(invoke).mockReset();
  });

  it("is known when the printer of its model starts it", async () => {
    answer(job({ projectId: 7, state: "finished" }));
    await expectHanded("Bambu Lab A1", plate);
    expect(kept()).toEqual([{ printerId: -1, gcode: plate.gcode }]);
    expect(partOf(job({}))?.colors).toEqual(plate.colors);
    expect(colorPlanOf(job({}))?.changes).toHaveLength(1);
    // The print before it, even with the same name, is another one.
    expect(partOf(job({ projectId: 7 }))).toBeNull();
  });

  it("does not take the place of our print still running", async () => {
    answer(null);
    await expectHanded("Bambu Lab A1", plate);
    answer(job({}));
    await expectHanded("Bambu Lab A1", { ...plate, name: "Outra" });
    expect(kept()).toHaveLength(1);
    expect(partOf(job({}))).not.toBeNull();
  });
});
