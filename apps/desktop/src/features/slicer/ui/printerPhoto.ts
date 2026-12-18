import kobra4 from "@/assets/printers/kobra-4.webp";

/**
 * Product photos of known printers, picked by the printer model (a printer the user saved keeps the model of the one it copies).
 * The Kobra 4 photo is the cover image that ships with the printer profiles in
 * Anycubic Slicer Next 2.0.0.7 (profiles/Anycubic, AGPL-3.0 package); see resources/profiles/README.md.
 */
const PHOTOS: { match: RegExp; src: string; alt: string }[] = [{ match: /kobra 4/i, src: kobra4, alt: "Foto da Anycubic Kobra 4" }];

export function printerPhoto(name: string | undefined): { src: string; alt: string } | null {
  if (!name) return null;
  const hit = PHOTOS.find((p) => p.match.test(name));
  return hit ? { src: hit.src, alt: hit.alt } : null;
}
