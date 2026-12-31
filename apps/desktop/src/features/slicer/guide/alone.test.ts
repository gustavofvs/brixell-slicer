import { describe, expect, it, vi } from "vitest";
import type { SliceResult } from "../types";
import { chooseAlone, isBetter, readAnswers, rivalOf } from "./alone";
import type { PartFacts } from "./facts";
import type { GuidePlan } from "./plan";
import type { Answers, Recipe, Taste } from "./recipe";

const cube: PartFacts = {
  largestMm: 40,
  heightMm: 40,
  slopedShare: 0,
  flatTopMm2: 1600,
  flatUnderMm2: 0,
  slender: false,
  roundWalls: false,
  needsSupports: false,
  lowAdhesion: false,
  thinWallMm: null,
  holeMm: null,
  vessel: false,
  footMm2: 1600,
  pointed: false,
  bulkMm2: 1600,
  solid: 1,
  apart: 0,
};
const read = (facts: Partial<PartFacts>) => readAnswers({ ...cube, ...facts });

describe("answers read from the part", () => {
  it("knows a part that works, one to look at, one that holds water, and says so of none", () => {
    expect(read({ holeMm: 5 })).toMatchObject({ sign: "holes", answers: { purpose: "use" } });
    expect(read({ solid: 0.3 })).toMatchObject({ sign: "frame", answers: { purpose: "use" } });
    expect(read({ slopedShare: 0.4 })).toMatchObject({ sign: "shape", answers: { purpose: "display" } });
    expect(read({ vessel: true, roundWalls: true, solid: 0.1 })).toMatchObject({ sign: "cup", answers: { wishes: ["water"] } });
    expect(read({})).toMatchObject({ sign: "plain", answers: { purpose: "sell" } });
  });

  it("does not take a figure with a hole for a bracket, a lid for a cup, or a box for a frame", () => {
    expect(read({ slopedShare: 0.4, holeMm: 4 }).sign).toBe("shape");
    expect(read({ vessel: true, roundWalls: true, heightMm: 8, solid: 0.2 }).sign).toBe("plain");
    expect(read({ vessel: true, solid: 0.15 }).sign).toBe("plain");
  });
});

describe("the rival", () => {
  it("is finer where layers show, quicker on long straight parts, and none for a part that works", () => {
    const { answers } = read({});
    expect(rivalOf({ ...cube, slopedShare: 0.4 }, answers, 600)).toBe("beautiful");
    expect(rivalOf(cube, answers, 600)).toBeNull();
    expect(rivalOf(cube, answers, 5 * 3600)).toBe("fast");
    expect(rivalOf({ ...cube, slopedShare: 0.4 }, { ...answers, purpose: "use" }, 5 * 3600)).toBeNull();
  });

  it("has to be worth the wait, or save enough of it", () => {
    expect(isBetter("beautiful", 45 * 60, 30 * 60)).toBe(true);
    expect(isBetter("beautiful", 8 * 3600, 4 * 3600)).toBe(false);
    expect(isBetter("fast", 3 * 3600, 4 * 3600)).toBe(true);
    expect(isBetter("fast", 3.9 * 3600, 4 * 3600)).toBe(false);
  });
});

describe("choosing alone", () => {
  const recipe = (taste: Taste) => ({ taste, process: taste }) as Recipe;
  const hands = (facts: Partial<PartFacts>, minutes: Partial<Record<Taste, number>>, tastes: Taste[] = ["fast", "balanced", "beautiful"]) => {
    const plan = vi.fn(async (answers: Answers) => ({ answers, facts: { ...cube, ...facts }, recipes: tastes.map(recipe), propped: () => null }) as unknown as GuidePlan);
    const slice = vi.fn(async (_: GuidePlan, r: Recipe) => {
      if (minutes[r.taste] === undefined) throw new Error("no slice");
      return { gcodePath: r.taste, summary: { printSeconds: minutes[r.taste]! * 60 } } as SliceResult;
    });
    return { plan, slice, live: () => true };
  };

  it("plans again with what it read and keeps the finer one when it costs little", async () => {
    const h = hands({ slopedShare: 0.4 }, { balanced: 60, beautiful: 70 });
    const made = await chooseAlone(h);
    expect(h.plan.mock.calls.at(-1)![0]).toMatchObject({ purpose: "display" });
    expect(made).toMatchObject({ sign: "shape", chosen: { recipe: { taste: "beautiful" }, result: { gcodePath: "beautiful" } } });
  });

  it("stays with the balanced one when the finer takes twice as long or does not slice", async () => {
    expect((await chooseAlone(hands({ slopedShare: 0.4 }, { balanced: 120, beautiful: 240 })))!.chosen!.recipe.taste).toBe("balanced");
    expect((await chooseAlone(hands({ slopedShare: 0.4 }, { balanced: 120 })))!.chosen!.recipe.taste).toBe("balanced");
  });

  it("slices a part that works only once, and says when nothing fits", async () => {
    const h = hands({ holeMm: 5 }, { balanced: 300 });
    expect((await chooseAlone(h))!.chosen!.recipe.taste).toBe("balanced");
    expect(h.slice).toHaveBeenCalledTimes(1);
    expect((await chooseAlone(hands({}, {}, [])))!.chosen).toBeNull();
  });
});
