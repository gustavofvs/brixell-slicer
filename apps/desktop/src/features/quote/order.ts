import { projectContent } from "../slicer/projectContent";
import type { SlicerState } from "../slicer/state";
import type { ErpQuote, QuoteProject } from "../erp/api";
import type { Batch } from "./quoteModel";

/**
 * The project goes along only when printing it once makes one of what was
 * quoted: the ERP prints it once for each one ordered.
 */
export const printsOne = (batch: Pick<Batch, "made" | "plates">) => batch.made === 1 && batch.plates.all === 1;

export function projectOf(s: SlicerState, batch: Batch): QuoteProject | null {
  if (!s.setup || !printsOne(batch)) return null;
  const name = batch.name.replace(/[\\/:*?"<>|]/g, " ").trim() || "project";
  return { name: `${name}.3mf`, ...projectContent(s, s.setup) };
}

/** The quote as the ERP takes it. */
export function orderOf(
  batch: Pick<Batch, "seconds" | "made">,
  order: { name: string; colors: string; buyer: string; quantity: number; price: number; days: number; currency: string },
  now = new Date(),
): ErpQuote {
  // Until the end of that day, where the person is.
  const due = new Date(now.getFullYear(), now.getMonth(), now.getDate() + order.days, 23, 59, 59);
  return {
    name: order.name.trim(),
    label: order.colors.trim(),
    buyer: order.buyer.trim(),
    due_at: due.toISOString(),
    quantity: order.quantity,
    price_cents: Math.round(order.price * 100),
    currency: order.currency,
    seconds: Math.round(batch.seconds / batch.made),
  };
}
