import { useSyncExternalStore } from "react";

export type LocaleId = "pt-BR" | "en-US" | "es" | "de" | "fr" | "it" | "ja" | "ko" | "zh-CN";

export interface LocaleOption {
  id: LocaleId;
  label: string;
  available: boolean;
}

export const LOCALES: readonly LocaleOption[] = [
  { id: "pt-BR", label: "Português (Brasil)", available: true },
  { id: "en-US", label: "English", available: false },
  { id: "es", label: "Español", available: false },
  { id: "de", label: "Deutsch", available: false },
  { id: "fr", label: "Français", available: false },
  { id: "it", label: "Italiano", available: false },
  { id: "ja", label: "日本語", available: false },
  { id: "ko", label: "한국어", available: false },
  { id: "zh-CN", label: "简体中文", available: false },
];

const KEY = "brixell.locale";
const listeners = new Set<() => void>();

export function getLocale(): LocaleId {
  try {
    const v = localStorage.getItem(KEY);
    const match = LOCALES.find((l) => l.id === v && l.available);
    return match ? match.id : "pt-BR";
  } catch {
    return "pt-BR";
  }
}

export function setLocale(id: LocaleId): void {
  const option = LOCALES.find((l) => l.id === id);
  if (!option || !option.available) return;
  try {
    if (id === "pt-BR") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, id);
  } catch {
    // Ignore blocked storage.
  }
  if (typeof document !== "undefined") {
    document.documentElement.lang = id;
  }
  for (const cb of listeners) cb();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Active UI locale; re-renders when changed. */
export function useLocale() {
  const locale = useSyncExternalStore(subscribe, getLocale, () => "pt-BR" as const);
  return { locale, setLocale };
}
