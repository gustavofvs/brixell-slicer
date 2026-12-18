import { useEffect, useState } from "react";
import { getAppInfo, inDesktopApp, type AppInfo } from "../../lib/tauri";

export type AppInfoState =
  | { status: "loading" }
  | { status: "ready"; info: AppInfo }
  | { status: "unavailable" }
  | { status: "error" };

export function useAppInfo(): AppInfoState {
  const [state, setState] = useState<AppInfoState>(() =>
    inDesktopApp() ? { status: "loading" } : { status: "unavailable" },
  );

  useEffect(() => {
    if (!inDesktopApp()) return;
    let cancelled = false;
    getAppInfo()
      .then((info) => !cancelled && setState({ status: "ready", info }))
      .catch(() => !cancelled && setState({ status: "error" }));
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
