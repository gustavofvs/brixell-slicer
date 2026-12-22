import { describe, expect, it } from "vitest";
import { orcaGroupLabels, orcaPageLabels, settingTexts } from "@/i18n/settings.pt-BR";
import { ORCA_LAYOUT, orcaHome, orcaPages } from "./orcaLayout";
import type { SettingDef } from "./types";

const def = (id: string): SettingDef => ({ id, group: "quality", level: "advanced", section: "x", kind: { type: "toggle" } }) as SettingDef;
const placed = ORCA_LAYOUT.flatMap((p) => p.groups.flatMap((g) => g.settings));

describe("Orca layout", () => {
  it("places every setting the app explains, each exactly once", () => {
    expect(new Set(placed).size).toBe(placed.length);
    expect(Object.keys(settingTexts).filter((id) => !placed.includes(id))).toEqual([]);
  });

  it("has a name for every page and group", () => {
    for (const { page, groups } of ORCA_LAYOUT) {
      expect(orcaPageLabels[page]).toBeTruthy();
      for (const g of groups) expect(orcaGroupLabels[g.id]).toBeTruthy();
    }
  });

  it("never hides a setting it does not know", () => {
    expect(orcaHome("brand_new")).toEqual({ page: "others", group: "more" });
    const pages = orcaPages([def("layer_height"), def("brand_new")], true);
    expect(pages.map((p) => p.page)).toEqual(["quality", "others"]);
    expect(pages[1]!.groups[0]!.defs[0]!.id).toBe("brand_new");
  });

  it("leaves the multimaterial page out for a printer with one filament", () => {
    expect(orcaPages([def("enable_prime_tower")], false)).toEqual([]);
  });
});
