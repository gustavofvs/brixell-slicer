import { afterEach, describe, expect, it } from "vitest";
import { getEffectsPreference, resolveEffects, setEffectsPreference, weakComputer } from "./effects";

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
