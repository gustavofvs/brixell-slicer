import { t } from "@/i18n/pt-BR";
import type { BedReport } from "./bedApi";

/** One sentence for the answer, with its main reason. */
export function bedReportText(report: BedReport): string {
  const text = t.printer.bed;
  if (report.status === "clear") return text.clear;
  if (report.status === "occupied") return text.occupied;
  const reason = report.reasons[0];
  return reason ? text.reasons[reason] : text.uncertain;
}
