import { because, guideLabels, guideUnits, t } from "@/i18n";
import { formatNumber } from "@/lib/format";
import { perLocale } from "@/lib/locale";
import { labelOf, valueOf } from "../../community/format";
import type { SettingDef, SettingValue } from "../types";
import type { Caution, Learned, Reason } from "./recipe";

const mm = (n: number) => `${formatNumber(n, 2)}\u00a0mm`;

function learnedText(r: Learned): string {
  const tx = t.guide.reasons.learned;
  return r.axis === "gap" ? (r.closer ? tx.closer : tx.farther) : tx[r.axis];
}

export const reasonKey = (r: Reason) =>
  r.id === "learned" ? `learned-${r.axis}` : r.id === "because" ? `because-${r.why}` : r.id === "wish" ? `wish-${r.wish}` : r.id;

/** A choice of Brix in one sentence, without numbers or names of settings: those are in the full list. */
export function reasonText(r: Reason): string {
  const tx = t.guide.reasons;
  switch (r.id) {
    case "layer":
      return tx.layer[r.why];
    case "strength":
      return tx.strength[r.light ? "light" : r.purpose];
    case "wish":
      return tx.wish[r.wish];
    case "standsHeat":
      return tx.standsHeat(r.material);
    case "supports":
      return r.on ? tx.supportsOn : tx.supportsOff;
    case "turned":
      return tx.turned(r.count, r.less);
    case "ironing":
      return r.all ? tx.ironingAll : tx.ironingLast;
    case "because":
      return because[r.why];
    case "learned":
      return learnedText(r);
    default:
      return tx[r.id];
  }
}

export function cautionText(c: Caution): string {
  const tx = t.guide.cautions;
  switch (c.id) {
    case "tooThin":
      return tx.tooThin(mm(c.mm), mm(c.nozzle));
    case "unmixable":
      return tx.unmixable(c.one, c.other);
    case "clogs":
      return tx.clogs(c.material, mm(c.nozzle));
    case "wears":
      return c.sure ? tx.wears(c.material) : tx.mayWear(c.material);
    case "heat": {
      const text = tx.heat(c.material, `${formatNumber(c.celsius)}\u00a0°C`);
      // Languages without spaces between sentences end them with a full-width stop.
      return c.better ? text : `${text}${text.endsWith("。") ? "" : " "}${tx.heatNoSpool}`;
    }
    case "byHand":
      return tx.byHand(c.material, c.changer);
    default:
      return tx[c.id](c.material);
  }
}

/** Only the decimals there are: 225, not 225,000. */
const short = perLocale("short", (l) => new Intl.NumberFormat(l, { maximumFractionDigits: 3 }));

export const decisionLabel = (id: string) => guideLabels[id] ?? labelOf(id);

/** A value with its unit, for settings, filaments and the printer alike. */
export function decisionValue(id: string, value: SettingValue, defs?: readonly SettingDef[]): string {
  const unit = guideUnits[id];
  return unit !== undefined && typeof value === "number" ? `${short().format(value)}${unit}` : valueOf(id, value, defs);
}
