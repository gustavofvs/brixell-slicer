import { beforeEach, describe, expect, it } from "vitest";
import { FIRST_TASTE, loadTaste, MAX_NAME, namesIn, optionsFor, saveTaste, sizeOf } from "./makerModel";

describe("names of a piece", () => {
  it("takes one name, or one per line without the empty ones", () => {
    expect(namesIn("  Ana\nClara ", false)).toEqual(["Ana Clara"]);
    expect(namesIn("Ana\n\n  João \n", true)).toEqual(["Ana", "João"]);
    expect(namesIn(" \n ", true)).toEqual([]);
    expect(namesIn("a".repeat(200), false)[0]).toHaveLength(MAX_NAME);
  });
});

describe("what was chosen last time", () => {
  beforeEach(() => localStorage.clear());

  it("comes back, with a size for each piece", () => {
    const taste = { ...FIRST_TASTE, kind: "medal" as const, font: "Anton" as const, sizes: { medal: 50 }, holes: false };
    saveTaste(taste);
    expect(loadTaste()).toEqual(taste);
    expect(sizeOf(taste)).toBe(50);
    expect(sizeOf({ ...taste, kind: "keychain" })).toBe(70);
    expect(optionsFor(taste, "Ana", " 2026 ")).toEqual({ kind: "medal", text: "Ana", second: "2026", font: "Anton", size: 50, holes: false });
  });

  it("ignores what is damaged", () => {
    for (const bad of ["{", "null", "3", '{"kind":"car","font":"Arial","colors":{"base":"url(x)"},"sizes":{"medal":"big"}}']) {
      localStorage.setItem("brixell.maker", bad);
      expect(loadTaste()).toEqual(FIRST_TASTE);
    }
    localStorage.setItem("brixell.maker", '{"sizes":{"medal":9000}}');
    expect(loadTaste().sizes).toEqual({ medal: 100 });
  });
});
