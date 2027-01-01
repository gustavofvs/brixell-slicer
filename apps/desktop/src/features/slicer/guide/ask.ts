import { useSyncExternalStore } from "react";
import { helps } from "@/lib/helpPrefs";

/** Brix's questions, while they are on screen. */
export interface GuideRequest {
  /** Another request starts from the first question again. */
  n: number;
  /** Asked for by the person, who then expects the keyboard to be there. */
  byPerson: boolean;
  /** Nothing is asked: the part is enough to choose from. */
  alone?: boolean;
}

let count = 0;
let request: GuideRequest | null = null;
const listeners = new Set<() => void>();

function set(next: GuideRequest | null) {
  if (next === request) return;
  request = next;
  for (const listener of listeners) listener();
}

/** New parts from a file are on the plate: Brix asks what they are for, unless told not to. */
export function askAboutNewParts() {
  if (helps("ask")) set({ n: ++count, byPerson: false });
}

/** The person asked Brix to choose. */
export function openGuide() {
  set({ n: ++count, byPerson: true });
}

/** The person already said all they want to say: Brix chooses from the part alone. */
export function letBrixChoose() {
  set({ n: ++count, byPerson: true, alone: true });
}

export function closeGuide() {
  set(null);
}

export function useGuideRequest(): GuideRequest | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => request,
    () => null,
  );
}

const KEY = "brixell.guide.answers";

/** The answers given last time, offered again with one click. */
export function lastAnswers<T>(valid: (value: unknown) => T | null): T | null {
  try {
    return valid(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return null;
  }
}

export function rememberAnswers(answers: unknown) {
  try {
    localStorage.setItem(KEY, JSON.stringify(answers));
  } catch {
    // Storage blocked: asked again from the start next time.
  }
}
