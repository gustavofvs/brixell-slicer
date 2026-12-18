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
    volume: dark ? "#9aa3b5" : "#5c6475",
    hemiSky: "#ffffff",
    hemiGround: dark ? "#2a2b30" : "#c9ccd4",
  };
}
