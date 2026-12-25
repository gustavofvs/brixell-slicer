/**
 * The texts on screen, in the language in use. Import from here, never from a language file.
 *
 * `t` and the setting texts change when the language does, so read them while drawing, not once
 * in a constant at the top of a file (`moduleLevel.test.ts` finds the ones that do).
 */
import type { LocaleId } from "@/lib/locale";
import * as guidePtBR from "./guide.pt-BR";
import { ptBR } from "./pt-BR";
import * as settingsPtBR from "./settings.pt-BR";
import type { GuideMessages, Messages, SettingsMessages } from "./types";

export type { GuideMessages, Messages, SettingsMessages, SettingText, Why } from "./types";

export interface Language {
  messages: Messages;
  settings: SettingsMessages;
  guide: GuideMessages;
}

/** Only the language in use is loaded; Portuguese ships with the app because it is the source of the others. */
export const LANGUAGES: Record<LocaleId, () => Promise<Language>> = {
  "pt-BR": () => Promise.resolve({ messages: ptBR, settings: settingsPtBR, guide: guidePtBR }),
  "en-US": async () => ({ messages: (await import("./en-US")).enUS, settings: await import("./settings.en-US"), guide: await import("./guide.en-US") }),
  es: async () => ({ messages: (await import("./es")).es, settings: await import("./settings.es"), guide: await import("./guide.es") }),
  de: async () => ({ messages: (await import("./de")).de, settings: await import("./settings.de"), guide: await import("./guide.de") }),
  fr: async () => ({ messages: (await import("./fr")).fr, settings: await import("./settings.fr"), guide: await import("./guide.fr") }),
  it: async () => ({ messages: (await import("./it")).it, settings: await import("./settings.it"), guide: await import("./guide.it") }),
  ja: async () => ({ messages: (await import("./ja")).ja, settings: await import("./settings.ja"), guide: await import("./guide.ja") }),
  "zh-CN": async () => ({ messages: (await import("./zh-CN")).zhCN, settings: await import("./settings.zh-CN"), guide: await import("./guide.zh-CN") }),
};

export let t: Messages = ptBR;
export let settingTexts: SettingsMessages["settingTexts"] = settingsPtBR.settingTexts;
export let settingPageLabels: SettingsMessages["settingPageLabels"] = settingsPtBR.settingPageLabels;
export let settingPageShort: SettingsMessages["settingPageShort"] = settingsPtBR.settingPageShort;
export let settingGroupLabels: SettingsMessages["settingGroupLabels"] = settingsPtBR.settingGroupLabels;
export let settingShort: SettingsMessages["settingShort"] = settingsPtBR.settingShort;
export let strengthLabels: SettingsMessages["strengthLabels"] = settingsPtBR.strengthLabels;
export let because: GuideMessages["because"] = guidePtBR.because;
export let guideLabels: GuideMessages["guideLabels"] = guidePtBR.guideLabels;
export let guideUnits: GuideMessages["guideUnits"] = guidePtBR.guideUnits;

export function applyLanguage({ messages, settings, guide }: Language): void {
  t = messages;
  ({ settingTexts, settingPageLabels, settingPageShort, settingGroupLabels, settingShort, strengthLabels } = settings);
  ({ because, guideLabels, guideUnits } = guide);
}
