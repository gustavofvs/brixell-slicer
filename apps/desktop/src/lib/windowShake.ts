import { inDesktopApp } from "./tauri";

const SHAKE_OFFSETS: readonly [number, number][] = [
  [7, -3],
  [-7, 2],
  [6, -2],
  [-5, 2],
  [3, -1],
  [-2, 1],
  [0, 0],
];

const FRAME_MS = 32;
let shaking = false;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/**
 * Playful Astro Bot–style damped nudge of the native desktop window (Windows/macOS).
 * Skips silently in browsers, reduced-motion mode, maximized/fullscreen windows,
 * or platforms that forbid programmatic window positioning (e.g. Wayland).
 */
export async function shakeAppWindow(): Promise<void> {
  if (!inDesktopApp() || shaking) return;
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    return;
  }

  shaking = true;
  try {
    const [{ getCurrentWindow }, { PhysicalPosition }] = await Promise.all([
      import("@tauri-apps/api/window"),
      import("@tauri-apps/api/dpi"),
    ]);
    const win = getCurrentWindow();
    const [maximized, fullscreen] = await Promise.all([win.isMaximized(), win.isFullscreen()]);
    if (maximized || fullscreen) return;

    const origin = await win.outerPosition();
    try {
      for (const [dx, dy] of SHAKE_OFFSETS) {
        await win.setPosition(new PhysicalPosition(origin.x + dx, origin.y + dy));
        await wait(FRAME_MS);
      }
    } finally {
      await win.setPosition(new PhysicalPosition(origin.x, origin.y)).catch(() => undefined);
    }
  } catch {
    // Platform denied window move or running outside Tauri capability scope.
  } finally {
    shaking = false;
  }
}
