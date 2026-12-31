import { beforeEach, describe, expect, it } from "vitest";
import { recipeFor, type PlateAdvice } from "../slicer/guide/recipe";
import type { PartFacts } from "../slicer/guide/facts";
import type { PrinterSetup, SettingDef } from "../slicer/types";
import { GUIDED_SETTINGS } from "../slicer/guide/recipe";
import { testSetup } from "../slicer/ui/fixtures";
import { atLimit, lessonsOf, levelsFor, problemsOf, type Levels, type Occasion } from "./adjust";
import { allPrints, answerPrint, forgetAll, noteChoice, noteJob, notePrint, printToAsk, putOff, withdraw, type PrintMade, type Problem } from "./prints";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T = 1_800_000_000_000;
const made: PrintMade = {
  name: "Vaso torto",
  machine: "Kobra 4",
  materials: ["PLA"],
  purpose: "use",
  taste: "balanced",
  lowAdhesion: false,
  learned: {},
  printSeconds: 7200,
};
const next: Occasion = { machine: "Kobra 4", materials: ["PLA"], purpose: "use", taste: "balanced", lowAdhesion: false };
const last = () => allPrints().at(-1)!;
/** A print that was sent, finished and answered. */
function printed(problems: Problem[], patch: Partial<PrintMade> = {}, at = T) {
  noteChoice("/a.gcode", { ...made, ...patch });
  notePrint("/a.gcode", 7, null, at);
  answerPrint(last().id, problems.length === 0, problems, at + HOUR);
  return last();
}

beforeEach(() => {
  localStorage.clear();
  forgetAll();
});

describe("following a print to its end", () => {
  const send = (before: number | null = 10) => {
    noteChoice("/a.gcode", made);
    notePrint("/a.gcode", 7, before, T);
  };

  it("asks once the printer says it is over, not before", () => {
    send();
    noteJob(7, { projectId: 11, name: "Vaso_torto", state: "printing" }, T + HOUR);
    expect(printToAsk(allPrints(), T + 3 * HOUR)).toBeNull();
    noteJob(7, { projectId: 11, name: "Vaso_torto", state: "finished" }, T + 3 * HOUR);
    expect(printToAsk(allPrints(), T + 3 * HOUR)).toMatchObject({ state: "finished", job: 11 });
  });

  it("does not take the earlier print of the same part for this one", () => {
    send(10);
    noteJob(7, { projectId: 10, name: "Vaso torto", state: "finished" }, T + 1000);
    expect(last().state).toBe("printing");
  });

  it("knows a print is over when another job took its place, or it never showed up", () => {
    send();
    noteJob(7, { projectId: 11, name: "Vaso torto", state: "printing" }, T);
    noteJob(7, { projectId: 12, name: "outra", state: "printing" }, T + HOUR);
    expect(last().state).toBe("ended");
    send();
    noteJob(7, { projectId: 12, name: "outra", state: "printing" }, T + HOUR);
    expect(last().state).toBe("printing");
    noteJob(7, null, T + 2 * DAY);
    expect(last().state).toBe("ended");
  });

  it("remembers nothing of a G-code Brix did not choose", () => {
    notePrint("/by-hand.gcode", 7, null, T);
    notePrint(undefined, 7, null, T);
    expect(allPrints()).toEqual([]);
  });

  it("asks about a saved file after the time it takes, and only once when saved twice", () => {
    noteChoice("/a.gcode", made);
    notePrint("/a.gcode", null, null, T);
    notePrint("/a.gcode", null, null, T + 1000);
    expect(allPrints()).toHaveLength(1);
    expect(printToAsk(allPrints(), T + 2 * HOUR)).toBeNull();
    expect(printToAsk(allPrints(), T + 4 * HOUR)).not.toBeNull();
  });

  it("put off, it asks one more time and then lets go", () => {
    send();
    noteJob(7, { projectId: 11, name: "Vaso torto", state: "finished" }, T);
    putOff(last().id, T);
    expect(printToAsk(allPrints(), T + HOUR)).toBeNull();
    expect(printToAsk(allPrints(), T + 25 * HOUR)).not.toBeNull();
    putOff(last().id, T + 25 * HOUR);
    expect(printToAsk(allPrints(), T + 60 * DAY)).toBeNull();
  });

  it("survives damaged storage", () => {
    localStorage.setItem("brixell.learn.prints", '[{"id":1},null');
    expect(allPrints()).toEqual([]);
    localStorage.setItem("brixell.learn.prints", '[{"id":1},null]');
    expect(allPrints()).toEqual([]);
  });
});

