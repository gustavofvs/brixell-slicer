import { useSyncExternalStore } from "react";

/** Anything on the page that stands for a plate (its button, its heading in the list) takes parts dropped on it. */
export const DROP_ATTRIBUTE = "data-drop-plate";

let over: number | null = null;
let holding = false;
const listeners = new Set<() => void>();
/** Said by the hand that moves the parts (see viewport/PartDrag). */
export function setDropPlate(plate: number | null) {
  if (plate === over) return;
  over = plate;
  for (const tell of listeners) tell();
}
/** A part is being carried: what floats over the plates gets out of the way. */
export function setHolding(on: boolean) {
  if (on === holding) return;
  holding = on;
  for (const tell of listeners) tell();
}
const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

/** The plate a part would go to if it were let go now; the plate count is a new one, null is none but its own. */
export const useDropPlate = (): number | null => useSyncExternalStore(subscribe, () => over);

export const useHolding = (): boolean => useSyncExternalStore(subscribe, () => holding);
