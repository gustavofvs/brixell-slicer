/** Numbers, money and time the way the language of the app writes them. */
import { getCurrency } from "./currency";
import { getLocale, perLocale } from "./locale";

const number = (digits: number) =>
  perLocale(`number ${digits}`, (l) => new Intl.NumberFormat(l, { minimumFractionDigits: digits, maximumFractionDigits: digits }))();

export const formatNumber = (n: number, digits = 0) => number(digits).format(n);

/** For text boxes: "0,2" or "0.2", without zeros at the end or separators for thousands. */
export const formatPlain = (n: number, digits = 2) =>
  perLocale(`plain ${digits}`, (l) => new Intl.NumberFormat(l, { maximumFractionDigits: digits, useGrouping: false }))().format(n);

/** "a, b e c", "a, b, and c", "a、b、c". */
export const formatList = (items: readonly string[]) => perLocale("list", (l) => new Intl.ListFormat(l, { type: "conjunction" }))().format(items);

/** For a text that goes on in the middle of a sentence: "Bico 0,4 mm" → "bico 0,4 mm". German nouns keep their capital. */
export const midSentence = (text: string) => (getLocale() === "de" ? text : text.toLocaleLowerCase(getLocale()));

export const formatMm = (n: number) => `${formatNumber(n, 1)} mm`;

export const formatGrams = (g: number) => `${formatNumber(g, g < 10 ? 2 : 1)} g`;

export function formatMoney(n: number): string {
  const currency = getCurrency();
  return perLocale(`money ${currency}`, (l) => new Intl.NumberFormat(l, { style: "currency", currency, currencyDisplay: "narrowSymbol" }))().format(n);
}

/** 3725 s → "1 h 02 min"; 45 s → "1 min" (rounded up, never "0 min"). */
export function formatDuration(seconds: number): string {
  const totalMin = Math.max(1, Math.ceil(seconds / 60));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} min`;
  return `${h} h ${String(m).padStart(2, "0")} min`;
}

/** Short spans keep their seconds: 42 → "42 s", 125 → "2 min 05 s"; an hour or more uses formatDuration. */
export function formatSpan(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  if (s >= 3600) return formatDuration(s);
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}
