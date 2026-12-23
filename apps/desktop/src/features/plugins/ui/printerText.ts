import { t } from "@/i18n/pt-BR";
import { formatNumber } from "@/lib/format";
import type { PrinterView } from "../runtime/host";
import type { Heat, PrinterState } from "../types";

/** One line on how the printer is. */
export function phaseText(view: PrinterView): string {
  if (view.phase === "ready") return view.status ? t.plugins.printer.states[view.status.state] : t.plugins.printer.waiting;
  return t.plugins.printer.phases[view.phase];
}

export const heatText = ({ now, target }: Heat) => `${formatNumber(now)} °C${target ? ` / ${formatNumber(target)} °C` : ""}`;

/** States in which a new print can start. */
export const FREE: PrinterState[] = ["idle", "finished"];
