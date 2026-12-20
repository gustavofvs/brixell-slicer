import { useCallback, useState } from "react";
import type { AceSlot } from "../slicer/state";
import { asAppError } from "../slicer/api";
import type { FilamentInfo } from "../slicer/types";
import { cloudApi, pickPrinter, rememberPrinter, type CloudAceSlot, type CloudPrinter, type PrinterDetail } from "./cloudApi";

export { pickPrinter } from "./cloudApi";

export function hexOf([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b]
    .map((c) =>
      Math.max(0, Math.min(255, Math.round(c)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

const base = (name: string) => name.replace(/ @.*$/, "").trim().toLowerCase();
const squash = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "");

/**
 * Filament profile for what the ACE reports ("PETG", "PLA Silk", "PLA+"):
 * the one already in the slot when it is that material, else "Anycubic
 * <material>", else any system profile of that type, else a user one.
 */
export function pickFilament(material: string, filaments: FilamentInfo[], current: string | undefined): string | undefined {
  const want = squash(material);
  if (!want) return current;
  const kind = /^(PLA|PETG|ABS|ASA|TPU|PA|PC|HIPS|PVA)/i.exec(material.trim())?.[1]?.toUpperCase() ?? material.trim().toUpperCase();
  const sameName = (f: FilamentInfo) => squash(base(f.name)) === `anycubic${want}` || squash(base(f.name)) === want;
  const sameKind = (f: FilamentInfo) => f.material.toUpperCase() === kind;
  const now = filaments.find((f) => f.name === current);
  if (now && (sameName(now) || (sameKind(now) && squash(kind) === want))) return now.name;
  return (
    filaments.find((f) => !f.user && sameName(f))?.name ??
    filaments.find((f) => sameName(f))?.name ??
    filaments.find((f) => !f.user && sameKind(f) && base(f.name).startsWith("anycubic"))?.name ??
    filaments.find((f) => !f.user && sameKind(f))?.name ??
    filaments.find(sameKind)?.name ??
    current
  );
}

/**
 * The plate's slots as the printer's ACE has them: one per ACE slot, in
 * order. A slot with no spool keeps what the plate had there.
 */
export function slotsFromAce(detail: PrinterDetail, filaments: FilamentInfo[], current: AceSlot[], fallback: string): AceSlot[] {
  const ace: CloudAceSlot[] = detail.ace.flatMap((b) => b.slots).sort((a, b) => a.index - b.index);
  return ace.map((s, i) => {
    const before = current[i];
    if (!s.loaded) return before ?? { filament: fallback, color: "#cccccc" };
    return {
      filament: pickFilament(s.material, filaments, before?.filament) ?? fallback,
      color: hexOf(s.color),
    };
  });
}

export type SyncState =
  | { status: "idle" }
  | { status: "working" }
  | { status: "signedOut" }
  | { status: "done"; printer: CloudPrinter; slots: number; loaded: number; at: Date }
  | { status: "noPrinter" }
  | { status: "noAce"; printer: CloudPrinter }
  | { status: "error"; error: ReturnType<typeof asAppError> };

/** Tests the cloud connection and reads the ACE of the printer used last. */
export function useAceSync(apply: (detail: PrinterDetail) => void) {
  const [state, setState] = useState<SyncState>({ status: "idle" });

  const run = useCallback(async () => {
    setState({ status: "working" });
    try {
      const status = await cloudApi.status();
      if (!status.signedIn) {
        setState({ status: "signedOut" });
        return;
      }
      const printer = pickPrinter(await cloudApi.printers());
      if (!printer) {
        setState({ status: "noPrinter" });
        return;
      }
      rememberPrinter(printer.id);
      const detail = await cloudApi.printerDetail(printer.id);
      const slots = detail.ace.flatMap((b) => b.slots);
      if (slots.length === 0) {
        setState({ status: "noAce", printer: detail.printer });
        return;
      }
      apply(detail);
      setState({ status: "done", printer: detail.printer, slots: slots.length, loaded: slots.filter((s) => s.loaded).length, at: new Date() });
    } catch (e) {
      const error = asAppError(e);
      setState(error.code === "cloudExpired" || error.code === "cloudNoToken" ? { status: "signedOut" } : { status: "error", error });
    }
  }, [apply]);

  return { state, run };
}
