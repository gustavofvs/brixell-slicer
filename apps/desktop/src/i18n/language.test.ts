import { afterEach, expect, it } from "vitest";
import { getCurrency } from "@/lib/currency";
import { formatDuration, formatList, formatNumber, formatPlain, midSentence } from "@/lib/format";
import { markLocale, systemLocale } from "@/lib/locale";
import { foldText, mentions } from "@/lib/text";
import { applyLanguage, because, LANGUAGES, settingTexts, t } from "./index";

afterEach(async () => {
  markLocale("pt-BR");
  applyLanguage(await LANGUAGES["pt-BR"]());
});

it("starts in the first language of the computer it speaks", () => {
  expect(systemLocale(["pt-PT", "en"])).toBe("pt-BR");
  expect(systemLocale(["de-AT"])).toBe("de");
  expect(systemLocale(["nl-NL", "fr-BE", "en"])).toBe("fr");
  expect(systemLocale(["zh-Hans-CN"])).toBe("zh-CN");
  // Someone who reads Traditional Chinese gets their next language, not Simplified.
  expect(systemLocale(["zh-TW", "ja"])).toBe("ja");
  expect(systemLocale(["nl-NL"])).toBe("en-US");
  expect(systemLocale([])).toBe("en-US");
});

it("changes every kind of text with the language", async () => {
  const before = [t.common.close, settingTexts.layer_height?.label, because.layer];
  applyLanguage(await LANGUAGES.de());
  const after = [t.common.close, settingTexts.layer_height?.label, because.layer];
  expect(after).toEqual(["Schließen", "Schichthöhe", expect.stringContaining("Form des Teils")]);
  after.forEach((text, i) => expect(text).not.toBe(before[i]));
});

it("writes numbers and money the way the language does", () => {
  expect(formatNumber(1234.5, 1)).toBe("1.234,5");
  expect(formatPlain(0.2)).toBe("0,2");
  expect(getCurrency()).toBe("BRL");
  expect(formatList(["a", "b", "c"])).toBe("a, b e c");
  expect(midSentence("Bico")).toBe("bico");
  markLocale("en-US");
  expect(formatNumber(1234.5, 1)).toBe("1,234.5");
  expect(formatPlain(0.2)).toBe("0.2");
  expect(getCurrency()).toBe("USD");
  markLocale("de");
  expect(midSentence("0,4-mm-Düse")).toBe("0,4-mm-Düse");
  markLocale("ja");
  expect(getCurrency()).toBe("JPY");
  expect(formatDuration(3725)).toContain("1");
});

it("understands a question to Brix in every language", async () => {
  for (const load of Object.values(LANGUAGES)) {
    const { assistant } = (await load()).messages;
    for (const [topic, words] of Object.entries(assistant.topics)) {
      for (const word of words) expect(mentions(foldText(word), [word]), `${topic}: ${word}`).toBe(true);
    }
  }
});
