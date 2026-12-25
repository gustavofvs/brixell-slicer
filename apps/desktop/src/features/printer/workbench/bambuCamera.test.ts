import { beforeEach, describe, expect, it, vi } from "vitest";
import { codecOf, parseFrame, watchBambu } from "./bambuCamera";

let send: (raw: ArrayBuffer) => void = () => {};
let close: () => void = () => {};
const stop = vi.fn(async () => {});

vi.mock("../bambuApi", () => ({
  bambuApi: {
    camera: (_id: number, _watch: string, onFrame: (raw: ArrayBuffer) => void) => {
      send = onFrame;
      return new Promise<void>((ok) => (close = ok));
    },
    stopCamera: () => stop(),
  },
}));

function frame(kind: number, at: number, data: number[]): ArrayBuffer {
  const raw = new ArrayBuffer(9 + data.length);
  const view = new DataView(raw);
  view.setUint8(0, kind);
  view.setBigUint64(1, BigInt(at), true);
  new Uint8Array(raw, 9).set(data);
  return raw;
}

describe("bambuCamera", () => {
  beforeEach(() => stop.mockClear());

  it("reads the kind, the time and the data of a frame", () => {
    expect(parseFrame(frame(2, 40_000, [1, 2, 3]))).toEqual({ kind: 2, at: 40_000, data: new Uint8Array([1, 2, 3]) });
    expect(parseFrame(new ArrayBuffer(9))).toBeNull();
  });

  it("names the codec from the settings of the printer", () => {
    expect(codecOf(new Uint8Array([1, 0x64, 0, 0x1f]))).toBe("avc1.64001f");
  });

  it("says when this system cannot decode the video, and stops asking for it", () => {
    const end = vi.fn();
    watchBambu(-1, { live: vi.fn(), end });
    send(frame(1, 0, [1, 0x64, 0, 0x1f]));
    expect(end).toHaveBeenCalledWith({ kind: "noDecoder" });
    expect(stop).toHaveBeenCalledOnce();
  });

  it("ends with the printer's video and only once", async () => {
    const end = vi.fn();
    const view = watchBambu(-1, { live: vi.fn(), end });
    close();
    await vi.waitFor(() => expect(end).toHaveBeenCalledWith({ kind: "ended" }));
    view.stop();
    expect(end).toHaveBeenCalledOnce();
    expect(stop).not.toHaveBeenCalled();
  });
});
