import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import examples from "../../../../resources/community/examples.json";
import { pluginPicture, setupPicture } from "./shelf";

const setup = (values: Record<string, unknown>, infill = 15) => ({ setup: { process: { values } }, summary: { sparse_infill_density: infill } });
const root = resolve(__dirname, "../../../..");

describe("pictures of the shelf", () => {
  it("has one for each setup of ours", () => {
    for (const e of examples) expect(setupPicture(setup({}), e.id).url, e.id).toContain(`${e.id}.webp`);
  });

  it("has one for each plugin that ships with the app", () => {
    const official = readdirSync(resolve(root, "resources/plugins"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    const shown = readdirSync(resolve(root, "docs/plugins/examples")).filter((id) => existsSync(resolve(root, "docs/plugins/examples", id, "icon.svg")));
    expect(official.length + shown.length).toBeGreaterThan(8);
    for (const id of [...official, ...shown]) expect(pluginPicture(id)?.url, id).toContain(`plugin-${id}.webp`);
    expect(pluginPicture("someone-elses")).toBeNull();
  });

  it("shows what a shared setup does, and its infill when nothing stands out", () => {
    expect(setupPicture(setup({ spiral_mode: true }), "x").url).toContain("vase");
    expect(setupPicture(setup({ fuzzy_skin: "external" }), "x").url).toContain("texture");
    expect(setupPicture(setup({ fuzzy_skin: "none", ironing_type: "no ironing" }, 10), "x").url).toContain("inside-10-");
    expect(setupPicture(setup({}, 60), "x").url).toContain("inside-45-");
    for (const id of ["a", "b", "c", "d"]) for (const n of [0, 20, 100]) expect(setupPicture(setup({}, n), id).url).toBeDefined();
  });
});
