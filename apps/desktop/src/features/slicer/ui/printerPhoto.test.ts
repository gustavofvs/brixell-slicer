import { describe, expect, it } from "vitest";
import { printerPhoto } from "./printerPhoto";

describe("printerPhoto", () => {
  it("finds the photo by model, by profile name and without the maker", () => {
    expect(printerPhoto("Bambu Lab A1 mini")?.src).toContain("bambu-lab-a1-mini");
    expect(printerPhoto("Bambu Lab A1 0.4 nozzle")?.src).toMatch(/bambu-lab-a1\.webp/);
    expect(printerPhoto("Kobra S1 Combo")?.src).toContain("anycubic-kobra-s1.webp");
    expect(printerPhoto("Anycubic Kobra 4")?.src).toContain("kobra-4");
  });

  it("never shows a sibling of an unknown printer", () => {
    expect(printerPhoto("Anycubic Kobra 9")).toBeNull();
    expect(printerPhoto(undefined)).toBeNull();
  });
});
