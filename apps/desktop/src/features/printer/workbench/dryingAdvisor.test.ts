import { describe, expect, it } from "vitest";
import type { CloudAceSlot } from "../cloudApi";
import { checkDryingSafety, recommendDrying } from "./dryingAdvisor";

function slot(index: number, material: string, loaded = true): CloudAceSlot {
  return { index, material, color: [255, 255, 255], loaded, rfid: false };
}

describe("dryingAdvisor", () => {
  it("falls back to safe default when no spools are loaded", () => {
    const rec = recommendDrying([slot(0, "", false)]);
    expect(rec.temp).toBe(45);
    expect(rec.hours).toBe(4);
    expect(rec.mixedCap).toBe(false);
  });

  it("recommends material profile for a single material", () => {
    const rec = recommendDrying([slot(0, "PETG"), slot(1, "PETG")]);
    expect(rec.temp).toBe(55);
    expect(rec.hours).toBe(4);
    expect(rec.mixedCap).toBe(false);
    expect(rec.reason).toContain("PETG");
  });

  it("caps temperature safely when PLA is mixed with PETG or ABS", () => {
    const rec = recommendDrying([slot(0, "PLA"), slot(1, "PETG")]);
    expect(rec.temp).toBe(45);
    expect(rec.mixedCap).toBe(true);
    expect(rec.limitingMaterial).toBe("PLA");
    expect(rec.reason).toContain("PLA");
  });

  it("warns when chosen temperature exceeds a loaded spool safety limit", () => {
    const warning = checkDryingSafety([slot(0, "PLA"), slot(1, "PETG")], 55);
    expect(warning).toContain("PLA");
    expect(warning).toContain("50°C");
    expect(checkDryingSafety([slot(0, "PETG")], 55)).toBeNull();
  });
});
