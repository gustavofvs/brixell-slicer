import { useSyncExternalStore } from "react";
import { getLocale, LOCALES, markLocale, systemLocale, type LocaleId } from "@/lib/locale";
import { applyLanguage, LANGUAGES } from ".";

const KEY = "brixell.locale";
const listeners = new Set<() => void>();

let choice: LocaleId | null = null;
/** Counts the switches, so a slow load never replaces a later pick. */
let turn = 0;

function savedChoice(): LocaleId | null {
  try {
    const saved = localStorage.getItem(KEY);
    return LOCALES.find((l) => l.id === saved)?.id ?? null;
  } catch {
    return null;
  }
}

async function show(id: LocaleId): Promise<void> {
  const mine = ++turn;
  const language = await LANGUAGES[id]();
  if (mine !== turn) return;
  applyLanguage(language);
  markLocale(id);
  document.documentElement.lang = id;
  for (const cb of listeners) cb();
}

/** Loads the language before the first screen is drawn. */
export async function startLocale(): Promise<void> {
  choice = savedChoice();
  await show(choice ?? systemLocale());
}

/** Changes the language at once; `null` follows the computer. */
export async function setLocale(id: LocaleId | null): Promise<void> {
  choice = id;
  try {
    if (id === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, id);
  } catch {
    // Storage blocked: the choice lasts until the app closes.
  }
  await show(id ?? systemLocale());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

/** The language in use and the saved choice (null: the computer's); re-renders when it changes. */
export function useLocale() {
  const locale = useSyncExternalStore(subscribe, getLocale);
  return { locale, choice, setLocale };
}

/** For what keeps its own copy of a text outside the screens. */
export const onLocaleChange = subscribe;
