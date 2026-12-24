/**
 * The texts on screen, in the language in use. Import from here, never from a language file.
 *
 * `t` and the setting texts change when the language does, so read them while drawing, not once
 * in a constant at the top of a file (`moduleLevel.test.ts` finds the ones that do).
 */
import type { LocaleId } from "@/lib/locale";
import { ptBR } from "./pt-BR";
import * as settingsPtBR from "./settings.pt-BR";
import type { Messages, SettingsMessages } from "./types";

export type { Messages, SettingsMessages, SettingText } from "./types";

export interface Language {
  messages: Messages;
  settings: SettingsMessages;
}

/** Only the language in use is loaded; Portuguese ships with the app because it is the source of the others. */
export const LANGUAGES: Record<LocaleId, () => Promise<Language>> = {
  "pt-BR": () => Promise.resolve({ messages: ptBR, settings: settingsPtBR }),
  "en-US": async () => ({ messages: (await import("./en-US")).enUS, settings: await import("./settings.en-US") }),
  es: async () => ({ messages: (await import("./es")).es, settings: await import("./settings.es") }),
  de: async () => ({ messages: (await import("./de")).de, settings: await import("./settings.de") }),
  fr: async () => ({ messages: (await import("./fr")).fr, settings: await import("./settings.fr") }),
  it: async () => ({ messages: (await import("./it")).it, settings: await import("./settings.it") }),
  ja: async () => ({ messages: (await import("./ja")).ja, settings: await import("./settings.ja") }),
  "zh-CN": async () => ({ messages: (await import("./zh-CN")).zhCN, settings: await import("./settings.zh-CN") }),
};

export let t: Messages = ptBR;
export let settingTexts: SettingsMessages["settingTexts"] = settingsPtBR.settingTexts;
export let orcaPageLabels: SettingsMessages["orcaPageLabels"] = settingsPtBR.orcaPageLabels;
export let orcaPageShort: SettingsMessages["orcaPageShort"] = settingsPtBR.orcaPageShort;
export let orcaGroupLabels: SettingsMessages["orcaGroupLabels"] = settingsPtBR.orcaGroupLabels;
export let strengthLabels: SettingsMessages["strengthLabels"] = settingsPtBR.strengthLabels;

export function applyLanguage({ messages, settings }: Language): void {
  t = messages;
  ({ settingTexts, orcaPageLabels, orcaPageShort, orcaGroupLabels, strengthLabels } = settings);
}