describe("what the answers teach", () => {
  it("a good print changes nothing", () => {
    printed([]);
    expect(levelsFor(allPrints(), next)).toEqual({});
  });

  it("two bad prints of one batch are one step; again after the change, two", () => {
    printed(["loose"]);
    printed(["loose"], {}, T + 1000);
    expect(levelsFor(allPrints(), next)).toEqual({ grip: 1 });
    const again = printed(["loose"], { learned: { grip: 1 } }, T + DAY);
    expect(levelsFor(allPrints(), next)).toEqual({ grip: 2 });
    expect(atLimit(again, "loose")).toBe(false);
    expect(atLimit({ ...again, learned: { grip: 2 } }, "loose")).toBe(true);
    printed(["loose"], { learned: { grip: 2 } }, T + 2 * DAY);
    expect(levelsFor(allPrints(), next)).toEqual({ grip: 2 });
  });

  it("supports hard to remove and parts that fell pull opposite ways", () => {
    printed(["stuck"]);
    expect(levelsFor(allPrints(), next)).toEqual({ gap: 1 });
    printed(["droop"], { learned: { gap: 1 } }, T + DAY);
    expect(levelsFor(allPrints(), next)).toEqual({});
  });

  it("each lesson stays where it was learned", () => {
    printed(["loose", "layers", "weak"]);
    expect(levelsFor(allPrints(), { ...next, machine: "A1" })).toEqual({});
    expect(levelsFor(allPrints(), { ...next, materials: ["PETG"] })).toEqual({ layer: 1, strength: 1 });
    expect(levelsFor(allPrints(), { ...next, taste: "fast" })).toEqual({ grip: 1, strength: 1 });
    expect(levelsFor(allPrints(), { ...next, taste: "extreme" })).toEqual({ grip: 1, layer: 1, strength: 1 });
    expect(levelsFor(allPrints(), { ...next, purpose: "display" })).toEqual({ grip: 1, layer: 1 });
  });

  it("a part on a thin foot says nothing about a wide one", () => {
    printed(["loose"], { lowAdhesion: true });
    expect(levelsFor(allPrints(), next)).toEqual({});
    expect(levelsFor(allPrints(), { ...next, lowAdhesion: true })).toEqual({ grip: 1 });
  });

  it("strings and other things are kept and teach nothing", () => {
    printed(["strings", "other"]);
    expect(levelsFor(allPrints(), next)).toEqual({});
    expect(lessonsOf(allPrints())).toEqual([]);
    expect(last().answer?.problems).toEqual(["strings", "other"]);
  });

  it("forgetting a lesson removes that one only", () => {
    printed(["loose", "rough"]);
    const grip = lessonsOf(allPrints()).find((l) => l.axis === "grip")!;
    expect(grip).toMatchObject({ level: 1, material: "PLA" });
    withdraw(grip.prints, problemsOf("grip"));
    expect(levelsFor(allPrints(), next)).toEqual({ wall: 1 });
  });
});

describe("the recipe after learning", () => {
  const setup: PrinterSetup = {
    ...testSetup,
    processes: [0.12, 0.16, 0.2, 0.24].map((h) => ({
      name: `${h}`,
      layerHeight: h,
      user: false,
      values: {
        wall_loops: 2,
        sparse_infill_density: 15,
        top_shell_layers: 4,
        bottom_shell_layers: 3,
        outer_wall_speed: 200,
        initial_layer_speed: 50,
        support_top_z_distance: 0.2,
        support_threshold_angle: 30,
        enable_support: false,
      },
    })),
    defaultProcess: "0.2",
    settings: GUIDED_SETTINGS.map((id) => ({ id }) as SettingDef),
  };
  const facts: PartFacts = { largestMm: 80, heightMm: 60, slopedShare: 0.1, flatTopMm2: 0,
  flatUnderMm2: 0,
  slender: false, roundWalls: false, needsSupports: false, lowAdhesion: false, thinWallMm: null, holeMm: null, vessel: false, footMm2: 900, pointed: false, bulkMm2: 1200, solid: 1, apart: 0 };
  const pick = (levels: Levels, f: Partial<PartFacts> = {}, overrides: PlateAdvice["overrides"] = { enable_support: false, brim_type: "auto_brim" }) =>
    recipeFor({ purpose: "display", taste: "balanced" }, { ...facts, ...f }, setup, { overrides, turned: 0, overhangLess: 0 }, levels)!;

  it("changes what was complained about and says so instead of the usual reason", () => {
    const plain = pick({});
    const r = pick({ grip: 1, layer: 1, wall: 1, top: 1, strength: 1 });
    expect(plain.learned).toEqual({});
    expect(r.process).toBe("0.16");
    expect(r.values).toMatchObject({ brim_type: "outer_only", brim_width: 5, outer_wall_speed: 150, wall_loops: 3, sparse_infill_density: 25 });
    expect(r.learned).toEqual({ grip: 1, layer: 1, wall: 1, top: 1, strength: 1 });
    expect(r.reasons.map((x) => x.id)).not.toContain("layer");
    expect(r.reasons.map((x) => x.id)).not.toContain("strength");
    expect(r.reasons.filter((x) => x.id === "learned")).toHaveLength(5);
  });

  it("widens a brim that was already there, and starts slower the second time", () => {
    const wide = { brim_type: "outer_only", brim_width: 8 };
    expect(pick({ grip: 1 }, {}, wide).values).toMatchObject({ brim_width: 12 });
    expect(pick({ grip: 2 }, {}, wide).values).toMatchObject({ brim_width: 16, initial_layer_speed: 30 });
  });

  it("does not claim a change that did nothing", () => {
    expect(pick({ layer: 1 }, { slopedShare: 0 }).learned).toEqual({});
    expect(pick({ gap: 1 }).learned).toEqual({});
    expect(pick({ gap: 1 }).values).not.toHaveProperty("support_top_z_distance");
  });

  it("puts supports closer or farther, and turns them on for what fell", () => {
    expect(pick({ gap: 1 }, {}, { enable_support: true }).values).toMatchObject({ support_top_z_distance: 0.25 });
    expect(pick({ gap: -1 }).values).toMatchObject({ enable_support: true, support_top_z_distance: 0.15, support_threshold_angle: 40 });
  });

  it("leaves alone what this printer cannot set", () => {
    const poor = { ...setup, settings: [{ id: "wall_loops" } as SettingDef] };
    const r = recipeFor({ purpose: "use", taste: "fast" }, facts, poor, { overrides: {}, turned: 0, overhangLess: 0 }, { grip: 2, gap: -1, wall: 1, strength: 1 })!;
    expect(r.learned).toEqual({});
  });
});
