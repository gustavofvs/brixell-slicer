import { t } from "@/i18n";

/** Longer names don't fit on the plate's button. */
export const MAX_PLATE_NAME = 40;

/** What the person typed, ready to keep; "" goes back to the plate's number. */
export function cleanPlateName(typed: string, index: number): string {
  const name = [...typed.replace(/\s+/g, " ").trim()].slice(0, MAX_PLATE_NAME).join("").trim();
  return name === t.plate.name(index + 1) ? "" : name;
}

/** The plate by itself: "Wheels", or "Plate 2" without a name. */
export const plateTitle = (names: string[], index: number): string => names[index] || t.plate.name(index + 1);

/** The plate inside a sentence, where the number goes: “Wheels”, or 2 without a name. */
export const plateRef = (names: string[], index: number): string | number => (names[index] ? `“${names[index]}”` : index + 1);

/** The plate in the name of a file. The number stays, so two plates with one name don't overwrite each other. */
export function plateFilePart(names: string[], index: number): string {
  // What Windows refuses in a file name.
  const safe = (names[index] ?? "").replace(/[<>:"/\\|?*\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim().replace(/\.+$/, "");
  return safe ? `${index + 1}-${safe}` : `placa-${index + 1}`;
}
