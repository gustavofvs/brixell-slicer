import { readdirSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "vitest";

// macOS and Windows do not tell "Quote" from "quote": importing "./Quote" there
// can pick quote.ts instead of Quote.tsx, and only Linux builds without noticing.
test("no two modules have names that differ only in casing", () => {
  const seen = new Map<string, string>();
  const clashes: string[] = [];
  const src = resolve(import.meta.dirname, "..");
  for (const path of readdirSync(src, { recursive: true, encoding: "utf8" })) {
    if (!/\.tsx?$/.test(path)) continue;
    const name = path.replace(/\.tsx?$/, "");
    const other = seen.get(name.toLowerCase());
    if (other !== undefined && !/\.test$/.test(name)) clashes.push(`${other} and ${path}`);
    seen.set(name.toLowerCase(), path);
  }
  expect(clashes).toEqual([]);
});
