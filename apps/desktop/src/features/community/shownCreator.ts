import { useCallback, useSyncExternalStore } from "react";
import { useSlicer } from "../slicer/SlicerContext";

/** Whose page the Community shows; null is the gallery. */
let open: string | null = null;
const listeners = new Set<() => void>();

export function showCreator(name: string | null) {
  open = name;
  for (const l of listeners) l();
}

export function useCreatorShown(): string | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => open,
    () => null,
  );
}

/** Goes to someone's page from anywhere in the app. */
export function useOpenCreator() {
  const { dispatch } = useSlicer();
  return useCallback(
    (name: string) => {
      showCreator(name);
      dispatch({ type: "setView", view: "community" });
    },
    [dispatch],
  );
}
