import { beforeEach, describe, expect, it } from "vitest";
import {
  afterMove,
  checkPlace,
  corrected,
  forgetPlace,
  keepPlace,
  keptPlace,
  loadHomes,
  reach,
  saveHomes,
  UNKNOWN,
  type HeadPlace,
  type Volume,
} from "./headPosition";

const volume: Volume = [260, 250, 240];
const at = (x: number, y: number, z: number | null = null): HeadPlace => ({ xy: [x, y], z, justHomed: null });

describe("headPosition", () => {
  beforeEach(() => {
    localStorage.clear();
    forgetPlace(1);
  });

  it("knows nothing before going home, whatever moves", () => {
    const moved = afterMove(afterMove(UNKNOWN, "x", "positive", 50, volume), "z", "positive", 10, volume);
    expect(moved).toEqual(UNKNOWN);
    expect(reach(UNKNOWN, "x", "negative", 50, volume)).toBe(50);
  });

  it("follows the orders after going home", () => {
    let p = afterMove(UNKNOWN, "xy", "home", 0, volume);
    expect(p).toEqual({ xy: [0, 0], z: null, justHomed: "xy" });
    p = afterMove(p, "x", "positive", 50, volume);
    p = afterMove(p, "y", "positive", 10, volume);
    p = afterMove(p, "x", "negative", 1, volume);
    p = afterMove(p, "z", "home", 0, volume);
    p = afterMove(p, "z", "positive", 10, volume);
    expect(p).toEqual({ xy: [49, 10], z: 10, justHomed: null });
  });

  it("never asks for a move past the edge", () => {
    expect(reach(at(230, 5), "x", "positive", 50, volume)).toBe(30);
    expect(reach(at(230, 5), "y", "negative", 10, volume)).toBe(5);
    expect(reach(at(260, 5), "x", "positive", 10, volume)).toBe(0);
    expect(reach(at(0, 0, 235), "z", "positive", 50, volume)).toBe(5);
    // Height still unknown: the whole step.
    expect(reach(at(0, 0), "z", "negative", 10, volume)).toBe(10);
  });

  it("says nothing about a printer whose plate it doesn't know", () => {
    expect(afterMove(UNKNOWN, "xy", "home", 0, null)).toEqual(UNKNOWN);
    expect(reach(at(0, 0), "x", "negative", 10, null)).toBe(10);
  });

  it("learns where home is only from a correction made right after homing", () => {
    const homed = afterMove(UNKNOWN, "xy", "home", 0, volume);
    const { place, homes } = corrected(homed, [0, 250], {});
    expect(place.xy).toEqual([0, 250]);
    expect(homes).toEqual({ xy: [0, 250] });
    expect(afterMove(UNKNOWN, "xy", "home", 0, volume, homes).xy).toEqual([0, 250]);

    const moved = afterMove(homed, "x", "positive", 10, volume);
    expect(corrected(moved, [80, 80], homes).homes).toEqual(homes);

    saveHomes(1, homes);
    expect(loadHomes(1)).toEqual(homes);
    localStorage.setItem("brixell.printer.homeSpots.1", '{"xy":["a",2]}');
    expect(loadHomes(1)).toEqual({});
  });

  it("forgets the place once the printer printed or was switched off", () => {
    const idle = { online: true, printing: false, projectId: 9 };
    keepPlace(1, at(5, 5), 9);
    checkPlace(1, idle);
    expect(keptPlace(1)).toEqual(at(5, 5));
    for (const change of [{ online: false }, { printing: true }, { projectId: 10 }]) {
      keepPlace(1, at(5, 5), 9);
      checkPlace(1, { ...idle, ...change });
      expect(keptPlace(1)).toEqual(UNKNOWN);
    }
  });
});
