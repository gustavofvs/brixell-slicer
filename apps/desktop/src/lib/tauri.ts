import { invoke, isTauri } from "@tauri-apps/api/core";

/** Facts about the running build, returned by the `get_app_info` Rust command. */
export interface AppInfo {
  name: string;
  version: string;
  os: string;
  arch: string;
}

/** True inside the desktop app, false in a plain browser (e.g. `pnpm dev` or tests). */
export function inDesktopApp(): boolean {
  return isTauri();
}

export function getAppInfo(): Promise<AppInfo> {
  return invoke<AppInfo>("get_app_info");
}
