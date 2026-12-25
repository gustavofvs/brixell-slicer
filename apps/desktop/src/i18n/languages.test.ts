import { describe, expect, it } from "vitest";
import { getLocale, LOCALES, markLocale, type LocaleId } from "@/lib/locale";
import { LANGUAGES, type Language } from "./index";

type Text = string | ((...args: unknown[]) => unknown);

/** Every text of a language by its path: "messages.common.close" → "Fechar". */
function texts(language: Language): Map<string, Text> {
  const found = new Map<string, Text>();
  const visit = (value: unknown, path: string) => {
    if (typeof value === "string" || typeof value === "function") found.set(path, value as Text);
    else if (value && typeof value === "object") for (const [key, inner] of Object.entries(value)) visit(inner, path ? `${path}.${key}` : key);
  };
  // A module also lists its own helpers, so only the parts the app reads count.
  const { messages, settings, guide } = language;
  visit({ messages, settings: { ...settings }, guide: { ...guide } }, "");
  return found;
}

/** What a text says for 0, 1 and 2, or null when it needs something other than plain values. */
function said(text: Text, id: LocaleId): string[] | null {
  if (typeof text === "string") return [text];
  const before = getLocale();
  markLocale(id);
  try {
    return [0, 1, 2].map((n) => text(...Array.from({ length: Math.max(text.length, 1) }, () => n))).flatMap((r) => (Array.isArray(r) ? r.map(String) : [String(r)]));
  } catch {
    return null;
  } finally {
    markLocale(before);
  }
}

/** Letters and words that only Portuguese has among the languages of the app. */
const PORTUGUESE = /[ãõ]|ções|ção|(?<!\p{L})(você|não|também|até|então|peça|camada|bico)(?!\p{L})/iu;
/** How many words in a row can match the original by chance: many more in a close language. */
const SAME_WORDS: Partial<Record<LocaleId, number>> = { es: 4, it: 4, fr: 3 };
/** Names, searches sent to an English site, and a Spanish label that is spelled the same. */
const SAME_ON_PURPOSE = new Set([
  "messages.calibration.kinds.pressureAdvance",
  "messages.profiles.fields.pressure_advance.label",
  "messages.plugins.printer.ways.bambu",
  "messages.hub.ideas.4.1",
  "messages.appSettings.lifetime",
]);

const source = await LANGUAGES["pt-BR"]();
const expected = texts(source);

it("reads thousands of texts, so an empty list never passes", () => {
  expect(expected.size).toBeGreaterThan(3500);
});

describe.each(LOCALES.filter((l) => l.id !== "pt-BR").map((l) => l.id))("%s", (id) => {
  it("has every text, and none left over from a text that is gone", async () => {
    const own = texts(await LANGUAGES[id]());
    const kind = (all: Map<string, Text>) => [...all].map(([path, text]) => `${path} (${typeof text})`);
    const mine = new Set(kind(own));
    const wanted = new Set(kind(expected));
    expect({ missing: [...wanted].filter((k) => !mine.has(k)), extra: [...mine].filter((k) => !wanted.has(k)) }).toEqual({ missing: [], extra: [] });
  });

  it("has nothing empty, broken or still in Portuguese", async () => {
    const own = texts(await LANGUAGES[id]());
    const wrong: string[] = [];
    for (const [path, text] of own) {
      const original = expected.get(path);
      if (original === undefined || SAME_ON_PURPOSE.has(path)) continue;
      const here = said(text, id);
      const there = said(original, "pt-BR");
      if (!there) continue;
      if (!here) {
        wrong.push(`${path}: fails with values the original accepts`);
        continue;
      }
      here.forEach((line, i) => {
        const before = there[i] ?? "";
        if (before.trim() && !line.trim()) wrong.push(`${path}: empty`);
        if (/undefined|NaN|"@"|\$\{/.test(line) && !/undefined|NaN|\$\{/.test(before)) wrong.push(`${path}: broken, "${line}"`);
        if (PORTUGUESE.test(line)) wrong.push(`${path}: Portuguese, "${line}"`);
        else if (line === before && line.split(/\s+/).filter((w) => /\p{L}{3}/u.test(w)).length >= (SAME_WORDS[id] ?? 2)) wrong.push(`${path}: same as the original, "${line}"`);
      });
    }
    expect([...new Set(wrong)]).toEqual([]);
  });
});
