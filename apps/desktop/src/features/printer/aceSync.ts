import { useCallback, useState } from "react";
import type { AceSlot } from "../slicer/state";
import { asAppError } from "../slicer/api";
import type { FilamentInfo } from "../slicer/types";
import { pickPrinter, rememberPrinter, type CloudAceBox, type CloudAceSlot, type CloudPrinter, type PrinterDetail } from "./cloudApi";
import { isBambu } from "./bambuApi";
import { printerApi } from "./printerApi";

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
  const sameName = (f: FilamentInfo) => [`anycubic${want}`, `bambu${want}`, `bambu${want}basic`].includes(squash(base(f.name))) || squash(base(f.name)) === want;
  const sameKind = (f: FilamentInfo) => f.material.toUpperCase() === kind;
  const now = filaments.find((f) => f.name === current);
  // Their own copy of that profile ("Anycubic PLA Silk (meu)") carries what they measured on the spool.
  const mine = (f: FilamentInfo) => f.user && [`anycubic${want}`, `bambu${want}`, `bambu${want}basic`].some((n) => squash(base(f.name)).startsWith(`${n}(`) || squash(base(f.name)).startsWith(`${n}（`));
  if (now && mine(now)) return now.name;
  if (now && (sameName(now) || (sameKind(now) && squash(kind) === want))) return now.name;
  return (
    filaments.find((f) => !f.user && sameName(f))?.name ??
    filaments.find((f) => sameName(f))?.name ??
    filaments.find((f) => !f.user && sameKind(f) && /^(anycubic|bambu) /.test(base(f.name)))?.name ??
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
  // A spool hanging outside only counts where its nozzle has no box.
  const boxes = detail.ace.filter((b) => !b.external);
  const outside = detail.ace.filter(
    (b) => b.external && (boxes.length === 0 || (b.nozzle != null && boxes.every((x) => x.nozzle != null && x.nozzle !== b.nozzle) && b.slots.some((s) => s.loaded))),
  );
  // The printer counts nozzles from the right, the plate from the left.
  const side = (b: CloudAceBox) => (b.nozzle == null ? {} : { nozzle: 1 - b.nozzle });
  const ace = [...boxes, ...outside].flatMap((b) => b.slots.map((s): CloudAceSlot & { side: { nozzle?: number } } => ({ ...s, side: side(b) }))).sort((a, b) => a.index - b.index);
  return ace.map((s, i) => {
    const before = current[i];
    if (!s.loaded) return { ...(before ?? { filament: fallback, color: "#cccccc" }), ...s.side };
    return {
      filament: pickFilament(s.material, filaments, before?.filament) ?? fallback,
      color: hexOf(s.color),
      ...s.side,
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

/**
 * Tests the connection and reads the filaments of the printer used last, among
 * the ones that can take the plate: a Bambu Lab one or one in the cloud.
 */
export function useAceSync(apply: (detail: PrinterDetail) => void, bambu = false) {
  const [state, setState] = useState<SyncState>({ status: "idle" });

  const run = useCallback(async () => {
    setState({ status: "working" });
    try {
      const status = await printerApi.status();
      if (!status.signedIn) {
        setState({ status: "signedOut" });
        return;
      }
      const list = (await printerApi.printers()).filter((p) => isBambu(p.id) === bambu);
      const printer = pickPrinter(list);
      if (!printer && (bambu || status.user === null)) {
        setState({ status: "signedOut" });
        return;
      }
      if (!printer) {
        setState({ status: "noPrinter" });
        return;
      }
      rememberPrinter(printer.id);
      const detail = await printerApi.printerDetail(printer.id);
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
  }, [apply, bambu]);

  return { state, run };
}
