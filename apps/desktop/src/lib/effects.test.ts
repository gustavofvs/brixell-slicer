import { afterEach, describe, expect, it } from "vitest";
import { getEffectsPreference, getGlassEdges, resolveEffects, setEffectsPreference, setGlassEdges, weakComputer } from "./effects";

describe("visual effects level", () => {
  afterEach(() => localStorage.clear());

  it("calls a computer with few cores or little memory weak", () => {
    expect(weakComputer({ hardwareConcurrency: 4, deviceMemory: 8 })).toBe(true);
    expect(weakComputer({ hardwareConcurrency: 8, deviceMemory: 2 })).toBe(true);
    expect(weakComputer({ hardwareConcurrency: 10, deviceMemory: 8 })).toBe(false);
    // WebKit reports no memory: cores alone decide.
    expect(weakComputer({ hardwareConcurrency: 8 })).toBe(false);
  });

  it("keeps the person's choice and writes it on the document", () => {
    setEffectsPreference("light");
    expect(getEffectsPreference()).toBe("light");
    expect(resolveEffects()).toBe("light");
    expect(document.documentElement.dataset.fx).toBe("light");
    setEffectsPreference("full");
    expect(document.documentElement.dataset.fx).toBe("full");
    setEffectsPreference("auto");
    expect(getEffectsPreference()).toBe("auto");
  });
});

describe("glass edges", () => {
  it("are off until asked for, and mark the page when on", () => {
    setGlassEdges(false);
    expect(getGlassEdges()).toBe(false);
    expect(document.documentElement.dataset.edges).toBeUndefined();
    setGlassEdges(true);
    expect(document.documentElement.dataset.edges).toBe("glass");
    setGlassEdges(false);
  });
});
