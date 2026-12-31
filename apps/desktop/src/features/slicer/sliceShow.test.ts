import { afterEach, describe, expect, it, vi } from "vitest";

const sliceProgress = vi.fn(async () => 0.5);
vi.mock("./api", () => ({ api: { sliceProgress } }));
const { Climb, endShow, openShow } = await import("./sliceShow");

/** Seconds until the climb ends, with the slicer done after `after` seconds. */
function run(after: number, real: (t: number) => number) {
  const climb = new Climb();
  const seen: number[] = [];
  let t = 0;
  while (!climb.step(1 / 60, real(t), t >= after) && t < 60) {
    seen.push(climb.at);
    t += 1 / 60;
  }
  return { t, seen };
}

describe("the slicing animation", () => {
  it("shows the whole climb of a slice that is ready at once", () => {
    const { t, seen } = run(0, () => 1);
    expect(t).toBeGreaterThan(0.9);
    expect(t).toBeLessThan(1.4);
    // Every step is small: nothing jumps to the top.
    expect(Math.max(...seen.map((v, i) => v - (seen[i - 1] ?? 0)))).toBeLessThan(0.02);
    expect(seen.at(-1)).toBe(1);
  });

  it("goes with the slicer and is not at the top before it", () => {
    const { seen } = run(8, (t) => t / 8);
    expect(seen[4 * 60]).toBeGreaterThan(0.4);
    expect(seen[4 * 60]).toBeLessThan(0.52);
    expect(seen[Math.floor(7.9 * 60)]).toBeLessThan(0.98);
  });

  it("never goes back or stands at zero when the slicer tells nothing", () => {
    const { seen } = run(5, () => 0);
    expect(seen.every((v, i) => v >= (seen[i - 1] ?? 0))).toBe(true);
    expect(seen[3 * 60]).toBeGreaterThan(0.1);
  });
});

describe("waiting for the animation", () => {
  afterEach(() => vi.useRealTimers());

  it("does not wait when nothing is on screen", async () => {
    await expect(endShow()).resolves.toBeUndefined();
  });

  it("waits for the top, and is let go when the animation leaves", async () => {
    const { state, close } = openShow();
    let over = false;
    const wait = endShow().then(() => (over = true));
    await Promise.resolve();
    expect(state.done).toBe(true);
    expect(over).toBe(false);
    close();
    await wait;
    expect(over).toBe(true);
  });

  it("gives up on an animation that stopped", async () => {
    vi.useFakeTimers();
    const { close } = openShow();
    const wait = endShow();
    await vi.advanceTimersByTimeAsync(3000);
    await expect(wait).resolves.toBeUndefined();
    close();
  });
});
