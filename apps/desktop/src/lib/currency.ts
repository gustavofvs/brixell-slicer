import { useSyncExternalStore } from "react";
import { getLocale, type LocaleId } from "./locale";

/** What the costs are typed and shown in. Nothing is converted: the person types their own prices. */
export const CURRENCIES = ["BRL", "USD", "EUR", "GBP", "JPY", "CNY", "ARS", "AUD", "CAD", "CHF", "CLP", "COP", "INR", "MXN", "PLN"] as const;
export type Currency = (typeof CURRENCIES)[number];

const KEY = "brixell.currency";
const COST_KEY = "brixell.cost";
const USUAL: Record<LocaleId, Currency> = { "pt-BR": "BRL", "en-US": "USD", es: "EUR", de: "EUR", fr: "EUR", it: "EUR", ja: "JPY", "zh-CN": "CNY" };

const listeners = new Set<() => void>();

/** The chosen one; before any choice, the usual one for the language. Prices typed before this option existed were in reais. */
export function getCurrency(): Currency {
  try {
    const saved = localStorage.getItem(KEY);
    const known = CURRENCIES.find((c) => c === saved);
    if (known) return known;
    if (localStorage.getItem(COST_KEY)) return "BRL";
  } catch {
    // Storage blocked: the usual one.
  }
  return USUAL[getLocale()];
}

export function setCurrency(currency: Currency): void {
  try {
    localStorage.setItem(KEY, currency);
  } catch {
    // Storage blocked: the usual one stays.
  }
  for (const cb of listeners) cb();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export const useCurrency = () => ({ currency: useSyncExternalStore(subscribe, getCurrency), setCurrency });

/** "R$", "€", "$": what goes beside a price box. */
export function currencySymbol(currency: Currency = getCurrency()): string {
  const part = new Intl.NumberFormat(getLocale(), { style: "currency", currency, currencyDisplay: "narrowSymbol" }).formatToParts(0).find((p) => p.type === "currency");
  return part?.value ?? currency;
}

/** Everyday prices per currency, only to start from: a spool per kg, 1 kWh and a mid-range printer. */
const STARTING: Partial<Record<Currency, { pricePerKg: number; energyPriceKwh: number; printerPrice: number }>> = {
  BRL: { pricePerKg: 100, energyPriceKwh: 0.9, printerPrice: 3500 },
  USD: { pricePerKg: 20, energyPriceKwh: 0.17, printerPrice: 400 },
  EUR: { pricePerKg: 20, energyPriceKwh: 0.3, printerPrice: 400 },
  GBP: { pricePerKg: 18, energyPriceKwh: 0.27, printerPrice: 350 },
  JPY: { pricePerKg: 3000, energyPriceKwh: 31, printerPrice: 60000 },
  CNY: { pricePerKg: 60, energyPriceKwh: 0.6, printerPrice: 2500 },
};

export const startingPrices = (currency: Currency = getCurrency()) => STARTING[currency];

/** A price as it can be paid: to the cent, or to the whole yen. */
export function toPayable(amount: number, currency: Currency = getCurrency()): number {
  const digits = new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  const unit = 10 ** digits;
  // 1.005 is stored a hair under itself and would lose its cent.
  return Math.round(amount * unit * (1 + Number.EPSILON)) / unit;
}
