import { t } from "@/i18n/pt-BR";
import type { AppError } from "../slicer/types";

export function errorText(e: AppError): string {
  if (e.code === "cloudInvalid") return problemText(e.detail);
  if (e.code === "cloudRefused") return refusedText(e.detail);
  const known = (t.printer.errors as unknown as Record<string, unknown>)[e.code];
  return typeof known === "string" ? known : t.printer.errors.generic;
}

/** `key` or `key:number` from the Rust side (brixell_anycubic_cloud::Problem::key). */
export function problemText(detail: string): string {
  const [key = "", num] = detail.split(":");
  const n = Number(num);
  const p = t.printer.problems;
  switch (key) {
    case "offline":
      return p.offline;
    case "busy":
      return p.busy;
    case "noAce":
      return p.noAce;
    case "slotCount":
      return p.slotCount;
    case "filamentTwice":
      return p.filamentTwice(n);
    case "noSuchSlot":
      return p.noSuchSlot(n);
    case "emptySlot":
      return p.emptySlot(n);
    case "emptyFile":
      return p.emptyFile;
    case "fileTooBig":
      return p.fileTooBig;
    case "fileNotRead":
      return p.fileNotRead;
    case "cameraUnavailable":
      return p.cameraUnavailable;
    default:
      return t.printer.errors.cloudInvalid;
  }
}

/** The cloud answers in English: known answers get our text, others are quoted. */
export function refusedText(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("no slicer found") || m.includes("no file found")) return t.printer.problems.fileNotRead;
  if (m.includes("storage") || m.includes("space")) return t.printer.problems.noSpace;
  if (m.includes("busy") || m.includes("printing")) return t.printer.problems.busy;
  if (m.includes("offline")) return t.printer.problems.offline;
  return message.trim() === "" ? t.printer.errors.cloudRefused : t.printer.errors.cloudRefusedWith(message.trim());
}
