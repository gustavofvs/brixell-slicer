export type LocaleId = "pt-BR" | "en-US" | "es" | "de" | "fr" | "it" | "ja" | "zh-CN";

/** Each language by its own name, so people find theirs even when the app is in another one. */
export const LOCALES: readonly { id: LocaleId; label: string }[] = [
  { id: "pt-BR", label: "Português (Brasil)" },
  { id: "en-US", label: "English" },
  { id: "es", label: "Español" },
  { id: "de", label: "Deutsch" },
  { id: "fr", label: "Français" },
  { id: "it", label: "Italiano" },
  { id: "ja", label: "日本語" },
  { id: "zh-CN", label: "简体中文" },
];

/** Portuguese until the app starts, which is also what the tests read. */
let active: LocaleId = "pt-BR";

/** The language of the interface now. Also the one for dates and numbers. */
export const getLocale = (): LocaleId => active;

/** Only for `i18n/language.ts`, which loads the texts along with it. */
export const markLocale = (id: LocaleId): void => {
  active = id;
};

/** The first language of the computer that the app speaks; English when it speaks none of them. */
export function systemLocale(languages: readonly string[] = navigator.languages ?? [navigator.language]): LocaleId {
  for (const tag of languages) {
    const lower = tag.toLowerCase();
    // Traditional Chinese readers are better served by their next language than by Simplified.
    if (/^zh-(hant|tw|hk|mo)/.test(lower)) continue;
    const match = LOCALES.find((l) => l.id.split("-")[0] === lower.split("-")[0]);
    if (match) return match.id;
  }
  return "en-US";
}

const formats = new Map<string, unknown>();

/** Makes an Intl formatter once per language: they are slow to create and some are read on every frame. */
export function perLocale<T>(name: string, make: (locale: LocaleId) => T): () => T {
  return () => {
    const key = `${active} ${name}`;
    if (!formats.has(key)) formats.set(key, make(active));
    return formats.get(key) as T;
  };
}
