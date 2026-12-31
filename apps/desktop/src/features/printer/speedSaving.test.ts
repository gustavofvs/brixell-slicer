import { beforeEach, describe, expect, it } from "vitest";
import { minutesChange, resetSpeedTracking, trackSpeed } from "./speedSaving";

const kobra = { printerId: 42, projectId: 9, state: "printing" as const, remainingMinutes: 100, speedMode: 2 };
const bambu = { ...kobra, printerId: -1 };

/** Readings every 5 s: the speed changes at the start and the printer takes 20 s to work the time out again. */
function change(from: number, to: number, before: number, after: number, start = 0, over: object = {}) {
  trackSpeed({ ...kobra, speedMode: from, remainingMinutes: before, ...over }, start);
  for (let s = 5; s <= 130; s += 5) {
    const left = s < 25 ? before : after;
    trackSpeed({ ...kobra, speedMode: to, remainingMinutes: Math.round(left - s / 60), ...over }, start + s * 1000);
  }
}

beforeEach(() => {
  localStorage.clear();
  resetSpeedTracking();
});

describe("speedSaving", () => {
  it("works out the known speeds of a Bambu Lab from the time still left", () => {
    expect(minutesChange(bambu, 3)).toBe(-19);
    expect(minutesChange(bambu, 4)).toBe(-40);
    expect(minutesChange(bambu, 1)).toBe(100);
    expect(minutesChange(bambu, 2)).toBe(0);
    // Already fast: going back to normal costs time.
    expect(minutesChange({ ...bambu, speedMode: 3 }, 2)).toBe(24);
  });

  it("says nothing about a Kobra until it has shown the difference", () => {
    expect(minutesChange(kobra, 3)).toBeNull();
  });

  it("learns from the time the printer works out again after a change", () => {
    change(2, 3, 100, 80);
    expect(minutesChange(kobra, 3)).toBe(-20);
    expect(minutesChange({ ...kobra, speedMode: 3, remainingMinutes: 40 }, 2)).toBe(10);
    expect(minutesChange(kobra, 1)).toBeNull();
    change(2, 1, 100, 125, 1_000_000);
    expect(minutesChange({ ...kobra, speedMode: 1, remainingMinutes: 50 }, 3)).toBe(-18);
  });

  it("learns nothing when the time does not move, the print is about to end or stops", () => {
    change(2, 3, 100, 100);
    change(2, 3, 20, 16, 1_000_000);
    trackSpeed(kobra, 2_000_000);
    trackSpeed({ ...kobra, speedMode: 3 }, 2_005_000);
    trackSpeed({ ...kobra, speedMode: 3, state: "paused" as never }, 2_010_000);
    trackSpeed({ ...kobra, speedMode: 3, remainingMinutes: 70 }, 2_130_000);
    expect(minutesChange(kobra, 3)).toBeNull();
  });

  it("has nothing to say without a time left or a speed", () => {
    expect(minutesChange({ ...bambu, remainingMinutes: null }, 3)).toBeNull();
    expect(minutesChange({ ...bambu, speedMode: null }, 3)).toBeNull();
  });
});
