import { describe, expect, it } from "vitest";
import { asAppError, decodeMesh, decodePiece, decodeToolpaths } from "./api";
import { moveEnd } from "./viewport/beads";

describe("binary decoding", () => {
  it("decodes a mesh buffer", () => {
    const buf = new ArrayBuffer(8 + 3 * 16 + 12);
    const v = new DataView(buf);
    v.setUint32(0, 3, true);
    v.setUint32(4, 1, true);
    [0, 0, 0, 10, 0, 0, 0, 10, 0].forEach((f, i) => v.setFloat32(8 + i * 4, f, true));
    [0, 1, 2].forEach((n, i) => v.setUint32(8 + 36 + i * 4, n, true));
    [0, 0, 127, 0].forEach((n, i) => v.setInt8(8 + 36 + 12 + 8 + i, n));
    const mesh = decodeMesh(buf);
    expect(Array.from(mesh.normals!.subarray(8))).toEqual([0, 0, 127, 0]);
    expect(Array.from(mesh.positions)).toEqual([0, 0, 0, 10, 0, 0, 0, 10, 0]);
    expect(Array.from(mesh.indices)).toEqual([0, 1, 2]);
  });

  it("decodes each part of a made piece", () => {
    const mesh = (x: number) => {
      const buf = new ArrayBuffer(8 + 3 * 16 + 12);
      const v = new DataView(buf);
      v.setUint32(0, 3, true);
      v.setUint32(4, 1, true);
      v.setFloat32(8, x, true);
      return new Uint8Array(buf);
    };
    const parts = [1, 2].map(mesh);
    const head = new TextEncoder().encode(
      JSON.stringify({ parts: parts.map((p, i) => ({ letters: i === 1, ring: i, foot: false, bytes: p.length, poses: [] })), size: [7, 2, 3], thin: false, missing: [] }),
    );
    const length = Math.ceil(head.length / 4) * 4;
    const out = new Uint8Array(4 + length + parts[0]!.length * 2).fill(32);
    new DataView(out.buffer).setUint32(0, length, true);
    out.set(head, 4);
    parts.forEach((p, i) => out.set(p, 4 + length + i * p.length));
    const piece = decodePiece(out.buffer);
    expect(piece.size).toEqual([7, 2, 3]);
    expect(piece.parts.map((p) => [p.letters, p.mesh.positions[0]])).toEqual([
      [false, 1],
      [true, 2],
    ]);
  });

  it("rejects a truncated mesh", () => {
    const buf = new ArrayBuffer(8);
    new DataView(buf).setUint32(0, 5, true);
    expect(() => decodeMesh(buf)).toThrow();
  });

  it("reads tool paths as views over the buffer", () => {
    // Two layers, one move each: 32 of header, 12 per layer, 33 per move.
    const buf = new ArrayBuffer(32 + 2 * 12 + 2 * 33);
    const v = new DataView(buf);
    [2, 2].forEach((n, i) => v.setUint32(i * 4, n, true));
    [10, 20, 0, 0.5, 0.5, 0.1].forEach((f, i) => v.setFloat32(8 + i * 4, f, true));
    [0.2, 0.4].forEach((z, l) => {
      v.setFloat32(32 + l * 12, z, true);
      v.setUint32(36 + l * 12, l + 1, true);
      v.setFloat32(40 + l * 12, l + 3, true);
    });
    const u16 = (at: number, values: number[]) => values.forEach((n, i) => v.setUint16(at + i * 2, n, true));
    u16(56, [0, 0, 2, 4, 1, 420, 200, 5, 2, 4, 6, 8, 3, 450, 200, 5 + 256]);
    [12, 99].forEach((n, i) => v.setUint32(88 + i * 4, n, true));
    [0.5, 0.25].forEach((f, i) => v.setFloat32(96 + i * 4, f, true));
    u16(104, [1200, 300, 10000, 0, 2100, 2200, 1250, 900]);
    [5, 6].forEach((n, i) => v.setUint8(120 + i, n));

    const paths = decodeToolpaths(buf);
    expect(paths.total).toBe(2);
    const [first, second] = paths.layers;
    expect(second!.z).toBeCloseTo(0.4);
    expect(second!.start).toBe(1);
    expect(second!.travelSeconds).toBe(4);
    expect(first!.features).toEqual(new Uint8Array([5]));
    expect(second!.lines[0]).toBe(99);
    expect(second!.seconds[0]).toBe(0.25);
    expect([second!.speeds[0], second!.fans[0], second!.temps[0], second!.flows[0]]).toEqual([300, 0, 2200, 900]);
    expect(Array.from(second!.beads)).toEqual([2, 4, 6, 8, 3, 450, 200, 261]);
    expect(moveEnd(paths, 1)).toEqual([13, 24]);
  });

  it("rejects truncated tool paths", () => {
    const buf = new ArrayBuffer(32);
    new DataView(buf).setUint32(0, 5, true);
    expect(() => decodeToolpaths(buf)).toThrow();
  });

  it("normalizes errors", () => {
    expect(asAppError({ code: "outsideBed", detail: "cubo" })).toEqual({
      code: "outsideBed",
      detail: "cubo",
    });
    expect(asAppError("boom").code).toBe("unknown");
  });
});
