import { describe, expect, it } from "vitest";
import { asAppError, decodeMesh, decodeToolpaths } from "./api";

describe("binary decoding", () => {
  it("decodes a mesh buffer", () => {
    const buf = new ArrayBuffer(8 + 3 * 12 + 12);
    const v = new DataView(buf);
    v.setUint32(0, 3, true);
    v.setUint32(4, 1, true);
    [0, 0, 0, 10, 0, 0, 0, 10, 0].forEach((f, i) => v.setFloat32(8 + i * 4, f, true));
    [0, 1, 2].forEach((n, i) => v.setUint32(8 + 36 + i * 4, n, true));
    const mesh = decodeMesh(buf);
    expect(Array.from(mesh.positions)).toEqual([0, 0, 0, 10, 0, 0, 0, 10, 0]);
    expect(Array.from(mesh.indices)).toEqual([0, 1, 2]);
  });

  it("rejects a truncated mesh", () => {
    const buf = new ArrayBuffer(8);
    new DataView(buf).setUint32(0, 5, true);
    expect(() => decodeMesh(buf)).toThrow();
  });

  it("decodes padded tool path layers", () => {
    // Two layers with one segment each: 4 + (12 + 16 + 2 + pad 2 + line 4 + seconds 4 + colors 12) * 2 bytes.
    const buf = new ArrayBuffer(4 + 52 * 2);
    const v = new DataView(buf);
    v.setUint32(0, 2, true);
    let at = 4;
    for (const z of [0.2, 0.4]) {
      v.setFloat32(at, z, true);
      v.setUint32(at + 4, 1, true);
      v.setFloat32(at + 8, z * 10, true);
      [1, 2, 3, 4].forEach((f, i) => v.setFloat32(at + 12 + i * 4, f, true));
      v.setUint8(at + 28, 5);
      v.setUint8(at + 29, 1);
      v.setUint32(at + 32, z > 0.3 ? 99 : 12, true);
      v.setFloat32(at + 36, 0.5, true);
      [1200, 420, 200, 10000, 2100, 1250].forEach((q, i) => v.setUint16(at + 40 + i * 2, q, true));
      at += 52;
    }
    const layers = decodeToolpaths(buf);
    expect(layers).toHaveLength(2);
    expect(layers[1]!.z).toBeCloseTo(0.4);
    expect(layers[1]!.travelSeconds).toBeCloseTo(4);
    expect(Array.from(layers[0]!.segments)).toEqual([1, 2, 3, 4]);
    expect(layers[0]!.features[0]).toBe(5);
    expect(layers[0]!.tools[0]).toBe(1);
    expect(layers[1]!.lines[0]).toBe(99);
    expect(layers[1]!.seconds[0]).toBeCloseTo(0.5);
    expect(layers[1]!.speeds[0]).toBeCloseTo(120);
    expect(layers[1]!.widths[0]).toBeCloseTo(0.42);
    expect(layers[1]!.heights[0]).toBeCloseTo(0.2);
    expect(layers[1]!.fans[0]).toBeCloseTo(100);
    expect(layers[1]!.temps[0]).toBeCloseTo(210);
    expect(layers[1]!.flows[0]).toBeCloseTo(12.5);
  });

  it("normalizes errors", () => {
    expect(asAppError({ code: "outsideBed", detail: "cubo" })).toEqual({
      code: "outsideBed",
      detail: "cubo",
    });
    expect(asAppError("boom").code).toBe("unknown");
  });
});
