import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LANGUAGES } from "@/i18n";
import { LOCALES } from "@/lib/locale";

const REPO = resolve(import.meta.dirname, "../../../../..");
const examples = JSON.parse(readFileSync(resolve(REPO, "resources/community/examples.json"), "utf8")) as {
  id: string;
  values: object;
  timesNozzle?: object;
}[];

describe.each(LOCALES.map((l) => l.id))("our examples in %s", (id) => {
  it("have a name and a text the app accepts, and a reason for every setting", async () => {
    const { all } = (await LANGUAGES[id]()).messages.community.examples;
    expect(Object.keys(all).sort()).toEqual(examples.map((e) => e.id).sort());
    for (const e of examples) {
      const words = all[e.id as keyof typeof all];
      // The rules of crates/core/src/community.rs: they are saved with these words.
      expect(words.name.length).toBeGreaterThanOrEqual(3);
      expect(words.name.length).toBeLessThanOrEqual(50);
      expect(words.name).not.toMatch(/[\\/:*?"<>|]/);
      expect(words.description.length).toBeGreaterThanOrEqual(20);
      expect(words.description.length).toBeLessThanOrEqual(600);
      expect(Object.keys(words.why).sort()).toEqual(Object.keys({ ...e.values, ...e.timesNozzle }).sort());
    }
  });
});
