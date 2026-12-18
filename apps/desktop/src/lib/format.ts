/** Number and time formatting for Brazilian Portuguese. */

const number = (digits: number) => new Intl.NumberFormat("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits });

export const formatNumber = (n: number, digits = 0) => number(digits).format(n);

export const formatMm = (n: number) => `${formatNumber(n, 1)} mm`;

export const formatGrams = (g: number) => `${formatNumber(g, g < 10 ? 2 : 1)} g`;

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const formatMoney = (n: number) => brl.format(n);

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
