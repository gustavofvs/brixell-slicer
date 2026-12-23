import type { DeviceInfo } from "../cloudApi";

/**
 * When the printer needs new grease, counted from the hours the printer itself reports.
 * Anycubic gives its schedule in months (Z screw: every three), not in hours, so the hours
 * are our own starting point and the user can change them; the three months still count.
 */
export const LUBRICATION_INTERVALS = [100, 200, 300, 500, 1000] as const;
export const DEFAULT_LUBRICATION_INTERVAL = 300;
export const LUBRICATION_MAX_DAYS = 90;
/** "Remind me later" stays quiet for this many printed hours, and for at most this many days. */
export const SNOOZE_HOURS = 20;
export const SNOOZE_DAYS = 7;

const DAY_MS = 86_400_000;

export interface LubricationRecord {
  everyHours: number;
  /** Printed hours on the counter the last time; null while nobody told us about one. */
  doneAtHours: number | null;
  /** When it was done, in epoch ms. */
  doneAt: number | null;
  snoozedAtHours: number | null;
  snoozedAt: number | null;
}

export interface LubricationStatus {
  totalHours: number;
  /** Printed hours since the last lubrication, or since the printer was new. */
  sinceHours: number;
  remainingHours: number;
  everyHours: number;
  doneAt: number | null;
  /** What made it due: the hours, or the calendar. Null while it is not due. */
  due: "hours" | "months" | null;
  /** Due, and not put off by the user. */
  notify: boolean;
}

export const NEW_RECORD: LubricationRecord = {
  everyHours: DEFAULT_LUBRICATION_INTERVAL,
  doneAtHours: null,
  doneAt: null,
  snoozedAtHours: null,
  snoozedAt: null,
};

/** Filament Kobras only: Bambu printers give this notice themselves, and resin printers have other parts. */
export function tracksLubrication(model: string): boolean {
  return /\bkobra\b/i.test(model);
}

const UNIT_HOURS: Record<string, number> = { d: 24, h: 1, m: 1 / 60, s: 1 / 3600 };

/**
 * "42hour15min" → 42.25. The cloud sends the time as text with its units; a text that does not
 * read whole gives null, because a wrong number of hours is worse than none.
 */
export function parsePrintHours(text: string | null): number | null {
  if (!text) return null;
  const clean = text.trim().toLowerCase().replace(/(\d),(?=\d{3}(?!\d))/g, "$1");
  const part = /(\d+(?:\.\d+)?)\s*(days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])[\s,]*/y;
  let hours = 0;
  while (part.lastIndex < clean.length) {
    const found = part.exec(clean);
    const unit = found?.[2]?.[0];
    if (!found || !unit) return null;
    hours += Number(found[1]) * (UNIT_HOURS[unit] ?? 0);
  }
  return clean ? hours : null;
}

export function lubricationStatus(model: string, device: DeviceInfo, record: LubricationRecord, now: number): LubricationStatus | null {
  if (!tracksLubrication(model)) return null;
  const totalHours = parsePrintHours(device.totalPrintTime);
  if (totalHours === null) return null;

  // A counter below the record was reset (new board, printer removed and added again): count from zero.
  const sinceReset = (mark: number) => (totalHours >= mark ? totalHours - mark : totalHours);
  const sinceHours = record.doneAtHours === null ? totalHours : sinceReset(record.doneAtHours);
  const remainingHours = Math.max(0, record.everyHours - sinceHours);

  const oldGrease = record.doneAt !== null && now - record.doneAt >= LUBRICATION_MAX_DAYS * DAY_MS;
  const due = remainingHours === 0 ? "hours" : oldGrease ? "months" : null;
  const snoozed =
    record.snoozedAtHours !== null &&
    record.snoozedAt !== null &&
    sinceReset(record.snoozedAtHours) < SNOOZE_HOURS &&
    now - record.snoozedAt < SNOOZE_DAYS * DAY_MS;

  return {
    totalHours,
    sinceHours,
    remainingHours,
    everyHours: record.everyHours,
    doneAt: record.doneAt,
    due,
    notify: due !== null && !snoozed,
  };
}

export function markLubricated(record: LubricationRecord, totalHours: number, now: number): LubricationRecord {
  return { ...record, doneAtHours: totalHours, doneAt: now, snoozedAtHours: null, snoozedAt: null };
}

export function snoozeLubrication(record: LubricationRecord, totalHours: number, now: number): LubricationRecord {
  return { ...record, snoozedAtHours: totalHours, snoozedAt: now };
}

export function lubricationKey(printerId: number): string {
  return `brixell.printer.lubrication.v1.${printerId}`;
}

const numberOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

export function loadLubrication(printerId: number): LubricationRecord {
  try {
    const raw = JSON.parse(localStorage.getItem(lubricationKey(printerId)) ?? "null") as Partial<LubricationRecord> | null;
    if (!raw || typeof raw !== "object") return NEW_RECORD;
    return {
      everyHours: numberOrNull(raw.everyHours) || DEFAULT_LUBRICATION_INTERVAL,
      doneAtHours: numberOrNull(raw.doneAtHours),
      doneAt: numberOrNull(raw.doneAt),
      snoozedAtHours: numberOrNull(raw.snoozedAtHours),
      snoozedAt: numberOrNull(raw.snoozedAt),
    };
  } catch {
    return NEW_RECORD;
  }
}

export function saveLubrication(printerId: number, record: LubricationRecord): void {
  try {
    localStorage.setItem(lubricationKey(printerId), JSON.stringify(record));
  } catch {
    // Ignore storage quota or blocked storage errors.
  }
}

const GUIDES: [RegExp, string][] = [
  [/kobra\s*4/i, "https://wiki.anycubic.com/en/fdm-3d-printer/kobra-4/maintenance-recommendations"],
  [/kobra\s*x/i, "https://wiki.anycubic.com/pt-br/fdm-3d-printer/anycubic-kobra-x/maintenance-recommendations"],
  [/kobra\s*s1\s*max/i, "https://wiki.anycubic.com/en/fdm-3d-printer/kobra-s1-max-combo/maintenance-recommendations"],
  [/kobra\s*s1/i, "https://wiki.anycubic.com/en/fdm-3d-printer/kobra-s1-combo/maintenance-recommendations"],
  [/kobra\s*3/i, "https://wiki.anycubic.com/en/fdm-3d-printer/kobra-3-combo/maintenance-recommendations"],
  [/kobra\s*2\s*max/i, "https://wiki.anycubic.com/en/fdm-3d-printer/kobra-2-max/kobra-2-max-maintenance-recommendations"],
  [/kobra\s*2\s*plus/i, "https://wiki.anycubic.com/en/fdm-3d-printer/kobra-2-plus/kobra-2-plus-maintenance-recommendations"],
];

/** Anycubic's own page for the model: which rails take grease changes between them. */
export function lubricationGuide(model: string): string {
  return GUIDES.find(([pattern]) => pattern.test(model))?.[1] ?? "https://wiki.anycubic.com";
}

/** Which list of steps fits: X takes oil or grease on the Kobra 4 and X, and never grease on the S1. */
export function lubricationSteps(model: string): "kobra4" | "kobraS1" | "other" {
  if (/kobra\s*(4|x)\b/i.test(model)) return "kobra4";
  return /kobra\s*s1\b/i.test(model) && !/max/i.test(model) ? "kobraS1" : "other";
}
