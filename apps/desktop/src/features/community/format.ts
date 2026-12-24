import { settingTexts, t } from "@/i18n";
import { perLocale } from "@/lib/locale";
import type { SettingDef } from "../slicer/types";
import { formatNumber } from "@/lib/format";

const number = perLocale("setup value", (l) => new Intl.NumberFormat(l, { maximumFractionDigits: 3 }));

const profileField = (id: string) => (t.profiles.fields as Record<string, { label: string } | undefined>)[id];

/** "0.20mm Standard @Anycubic Kobra 4" without the printer, which is shown apart. */
export function shortName(profile: string): string {
  return profile.replace(/\s*@.*$/, "");
}

/** "Anycubic Kobra 4 0.4 nozzle" as "Anycubic Kobra 4, bico 0,4 mm". */
export function printerName(printer: string): string {
  return printer.replace(/ ([\d.]+) nozzle$/, (_, size: string) => `, ${t.community.nozzleSize(formatNumber(Number(size), 1))}`);
}

export function labelOf(id: string): string {
  return settingTexts[id]?.label ?? profileField(id)?.label ?? id;
}

/** A value as the settings screen shows it, unit included when we know it. */
export function valueOf(id: string, value: unknown, defs: readonly SettingDef[] = []): string {
  if (value === undefined || value === null) return "–";
  if (typeof value === "boolean") return value ? t.community.on : t.community.off;
  if (typeof value === "number") {
    const kind = defs.find((d) => d.id === id)?.kind;
    const unit = kind?.type === "number" ? (kind.percent ? "%" : kind.unit && ` ${kind.unit}`) : /temp/.test(id) ? " °C" : "";
    return number().format(value) + unit;
  }
  return settingTexts[id]?.options?.[String(value)] ?? String(value);
}
