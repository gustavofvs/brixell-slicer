import type { Why } from "@/i18n";
import type { FilamentInfo, PrinterSetup, ProcessInfo, SettingValue } from "../types";
import type { PartFacts } from "./facts";
import { LIMITS } from "./limits";
import type { Answers } from "./recipe";
import { MATERIAL_RULES, PERSONS, RULES, type Case } from "./rules";

/** One setting as it will print. */
export interface Decision {
  id: string;
  /** Tab of the settings screen, or where it comes from. */
  area: string;
  value: SettingValue;
  /** What the profile had, when Brix gave another value. */
  usual?: SettingValue;
  why: Why;
  /** Which filament it is, when several print. */
  filament?: string;
}

/** Temperatures, fan and cooling that change for this print, by filament profile. */
export type Tuning = Record<string, Record<string, number>>;

export interface Draft {
  answers: Answers;
  facts: PartFacts;
  setup: PrinterSetup;
  process: ProcessInfo;
  /** Settled already by the answers, the plate and earlier prints. */
  values: Record<string, SettingValue>;
  /** Settings changed by how earlier prints came out. */
  lessons: ReadonlySet<string>;
  /** The person's own values of what is theirs (`PERSONS`). */
  current: Record<string, SettingValue>;
  filaments: readonly FilamentInfo[];
  /** Spools in use: two may be of the same filament in other colours. */
  spools: number;
}

/** Goes through every setting of the printer: what it will be and why. */
export function decide(draft: Draft): { values: Record<string, SettingValue>; tuning: Tuning; decisions: Decision[] } {
  const { answers, facts, setup, process, lessons, current, filaments, spools } = draft;
  const values = { ...draft.values };
  const own = (id: string) => process.values[id];
  const c: Case = {
    ...answers,
    facts,
    machine: setup.machine,
    h: process.layerHeight,
    nozzle: setup.machine.nozzleDiameter || 0.4,
    own,
    now: (id) => values[id] ?? (PERSONS.has(id) ? current[id] : undefined) ?? own(id),
    learned: (id) => lessons.has(id),
    filaments,
    spools,
  };

  const decisions: Decision[] = [];
  // Two rounds: a rule may look at a setting that comes after its own.
  const verdicts = new Map<string, Why>();
  const given = new Set<string>();
  for (let round = 0; round < 2; round++) {
    for (const { id } of setup.settings) {
      const verdict = RULES[id]?.(c);
      if (!verdict) continue;
      if (verdict.value !== undefined && !PERSONS.has(id)) {
        values[id] = verdict.value;
        verdicts.set(id, verdict.why);
        given.add(id);
        // A value given in the first round is there already in the second: its reason stands.
      } else if (!given.has(id)) verdicts.set(id, verdict.why);
    }
  }
  // Then what cannot go together, until nothing is left to put right.
  const has = new Set(setup.settings.map((x) => x.id));
  const limited = new Set<string>();
  for (let round = 0, moved = true; moved && round < 4; round++) {
    moved = false;
    for (const { id, why, fix } of LIMITS) {
      const value = has.has(id) && !PERSONS.has(id) ? fix(c) : undefined;
      if (value === undefined) continue;
      values[id] = value;
      verdicts.set(id, why);
      limited.add(id);
      moved = true;
    }
  }
  for (const { id, group, kind } of setup.settings) {
    const why = lessons.has(id) && !limited.has(id) ? "learned" : verdicts.get(id);
    // Profiles leave out our own switches: missing means off.
    const value = c.now(id) ?? (kind?.type === "toggle" ? false : undefined);
    if (!why || value === undefined) continue;
    const usual = own(id);
    decisions.push({ id, area: group, value, why, ...(usual !== undefined && usual !== value && !PERSONS.has(id) ? { usual } : {}) });
  }

  const tuning: Tuning = {};
  for (const f of filaments) {
    const changed: Record<string, number> = {};
    const named = filaments.length > 1 ? { filament: f.name } : {};
    for (const [id, room] of Object.entries(f.tunables ?? {})) {
      const rule = MATERIAL_RULES[id];
      if (!rule) continue;
      const verdict = rule(c, room.value, f);
      const value = Math.min(room.max, Math.max(room.min, verdict.value ?? room.value));
      const moved = value !== room.value;
      if (moved) changed[id] = value;
      // Already at the edge of what the filament takes: nothing changed, so there is nothing to explain.
      const why = moved || verdict.value === undefined ? verdict.why : "material";
      decisions.push({ id, area: "material", value, why, ...(moved ? { usual: room.value } : {}), ...named });
    }
    if (Object.keys(changed).length > 0) tuning[f.name] = changed;
  }

  const { machine } = setup;
  const printer: [string, number | undefined][] = [
    ["nozzle_diameter", machine.nozzleDiameter],
    ["printable_height", machine.maxHeight],
    ["max_speed", machine.maxSpeed],
    ["max_acceleration", machine.maxAcceleration],
  ];
  for (const [id, value] of printer) if (value) decisions.push({ id, area: "printer", value, why: "machine" });
  return { values, tuning, decisions };
}
