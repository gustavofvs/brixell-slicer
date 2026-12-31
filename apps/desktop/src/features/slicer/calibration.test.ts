import type { FilamentInfo } from "./types";
import { describe, expect, it } from "vitest";
import { calibrationItems, DEFAULT_SWEEPS, plateCalibration, sweepValues, calibratedValue, calibrationLevels, calibrationOverrides, levelAt, sweepFor } from "./calibration";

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
    const levels = calibrationLevels("temperature", DEFAULT_SWEEPS.temperature);
    expect(levels[levelAt(levels, 25)]?.value).toBe(220);
  });

  it("gives each flow tile its own flow ratio", () => {
    const tiles = calibrationItems("flow", DEFAULT_SWEEPS.flow);
    expect(tiles).toHaveLength(9);
    expect(tiles[0]?.settings).toMatchObject({ print_flow_ratio: 0.8 });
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

  it("numbers the levels up the front when they fit, and reads the others by height", () => {
    const easy = { start: 0.2, end: 1.6, step: 0.2 };
    const [few] = calibrationItems("retraction", easy);
    expect(few?.labels).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    expect(few?.height).toBe(41);
    expect(few?.calibration?.bands.slice(0, 3)).toEqual([
      { z: 0, retraction: 0.2 },
      { z: 6, retraction: 0.4 },
      { z: 11, retraction: 0.6 },
    ]);
    const [many] = calibrationItems("pressureAdvance", DEFAULT_SWEEPS.pressureAdvance);
    expect(many?.labels).toEqual([]);
    expect(many?.height).toBe(51);
    const levels = calibrationLevels("pressureAdvance", DEFAULT_SWEEPS.pressureAdvance);
    expect(levels[levelAt(levels, 20.4)]?.value).toBe(0.04);
  });

  const filament = (nozzleTemp: number, nozzleRange: [number, number] | null, own: Record<string, number> = {}) =>
    ({ nozzleTemp, nozzleRange, tunables: Object.fromEntries(Object.entries(own).map(([k, value]) => [k, { value, min: value, max: value }])) }) as unknown as FilamentInfo;

  it("chooses the range from the filament, inside what it takes", () => {
    // The Kobra 4's own PLA.
    const pla = filament(220, [190, 230], { nozzle_temperature: 220, pressure_advance: 0.034, filament_retraction_length: 0.6, filament_max_volumetric_speed: 12 });
    expect(sweepFor("temperature", pla)).toEqual({ start: 230, end: 195, step: 5 });
    expect(sweepFor("retraction", pla)).toEqual({ start: 0.15, end: 1.2, step: 0.15 });
    expect(sweepFor("maxSpeed", pla)).toEqual({ start: 9, end: 17, step: 1 });
    // A PETG tower from 230 to 190 °C would not even stick together.
    expect(sweepFor("temperature", filament(250, [230, 250]))).toEqual({ start: 250, end: 230, step: 5 });
    // Few levels are not a comparison.
    expect(sweepValues(sweepFor("temperature", filament(200, [198, 202]))).length).toBeGreaterThan(2);
    for (const kind of ["temperature", "flow", "pressureAdvance", "retraction", "maxSpeed"] as const) {
      for (const f of [pla, undefined, filament(0, null), filament(250, null, { filament_max_volumetric_speed: 0.5, filament_retraction_length: 6, pressure_advance: 0.6 })]) {
        const values = sweepValues(sweepFor(kind, f));
        expect(values.length).toBeGreaterThan(2);
        if (f) expect(values.every((v) => kind === "flow" || v >= 0)).toBe(true);
      }
    }
  });

  it("turns a level into what the profile keeps", () => {
    expect(calibratedValue("temperature", 210, 220)).toBe(210);
    expect(calibratedValue("flow", -3, 0.98)).toBe(0.951);
    expect(calibratedValue("maxSpeed", 15, 12)).toBe(13.5);
    expect(calibratedValue("maxSpeed", 0.5, 0.5)).toBe(0.5);
  });

  it("leaves out project settings that would spoil the test", () => {
    expect(calibrationOverrides({ spiral_mode: true, enable_support: true, layer_height: 0.16 })).toEqual({ layer_height: 0.16, enable_support: false });
  });
});
