import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { useCallback, useEffect, useRef, useState } from "react";
import { inDesktopApp } from "../../lib/tauri";
import { type UpdateFailure, updateFailure } from "./updateError";

export type UpdaterState =
  | { status: "unsupported" }
  | { status: "idle" }
  | { status: "checking" }
  | { status: "upToDate" }
  | { status: "available"; version: string }
  | { status: "downloading"; percent: number | null }
  | { status: "ready" }
  | { status: "error"; reason: UpdateFailure };

interface Options {
  /** Check once on mount. Off in dev builds, where there is no signed release to compare. */
  checkOnMount?: boolean;
}

async function findUpdate(): Promise<{ found: Update | null; next: UpdaterState }> {
  try {
    const found = await check();
    return {
      found,
      next: found ? { status: "available", version: found.version } : { status: "upToDate" },
    };
  } catch (err) {
    console.error("update check failed", err);
    return { found: null, next: { status: "error", reason: updateFailure(err) } };
  }
}

export function useUpdater({ checkOnMount = import.meta.env.PROD }: Options = {}) {
  const [state, setState] = useState<UpdaterState>(() => {
    if (!inDesktopApp()) return { status: "unsupported" };
    return checkOnMount ? { status: "checking" } : { status: "idle" };
  });
  const update = useRef<Update | null>(null);

  // State changes happen only inside promise callbacks, so an effect can call it safely.
  const runCheck = useCallback(
    () =>
      findUpdate().then(({ found, next }) => {
        update.current = found;
        setState(next);
      }),
    [],
  );

  const checkNow = useCallback(async () => {
    if (!inDesktopApp()) return;
    setState({ status: "checking" });
    await runCheck();
  }, [runCheck]);

  const install = useCallback(async () => {
    const pending = update.current;
    if (!pending) return;
    let total = 0;
    let received = 0;
    setState({ status: "downloading", percent: null });
    try {
      await pending.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? 0;
        } else if (event.event === "Progress") {
          received += event.data.chunkLength;
          const percent = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : null;
          setState({ status: "downloading", percent });
        }
      });
      setState({ status: "ready" });
    } catch (err) {
      console.error("update install failed", err);
      setState({ status: "error", reason: updateFailure(err) });
    }
  }, []);

  const restart = useCallback(() => relaunch(), []);

  useEffect(() => {
    if (checkOnMount && inDesktopApp()) void runCheck();
  }, [checkOnMount, runCheck]);

  return { state, checkNow, install, restart };
}
