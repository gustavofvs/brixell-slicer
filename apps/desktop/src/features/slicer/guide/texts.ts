import { because, guideLabels, guideUnits, t } from "@/i18n";
import { formatNumber } from "@/lib/format";
import { perLocale } from "@/lib/locale";
import { labelOf, valueOf } from "../../community/format";
import type { SettingDef, SettingValue } from "../types";
import type { Caution, Learned, Reason } from "./recipe";

const mm = (n: number) => `${formatNumber(n, 2)}\u00a0mm`;

function learnedText(r: Learned): string {
  const tx = t.guide.reasons.learned;
  switch (r.axis) {
    case "grip":
      return tx.grip(`${formatNumber(r.mm)}\u00a0mm`, r.slow);
    case "layer":
      return tx.layer(mm(r.mm));
    case "wall":
      return tx.wall(r.speed);
    case "gap":
      return r.closer ? tx.closer(mm(r.mm)) : tx.farther(mm(r.mm));
    case "top":
      return tx.top(r.layers);
    case "strength":
      return tx.strength(r.walls, `${formatNumber(r.infill)}%`);
  }
}

export const reasonKey = (r: Reason) => (r.id === "learned" ? `learned-${r.axis}` : r.id === "because" ? `because-${r.why}` : r.id);

/** A choice of Brix in one sentence. */
export function reasonText(r: Reason): string {
  const tx = t.guide.reasons;
  switch (r.id) {
    case "layer":
      return tx.layer[r.why](mm(r.mm));
    case "strength": {
      const infill = `${formatNumber(r.infill)}%`;
      if (r.light) return tx.strength.light(infill);
      return r.purpose === "display" ? tx.strength.display(infill) : tx.strength[r.purpose](r.walls, infill);
    }
    case "supports":
      return r.on ? tx.supportsOn : tx.supportsOff;
    case "supportless":
      return tx.supportless;
    case "brim":
      return tx.brim;
    case "turned":
      return tx.turned(r.count, r.less);
    case "ironing":
      return r.all ? tx.ironingAll : tx.ironingLast;
    case "seam":
      return tx.seam;
    case "precise":
      return tx.precise;
    case "slowWall":
      return tx.slowWall(r.speed);
    case "thinWalls":
      return tx.thinWalls(mm(r.mm));
    case "because":
      return because[r.why];
    case "learned":
      return learnedText(r);
  }
}

export function cautionText(c: Caution): string {
  return c.id === "heat" ? t.guide.cautions.heat(c.material) : t.guide.cautions.tooThin(mm(c.mm), mm(c.nozzle));
}

/** Only the decimals there are: 225, not 225,000. */
const short = perLocale("short", (l) => new Intl.NumberFormat(l, { maximumFractionDigits: 3 }));

export const decisionLabel = (id: string) => guideLabels[id] ?? labelOf(id);

/** A value with its unit, for settings, filaments and the printer alike. */
export function decisionValue(id: string, value: SettingValue, defs?: readonly SettingDef[]): string {
  const unit = guideUnits[id];
  return unit !== undefined && typeof value === "number" ? `${short().format(value)}${unit}` : valueOf(id, value, defs);
}
