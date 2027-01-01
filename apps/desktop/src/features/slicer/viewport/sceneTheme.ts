import type { ResolvedTheme } from "@/lib/theme";

/** Colors of the 3D scene, read from the same CSS tokens as the rest of the UI. */
export interface SceneTheme {
  accent: string;
  danger: string;
  foreground: string;
  muted: string;
  card: string;
  border: string;
  volume: string;
  hemiSky: string;
  hemiGround: string;
  /** X, Y and Z, the same on the plate, on the handles and beside the numbers. */
  axes: [string, string, string];
  /** What acts on every axis at once. */
  handle: string;
  /** The steel sheet: base gradient, grid lines, printed text, edge and grab tab. */
  /** Shortcut tiles beside the plate: face and rim. */
  tile: string;
  tileRim: string;
  plate: { top: string; bottom: string; minor: string; major: string; text: string; edge: string; tab: string; heater: string; label: string };
}

function cssVar(name: string, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v.startsWith("#") ? v : fallback;
}

/** `theme` is only a cache key: the values come from the CSS of the current theme. */
export function readSceneTheme(theme: ResolvedTheme): SceneTheme {
  const dark = theme === "dark";
  return {
    accent: cssVar("--primary", "#2563eb"),
    danger: cssVar("--destructive", "#ef4444"),
    foreground: cssVar("--foreground", dark ? "#ededef" : "#18181b"),
    muted: cssVar("--muted-foreground", "#a1a1aa"),
    card: cssVar("--card", dark ? "#1a1a1d" : "#ffffff"),
    border: cssVar("--muted", dark ? "#212125" : "#eeeef1"),
    volume: dark ? "#b4b6bd" : "#5c6475",
    axes: [cssVar("--axis-x", "#ff4d5e"), cssVar("--axis-y", "#2ecc71"), cssVar("--axis-z", "#3d8bff")],
    handle: dark ? "#f4f4f6" : "#aab1c2",
    hemiSky: "#ffffff",
    hemiGround: dark ? "#45464c" : "#c9ccd4",
    tile: dark ? "#33343a" : "#ffffff",
    tileRim: dark ? "#8d93a3" : "#9aa0ad",
    // Graphite sheet on a darker heated bed, a grid you can read from across the room.
    plate: dark
      ? {
          top: "#41444e",
          bottom: "#2c2e35",
          minor: "rgba(255,255,255,0.08)",
          major: "rgba(255,255,255,0.24)",
          text: "rgba(255,255,255,0.86)",
          edge: "#686c79",
          tab: "#666a76",
          heater: "#2a2b30",
          label: "#ffffff",
        }
      : {
          top: "#444752",
          bottom: "#2f3139",
          minor: "rgba(255,255,255,0.08)",
          major: "rgba(255,255,255,0.22)",
          text: "rgba(255,255,255,0.86)",
          edge: "#6d717e",
          tab: "#5a5e69",
          heater: "#8c9099",
          label: cssVar("--foreground", "#18181b"),
        },
  };
}
