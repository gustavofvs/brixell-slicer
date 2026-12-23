import type { MachineInfo } from "../slicer/types";

/** One printer as people know it; the nozzles are its profiles. */
export interface PrinterModel {
  model: string;
  /** The model without the maker's name in front. */
  label: string;
  vendor: string;
  bedSize: [number, number];
  maxHeight: number;
  /** By nozzle size, smallest first. */
  nozzles: MachineInfo[];
}

const VENDORS = ["Anycubic", "Bambu Lab"];

export function vendorOf(m: Pick<MachineInfo, "vendor" | "name" | "model">): string {
  if (m.vendor) return m.vendor;
  return VENDORS.find((v) => m.model.startsWith(v) || m.name.startsWith(v)) ?? "";
}

/** The model without the maker's name in front. */
export function shortModel(m: Pick<MachineInfo, "vendor" | "name" | "model">): string {
  const vendor = vendorOf(m);
  return vendor && m.model.startsWith(vendor) ? m.model.slice(vendor.length).trim() || m.model : m.model;
}

/** The maker's printers, one entry per model, in the order the app lists them. Profiles the user saved are copies, so they stay out. */
export function groupPrinters(machines: readonly MachineInfo[]): PrinterModel[] {
  const byModel = new Map<string, PrinterModel>();
  for (const m of machines) {
    if (m.user) continue;
    const vendor = vendorOf(m);
    const key = `${vendor}/${m.model}`;
    const known = byModel.get(key);
    if (known) known.nozzles.push(m);
    else {
      byModel.set(key, {
        model: m.model,
        label: shortModel(m),
        vendor,
        bedSize: m.bedSize,
        maxHeight: m.maxHeight,
        nozzles: [m],
      });
    }
  }
  const models = [...byModel.values()];
  for (const p of models) p.nozzles.sort((a, b) => a.nozzleDiameter - b.nozzleDiameter);
  return models;
}

/** The nozzle printers ship with, or the closest there is. */
export function standardNozzle(p: PrinterModel): MachineInfo {
  return p.nozzles.reduce((best, m) => (Math.abs(m.nozzleDiameter - 0.4) < Math.abs(best.nozzleDiameter - 0.4) ? m : best));
}

const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[\s\-_]+/g, "");

/** Every word typed must be in the maker or model name: "bambu a1", "kobra3". */
export function searchPrinters(models: readonly PrinterModel[], query: string): PrinterModel[] {
  const words = query.split(/\s+/).map(plain).filter(Boolean);
  return models.filter((p) => {
    const text = plain(`${p.vendor} ${p.model}`);
    return words.every((w) => text.includes(w));
  });
}
