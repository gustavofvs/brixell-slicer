import { describe, expect, it } from "vitest";
import { calibrationItems, DEFAULT_SWEEPS, plateCalibration, sweepValues, valueAt } from "./calibration";

describe("calibration", () => {
  it("sweeps either way and stops at the end", () => {
    expect(sweepValues({ start: 230, end: 210, step: 5 })).toEqual([230, 225, 220, 215, 210]);
    expect(sweepValues({ start: 0, end: 0.01, step: 0.002 })).toEqual([0, 0.002, 0.004, 0.006, 0.008, 0.01]);
  });

  it("builds a temperature tower with one block per temperature", () => {
    const [tower] = calibrationItems("temperature", DEFAULT_SWEEPS.temperature);
    expect(tower?.labels).toEqual(["230", "225", "220", "215", "210", "205", "200", "195", "190"]);
    expect(tower?.height).toBe(90);
    expect(tower?.calibration?.bands[1]).toEqual({ z: 10, temperature: 225 });
    expect(valueAt("temperature", DEFAULT_SWEEPS.temperature, 25)).toBe(220);
  });

  it("gives each flow tile its own flow ratio", () => {
    const tiles = calibrationItems("flow", DEFAULT_SWEEPS.flow);
    expect(tiles).toHaveLength(9);
    expect(tiles[0]?.settings).toEqual({ print_flow_ratio: 0.8 });
    expect(tiles[8]?.name).toBe("Fluxo +20%");
  });

  it("raises the flow limit for the speed tower and joins bands per plate", () => {
    const [tower] = calibrationItems("maxSpeed", DEFAULT_SWEEPS.maxSpeed);
    expect(tower?.ranges?.[0]?.settings).toEqual({ outer_wall_speed: 61 });
    // The line the speeds are worked out for goes with the tower, whatever the profile prints.
    expect(tower?.settings).toMatchObject({ outer_wall_line_width: 0.45 });
    expect(tower?.layerHeights).toEqual([[0, 0.2], [31, 0.2]]);
    expect(plateCalibration([{}, { calibration: tower?.calibration }])?.maxVolumetricSpeed).toBe(21);
    expect(plateCalibration([{}])).toBeUndefined();
  });

  it("isn't slowed down to cool where that would hide the test", () => {
    const time = (kind: "pressureAdvance" | "maxSpeed" | "temperature") => plateCalibration(calibrationItems(kind, DEFAULT_SWEEPS[kind]))?.layerTime;
    expect([time("pressureAdvance"), time("maxSpeed"), time("temperature")]).toEqual([1, 0, undefined]);
  });
});
