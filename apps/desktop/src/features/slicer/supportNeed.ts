import { useEffect, useSyncExternalStore } from "react";
import { api } from "./api";
import { orientMatrix, type Placement } from "./geometry";
import type { MeshReport, SettingValue } from "./types";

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
}

/** True or false once the engine answered; undefined leaves it to the triangles. */
export type Falls = (part: StandingPart) => boolean | undefined;

/** Waves of plastic hold well up to here (mm); farther from the part, the edge may curl. */
export const FAR_REACH = 30;

/** Answers kept: plenty for a session, and each is one number. */
const MOST = 400;

/** mm² that would fall; null while there is no answer to be had. */
const answers = new Map<string, number | null>();
const asked = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
let version = 0;

const keyOf = ({ id, placement: p }: StandingPart, angle: number) =>
  [id, ...p.rotation.map((r) => r.toFixed(1)), p.scale.toFixed(3), ...(p.axes ?? [1, 1, 1]), angle].join(",");

/** Slope from which supports are asked for, as the engine reads it. */
export const supportAngle = (values: Record<string, SettingValue>) => {
  const angle = Number(values.support_threshold_angle ?? 30);
  return Number.isFinite(angle) ? angle : 30;
};

/** The parts as a plan leaves them. */
export const standing = (parts: readonly StandingPart[], places: readonly { id: number; placement: Placement }[]): StandingPart[] => {
  const at = new Map(places.map((p) => [p.id, p.placement]));
  return parts.map(({ id, report, placement }) => ({ id, report, placement: at.get(id) ?? placement }));
};

/** Asks the engine about parts it has not looked at this way up. */
export async function askSupportNeed(parts: readonly StandingPart[], angle: number): Promise<void> {
  await Promise.all(
    parts.map((part) => {
      const key = keyOf(part, angle);
      if (answers.has(key)) return undefined;
      const running = asked.get(key);
      if (running) return running;
      const ask = (async () => {
        let need: number | null = null;
        try {
          const answer: unknown = await api.supportNeed(part.id, orientMatrix(part.report, part.placement).toArray(), angle);
          if (typeof answer === "number") need = answer;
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

/** What the engine said so far. `waiting` is the answer for parts it is still looking at. */
export function knownFalls(angle: number, waiting?: boolean): Falls {
  return (part) => {
    const need = answers.get(keyOf(part, angle));
    if (need === undefined) return waiting;
    return need === null ? undefined : need > 0;
  };
}

/** Keeps the answers for these parts up to date while they turn and change size. */
export function useSupportNeed(parts: readonly StandingPart[], angle: number, on: boolean): number {
  useEffect(() => {
    if (!on || parts.length === 0) return;
    // A part being turned by hand settles first.
    const timer = window.setTimeout(() => void askSupportNeed(parts, angle), 300);
    return () => window.clearTimeout(timer);
  }, [parts, angle, on]);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => version,
  );
}
