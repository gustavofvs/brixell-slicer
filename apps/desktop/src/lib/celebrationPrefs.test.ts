import { beforeEach, describe, expect, it } from "vitest";
import {
  getCelebrationPrefs,
  setBrixCelebrationEnabled,
  setBrixWindowShakeEnabled,
} from "./celebrationPrefs";

describe("celebrationPrefs", () => {
  beforeEach(() => {
    localStorage.clear();
    setBrixCelebrationEnabled(true);
    setBrixWindowShakeEnabled(true);
  });

  it("defaults both celebration and window shake to enabled", () => {
    expect(getCelebrationPrefs()).toEqual({
      celebrationEnabled: true,
      windowShakeEnabled: true,
    });
  });

  it("persists turning celebration and window shake off and back on", () => {
    setBrixCelebrationEnabled(false);
    expect(localStorage.getItem("brixell.brixCelebration")).toBe("off");
    expect(getCelebrationPrefs().celebrationEnabled).toBe(false);

    setBrixWindowShakeEnabled(false);
    expect(localStorage.getItem("brixell.brixWindowShake")).toBe("off");
    expect(getCelebrationPrefs().windowShakeEnabled).toBe(false);

    setBrixCelebrationEnabled(true);
    expect(localStorage.getItem("brixell.brixCelebration")).toBeNull();
    setBrixWindowShakeEnabled(true);
    expect(localStorage.getItem("brixell.brixWindowShake")).toBeNull();
    expect(getCelebrationPrefs()).toEqual({
      celebrationEnabled: true,
      windowShakeEnabled: true,
    });
  });
});
