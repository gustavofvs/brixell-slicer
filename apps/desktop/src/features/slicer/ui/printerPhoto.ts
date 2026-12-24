import kobra4 from "@/assets/printers/kobra-4.webp";
import { t } from "@/i18n";

/**
 * Product photos of the printers, by model (a printer the user saved keeps the model of the one it copies).
 * They are the covers that ship with the printer profiles; see resources/profiles/README.md.
 */
const covers = import.meta.glob<string>("@/assets/printers/models/*.webp", { eager: true, query: "?url", import: "default" });
const PHOTOS = new Map<string, string>([["anycubic-kobra-4", kobra4], ...Object.entries(covers).map(([path, src]) => [path.replace(/^.*\/|\.webp$/g, ""), src] as const)]);
const VENDORS = ["", "anycubic-", "bambu-lab-"];

/** The model as the photo files spell it, without the nozzle or the "Combo" of the box. */
const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/\s+\d+([.,]\d+)?\s*(mm\s*)?nozzle.*$/, "")
    .replace(/\s+combo$/, "")
    .trim()
    .replace(/[^a-z0-9]+/g, "-");

export function printerPhoto(name: string | undefined): { src: string; alt: string } | null {
  if (!name) return null;
  const model = slug(name);
  // The cloud leaves the maker out: "Kobra 4".
  const src = VENDORS.map((v) => PHOTOS.get(v + model)).find(Boolean) ?? (/kobra 4(?! max)/i.test(name) ? kobra4 : undefined);
  return src ? { src, alt: t.common.photoOf(name) } : null;
}
