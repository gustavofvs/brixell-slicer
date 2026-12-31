import { api } from "./api";

/**
 * The slicing animation and the slicer keep each other company: the picture
 * climbs with the real progress, and the result waits until it reaches the
 * top, so a quick slice never cuts it in the middle.
 */

/** Seconds the picture takes to climb a whole part, at its fastest. */
export const FASTEST = 1;
/** How long the finished part stays on screen, in seconds. */
const REST = 0.12;
/** The result never waits longer than this, whatever happens to the picture. */
const PATIENCE_MS = 2600;
const ASK_EVERY_MS = 90;
/** Before the slicer has told anything, the picture climbs slowly by itself (seconds, and how far). */
const ALONE = { tau: 6, most: 0.6 };

/** The climb of one slice. Times in seconds. */
export class Climb {
  /** Height already printed, from 0 to 1. */
  at = 0;
  /** How fast it climbs now, as a part of `FASTEST`. */
  pace = 0;
  private time = 0;
  private rested = 0;

  /** Moves on by `dt`; true once the top was reached and seen. `real` is what the slicer told, from 0 to 1. */
  step(dt: number, real: number, done: boolean): boolean {
    this.time += dt;
    if (this.at >= 1) {
      this.pace = 0;
      this.rested += dt;
      return this.rested >= REST;
    }
    const alone = ALONE.most * (1 - Math.exp(-this.time / ALONE.tau));
    const goal = done ? 1.2 : Math.min(0.97, real > 0 ? real : alone);
    const step = Math.min(dt / FASTEST, Math.max(0, goal - this.at) * Math.min(1, dt * 7));
    this.pace = dt > 0 ? (step / dt) * FASTEST : 0;
    this.at = Math.min(1, this.at + step);
    return false;
  }
}

interface Show {
  /** What the slicer told last, from 0 to 1. */
  real: number;
  done: boolean;
  end: () => void;
}

let show: Show | null = null;

/** The animation is on screen: follows the slicer until the returned function is called. */
export function openShow(): { state: Show; close: () => void } {
  const state: Show = { real: 0, done: false, end: () => {} };
  show = state;
  let asking = false;
  const timer = window.setInterval(() => {
    if (asking || state.done) return;
    asking = true;
    api
      .sliceProgress()
      .then((p) => {
        state.real = Math.max(state.real, p);
      })
      .catch(() => {})
      .finally(() => {
        asking = false;
      });
  }, ASK_EVERY_MS);
  return {
    state,
    close: () => {
      window.clearInterval(timer);
      if (show === state) show = null;
      state.end();
    },
  };
}

/** The slice is ready: resolves when the animation reached the top, at once when there is none to see. */
export function endShow(): Promise<void> {
  const now = show;
  if (!now || document.hidden) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = window.setTimeout(resolve, PATIENCE_MS);
    now.end = () => {
      window.clearTimeout(timer);
      resolve();
    };
    now.done = true;
  });
}
