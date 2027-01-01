import { useSyncExternalStore } from "react";

/** Whether the three sizes of a part change together: one choice for the numbers and for the handles on the plate. */
let keep = true;
const listeners = new Set<() => void>();

export function setKeepRatio(next: boolean) {
  keep = next;
  for (const listener of listeners) listener();
}

export function useKeepRatio(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => keep,
  );
}
