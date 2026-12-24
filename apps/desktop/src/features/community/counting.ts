import { useEffect, useSyncExternalStore } from "react";
import { asAppError } from "../slicer/api";
import { communityApi } from "./api";

/**
 * Counting what this person uses, for the page of who made it. Nothing leaves
 * the computer before they agree, and taking it back erases what was counted.
 */

const AGREED = "brixell.community.count";
const WAITING = "brixell.community.uses";
/** Offline for longer than this many prints: the oldest are not counted. */
const KEEP = 50;

interface Use {
  setting: string;
  print: string;
  good: boolean;
}

const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked: nothing is counted, which is the safe side.
  }
};

/** null until the person answers. */
export function counting(): boolean | null {
  const v = read(AGREED);
  return v === "on" ? true : v === "off" ? false : null;
}

export function setCounting(on: boolean) {
  write(AGREED, on ? "on" : "off");
  if (!on) write(WAITING, "[]");
  tell();
}

export function useCounting(): boolean | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    counting,
    () => null,
  );
}

function waiting(): Use[] {
  try {
    const list: unknown = JSON.parse(read(WAITING) ?? "[]");
    return Array.isArray(list) ? (list as Use[]).filter((u) => typeof u?.setting === "string" && typeof u.print === "string") : [];
  } catch {
    return [];
  }
}

/** Counts a print, now or when there is a connection and an account. */
export function countPrint(use: Use) {
  if (counting() !== true) return;
  write(WAITING, JSON.stringify([...waiting(), use].slice(-KEEP)));
  tell();
}

/** Errors that pass by themselves; after any other the server would refuse it again. */
const LATER = new Set(["accountNetwork", "accountServer", "accountSignedOut", "accountKeychain"]);
let sending = false;

async function send() {
  if (sending) return;
  sending = true;
  try {
    for (const use of waiting()) {
      if (counting() !== true) return;
      try {
        await communityApi.countPrint(use.setting, use.print, use.good);
      } catch (e) {
        if (LATER.has(asAppError(e).code)) return;
      }
      // Read again: another print may have arrived while this one was on its way.
      write(WAITING, JSON.stringify(waiting().filter((u) => u.print !== use.print)));
    }
  } finally {
    sending = false;
  }
}

const RETRY_MS = 10 * 60_000;

/** Sends what is waiting while signed in. */
export function useSendUses(signedIn: boolean) {
  const count = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => read(WAITING),
    () => null,
  );
  useEffect(() => {
    if (!signedIn || waiting().length === 0) return;
    void send();
    const timer = window.setInterval(() => void send(), RETRY_MS);
    return () => window.clearInterval(timer);
  }, [signedIn, count]);
}

/** A plugin of the community list was installed or removed. Failing to count it is not worth a message. */
export function countPlugin(plugin: string, on: boolean) {
  if (counting() === true) communityApi.usePlugin(plugin, on).catch(() => undefined);
}
