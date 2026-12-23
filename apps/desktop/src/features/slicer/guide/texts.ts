import { t } from "@/i18n/pt-BR";
import { formatNumber } from "@/lib/format";
import type { Caution, Reason } from "./recipe";

const mm = (n: number) => `${formatNumber(n, 2)}\u00a0mm`;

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
  }
}

export function cautionText(c: Caution): string {
  return c.id === "heat" ? t.guide.cautions.heat(c.material) : t.guide.cautions.tooThin(mm(c.mm), mm(c.nozzle));
}
