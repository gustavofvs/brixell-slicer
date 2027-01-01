import { useEffect, useRef, useSyncExternalStore } from "react";
import { api } from "./api";
import { orientAttached, orientMatrix, type Placement } from "./geometry";
import { effectiveValues, type ObjectVolume, type SlicerState, usedSlots } from "./state";
import type { MeshReport, SettingValue, SupportNeed } from "./types";
import { isSolid } from "./volumes";

/**
 * Whether a part would fall without support, answered by the engine with the
 * same rules it slices with. The triangles alone cannot tell: a bridge, a
 * small ledge and a screw hole face down too, and print well with nothing
 * under them.
 */
export interface StandingPart {
  id: number;
  report: MeshReport;
  placement: Placement;
  /** What is attached to it: the solid ones change what holds what. */
  volumes?: ObjectVolume[];
}

/** True or false once the engine answered; undefined leaves it to the triangles. */
export type Falls = (part: StandingPart) => boolean | undefined;

/** Waves of plastic hold well up to here (mm); farther from the part, the edge may curl. */
export const FAR_REACH = 30;

/** Answers kept: plenty for a session, and each is one number. */
const MOST = 400;

/** Null while there is no answer to be had. */
const answers = new Map<string, SupportNeed | null>();
const asked = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
let version = 0;

const solidsOf = (part: StandingPart) => (part.volumes ?? []).filter(isSolid);

/** How the parts print over air: the slope that asks for support, and what they are made of. */
export interface OverAir {
  angle: number;
  materials: string[];
}

const keyOf = (part: StandingPart, { angle, materials }: OverAir) => {
  const p = part.placement;
  const attached = solidsOf(part).flatMap((v) => [v.id, v.kind, ...v.offset, ...v.rotation, ...v.scale]);
  return [part.id, ...p.rotation.map((r) => r.toFixed(1)), p.scale.toFixed(3), ...(p.axes ?? [1, 1, 1]), angle, ...materials, ...attached].join(",");
};

/** Slope from which supports are asked for, as the engine reads it. */
export const supportAngle = (values: Record<string, SettingValue>) => {
  const angle = Number(values.support_threshold_angle ?? 30);
  return Number.isFinite(angle) ? angle : 30;
};

/** The plate as it is now; the engine makes one set of supports for all its materials. */
export function overAir(state: SlicerState, values: Record<string, SettingValue> = effectiveValues(state)): OverAir {
  const names = usedSlots(state.objects).map((slot) => state.slots[slot - 1]?.filament);
  const materials = names.flatMap((name) => state.setup?.filaments.find((f) => f.name === name)?.material ?? []);
  return { angle: supportAngle(values), materials: [...new Set(materials)].sort() };
}

/** The parts as a plan leaves them. */
export const standing = (parts: readonly StandingPart[], places: readonly { id: number; placement: Placement }[]): StandingPart[] => {
  const at = new Map(places.map((p) => [p.id, p.placement]));
  return parts.map(({ id, report, placement, volumes }) => ({ id, report, volumes, placement: at.get(id) ?? placement }));
};

const isNeed = (x: unknown): x is SupportNeed => typeof x === "object" && x !== null && typeof (x as SupportNeed).area === "number";

/** Asks the engine about parts it has not looked at this way up. */
export async function askSupportNeed(parts: readonly StandingPart[], over: OverAir): Promise<void> {
  await Promise.all(
    parts.map((part) => {
      const key = keyOf(part, over);
      if (answers.has(key)) return undefined;
      const running = asked.get(key);
      if (running) return running;
      const ask = (async () => {
        let need: SupportNeed | null = null;
        try {
          const answer: unknown = await api.supportNeed(
            [
              { id: part.id, matrix: orientMatrix(part.report, part.placement).toArray(), negative: false },
              ...solidsOf(part).map((v) => ({ id: v.id, matrix: orientAttached(part.placement, v).toArray(), negative: v.kind === "negative" })),
            ],
            over.angle,
            over.materials,
          );
          if (isNeed(answer)) need = answer;
        } catch {
          // Without an answer the triangles decide, as before.
        }
        if (answers.size >= MOST) answers.clear();
        answers.set(key, need);
        asked.delete(key);
        version += 1;
        listeners.forEach((l) => l());
      })();
      asked.set(key, ask);
      return ask;
    }),
  );
}

/**
 * What the engine said so far. `waiting` is the answer for parts it is still looking at.
 * `badly` leaves out what would only come out rough: nobody who chose no supports wants to hear of it.
 */
export function knownFalls(over: OverAir, waiting?: boolean, badly = false): Falls {
  return (part) => {
    const need = answers.get(keyOf(part, over));
    if (need === undefined) return waiting;
    return need === null ? undefined : badly ? need.serious > 0 : need.area > 0;
  };
}

/** What the engine will do on automatic: all the parts together, or undefined until it looked at each one. */
export function plateNeed(parts: readonly StandingPart[], over: OverAir): SupportNeed | null | undefined {
  const all = { area: 0, places: 0, floating: 0, serious: 0 };
  for (const part of parts) {
    const need = answers.get(keyOf(part, over));
    if (!need) return need;
    all.area += need.area;
    all.places += need.places;
    all.floating += need.floating;
    all.serious += need.serious;
  }
  return all;
}

/** Keeps the answers for these parts up to date while they turn and change size. */
export function useSupportNeed(parts: readonly StandingPart[], over: OverAir, on: boolean): number {
  const latest = useRef(over);
  const print = [over.angle, ...over.materials].join();
  useEffect(() => {
    latest.current = over;
  });
  useEffect(() => {
    if (!on || parts.length === 0) return;
    // A part being turned by hand settles first.
    const timer = window.setTimeout(() => void askSupportNeed(parts, latest.current), 300);
    return () => window.clearTimeout(timer);
  }, [parts, print, on]);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => version,
  );
}
