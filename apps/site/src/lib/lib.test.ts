import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import articles from "@/generated/articles.json";
import docs from "@/generated/docs.json";
import nav from "@/generated/nav.json";
import printers from "@/generated/printers.json";
import print from "@/content/brix.print.json";
import { EXAMPLE } from "@/components/Calculator";
import { goodName, readSetup, reason } from "./account";
import { cost } from "./cost";
import { BEAD, packSmall, unpackSmall } from "./engine/paths";
import { findDocs, flat } from "./find";
import { installer } from "./release-links";
import { ROUTES } from "./site";

describe("search in the documentation", () => {
  it("ignores accents and puts pages named after the words first", () => {
    expect(flat("Calibração")).toBe("calibracao");
    expect(findDocs(docs.pt, "calibracao")[0]?.slug).toBe("calibrar");
    expect(findDocs(docs.en, "supports")[0]?.slug).toBe("supports");
  });
  it("needs every word, and answers nothing for nonsense", () => {
    expect(findDocs(docs.pt, "peça xyzzy")).toEqual([]);
  });
});

describe("documentation", () => {
  it("has every page in both languages", () => {
    expect(Object.values(nav).flat().every((n) => n.pt && n.en)).toBe(true);
  });
  it("links only to pages of the site that exist", () => {
    const pages = new Set<string>(Object.values(ROUTES).flatMap((r) => [r.pt, r.en]));
    for (const d of docs.pt) pages.add(`/docs/${d.slug}`);
    for (const d of docs.en) pages.add(`/en/docs/${d.slug}`);
    for (const kind of ["guides", "compare"] as const) for (const lang of ["pt", "en"] as const) for (const a of articles[kind][lang]) pages.add(`${ROUTES[kind][lang]}/${a.slug}`);
    for (const p of printers) for (const r of [ROUTES.printers.pt, ROUTES.printers.en]) pages.add(`${r}/${p.slug}`);
    const written = [...docs.pt, ...docs.en, ...Object.values(articles).flatMap((a) => [...a.pt, ...a.en])];
    for (const d of written) for (const [, to] of d.html.matchAll(/href="(\/[^"#]*)/g)) expect(pages, `${d.slug} → ${to}`).toContain(to);
  });
});

describe("the account", () => {
  it("drops a broken row and cuts what is too long", () => {
    expect(readSetup(null)).toBeNull();
    expect(readSetup({ id: "1", setup: { name: 5 } })).toBeNull();
    const s = readSetup({ id: "1", author: "ana", likes: "3", setup: { name: "n".repeat(500), process: { values: { a: 1, b: { evil: true } } }, filament: { base: "PLA @Kobra" } } });
    expect(s).toMatchObject({ likes: 3, material: "PLA", values: { a: 1 }, mine: false });
    expect(s?.name).toHaveLength(120);
  });
  it("knows the names the database takes", () => {
    expect(["ana", "ana-3d", "a1b"].every(goodName)).toBe(true);
    expect(["an", "Ana", "-ana", "a--b", "a".repeat(25), "ana maria"].some(goodName)).toBe(false);
  });
  it("tells a taken name from a lost session", () => {
    expect(reason({ code: "23505" })).toBe("taken");
    expect(reason({ code: "42501" })).toBe("signedOut");
    expect(reason(new TypeError("Failed to fetch"))).toBe("offline");
  });
});

describe("the installers", () => {
  it("point to the files of the release, or to the page of releases", () => {
    expect(installer("mac", { version: "0.3.0", date: null })).toMatch(/download\/v0\.3\.0\/Brixell\.Slicer_0\.3\.0_universal\.dmg$/);
    expect(installer("windows", null)).toMatch(/releases\/latest$/);
  });
});

describe("the print of the home page", () => {
  it("survives packing, and matches its numbers", () => {
    const paths = unpackSmall(new Uint8Array(gunzipSync(readFileSync(new URL("../content/brix.print.gz", import.meta.url)))));
    expect(paths.heights).toHaveLength(print.layers);
    expect(paths.ends.at(-1)).toBe(paths.beads.length / BEAD);
    expect(unpackSmall(packSmall(paths)).beads).toEqual(paths.beads);
  });
});

describe("the price calculator", () => {
  const plain = { grams: 100, hours: 10, spool: 100, watts: 100, kwh: 1, printer: 1000, life: 1000, minutes: 60, wage: 20, extras: 1, failures: 0, profit: 0, fee: 0, fixedFee: 0 };
  it("adds each part of the cost", () => {
    expect(cost(plain)).toMatchObject({ material: 10, energy: 1, wear: 10, work: 20, failed: 0, total: 42, price: 42 });
  });
  it("leaves the profit whole after the shop takes its share", () => {
    const c = cost({ ...plain, profit: 50, fee: 20, fixedFee: 4 });
    expect(c.price - c.fees).toBeCloseTo(63);
  });
  it("makes the good prints pay for the lost ones, and never divides by zero", () => {
    expect(cost({ ...plain, failures: 50 }).failed).toBeCloseTo(21);
    expect(cost({ ...plain, failures: 100, fee: 100, life: 0 }).price).toBeLessThan(Infinity);
  });
  it("matches what the page says about its example", () => {
    expect(cost(EXAMPLE.pt).material).toBe(5);
    expect(cost(EXAMPLE.pt).total).toBeGreaterThan(13);
    expect(cost(EXAMPLE.en).material).toBe(1);
    expect(cost(EXAMPLE.en).total).toBeGreaterThan(5);
  });
});

describe("guides and comparisons", () => {
  it("fit in a search result, and exist in both languages", () => {
    for (const a of Object.values(articles).flatMap((k) => [...k.pt, ...k.en])) {
      expect(a.head.length, a.head).toBeLessThanOrEqual(60);
      expect(a.description.length, a.slug).toBeLessThanOrEqual(160);
    }
    for (const k of Object.values(articles)) expect(k.pt.map((a) => a.updated)).toEqual(k.en.map((a) => a.updated));
  });
});
