import { describe, expect, it } from "vitest";
import { settingGroupLabels, settingPageLabels, settingShort, settingTexts } from "@/i18n";
import { SETTINGS_LAYOUT, settingHome, settingPages, settingUse } from "./settingsLayout";
import type { SettingDef } from "./types";

const def = (id: string): SettingDef => ({ id, group: "quality", level: "advanced", section: "x", kind: { type: "toggle" } }) as SettingDef;
const placed = SETTINGS_LAYOUT.flatMap((p) => p.groups.flatMap((g) => g.settings));

describe("settings layout", () => {
  it("places every setting the app explains, each exactly once", () => {
    expect(new Set(placed).size).toBe(placed.length);
    expect(Object.keys(settingTexts).filter((id) => !placed.includes(id))).toEqual([]);
  });

  it("has a name for every page and group", () => {
    for (const { page, groups } of SETTINGS_LAYOUT) {
      expect(settingPageLabels[page]).toBeTruthy();
      for (const g of groups) expect(settingGroupLabels[g.id]).toBeTruthy();
    }
  });

  it("never hides a setting it does not know", () => {
    expect(settingHome("brand_new")).toEqual({ page: "others", group: "more" });
    const pages = settingPages([def("layer_height"), def("brand_new")], true);
    expect(pages.map((p) => p.page)).toEqual(["quality", "others"]);
    expect(pages[1]!.groups[0]!.defs[0]!.id).toBe("brand_new");
  });

  it("leaves out what needs several filaments for a printer with one filament", () => {
    expect(settingPages([def("enable_prime_tower")], false)).toEqual([]);
  });

  it("has short names only for settings it places", () => {
    expect(Object.keys(settingShort).filter((id) => !placed.includes(id))).toEqual([]);
  });
});

describe("settings that depend on others", () => {
  it("hides or dims a line with nothing to do, and says what it needs", () => {
    expect(settingUse("ironing_flow", { ironing_type: "no ironing" })).toEqual({ state: "hidden", needs: "ironing_type" });
    expect(settingUse("ironing_flow", { ironing_type: "top" })).toEqual({ state: "on" });
    expect(settingUse("support_top_z_distance", { enable_support: false })).toEqual({ state: "dim", needs: "enable_support" });
  });

  it("follows the chain up", () => {
    expect(settingUse("fuzzy_skin_scale", { fuzzy_skin: "none", fuzzy_skin_noise_type: "perlin" })).toEqual({ state: "hidden", needs: "fuzzy_skin" });
    expect(settingUse("tree_support_branch_angle", { enable_support: false, support_type: "tree(auto)" })).toEqual({ state: "dim", needs: "enable_support" });
    expect(settingUse("tree_support_tip_diameter", { enable_support: false, support_type: "tree(auto)" }).state).toBe("dim");
    expect(settingUse("prime_tower_rib_width", { enable_prime_tower: false, prime_tower_rib_wall: true }).state).toBe("hidden");
  });

  it("shows the branch sizes of the tree in use", () => {
    const organic = { enable_support: true, support_type: "tree(auto)", support_style: "organic" };
    expect(settingUse("tree_support_branch_angle_organic", organic).state).toBe("on");
    expect(settingUse("tree_support_branch_angle", organic).state).toBe("hidden");
    expect(settingUse("tree_support_branch_angle", { support_type: "normal(auto)" }).needs).toBe("support_type");
  });

  it("keeps support settings lit for a raft", () => {
    expect(settingUse("support_base_pattern", { enable_support: false, raft_layers: 3 }).state).toBe("on");
  });

  it("hides nothing when the profile does not say", () => {
    for (const id of placed) expect(settingUse(id, {})).toEqual({ state: "on" });
  });

  it("dims what automatic supports decide, and keeps the lines of branches", () => {
    const auto = { enable_support: true, brixell_support_auto: true, support_type: "normal(auto)" };
    expect(settingUse("support_type", auto)).toEqual({ state: "dim", needs: "brixell_support_auto" });
    expect(settingUse("support_top_z_distance", auto).state).toBe("on");
    expect(settingUse("tree_support_branch_angle", auto).state).toBe("on");
    expect(settingUse("support_type", { ...auto, brixell_support_auto: false }).state).toBe("on");
    expect(settingUse("brixell_support_auto", { ...auto, enable_support: false })).toEqual({ state: "dim", needs: "enable_support" });
  });
});
