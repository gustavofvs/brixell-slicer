import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hubApi } from "./api";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

describe("hubApi.thumbnailUrl", () => {
  let blobSeq = 0;

  beforeEach(() => {
    invokeMock.mockReset();
    blobSeq = 0;
    vi.stubGlobal(
      "URL",
      Object.assign(URL, {
        createObjectURL: vi.fn(() => `blob:thumb-${++blobSeq}`),
        revokeObjectURL: vi.fn(),
      }),
    );
  });

  afterEach(() => {
    hubApi.releaseThumbnails();
    vi.unstubAllGlobals();
  });

  it("loads all 12 thumbnails even after synchronous abort and remount", async () => {
    invokeMock.mockImplementation(async (_cmd: string, args: { thingId: number }) => {
      await new Promise((r) => setTimeout(r, 8));
      return new Uint8Array([args.thingId, 1, 2, 3]).buffer;
    });

    const firstWave = Array.from({ length: 12 }, (_, i) => {
      const controller = new AbortController();
      const promise = hubApi.thumbnailUrl(i + 1, `https://img.example/${i + 1}.jpg`, controller.signal);
      return { controller, promise };
    });

    // Simulate virtualizer remount: abort all first-wave subscribers synchronously, then re-subscribe immediately.
    for (const item of firstWave) item.controller.abort();

    const secondWave = Array.from({ length: 12 }, (_, i) => {
      const controller = new AbortController();
      return hubApi.thumbnailUrl(i + 1, `https://img.example/${i + 1}.jpg`, controller.signal);
    });

    const firstResults = await Promise.all(firstWave.map((w) => w.promise));
    const secondResults = await Promise.all(secondWave);

    expect(firstResults.every((r) => r === null)).toBe(true);
    expect(secondResults).toHaveLength(12);
    expect(secondResults.every((r) => typeof r === "string" && r.startsWith("blob:thumb-"))).toBe(true);
  });

  it("returns null for empty buffers without poisoning the cache", async () => {
    invokeMock.mockResolvedValueOnce(new ArrayBuffer(0));
    const first = await hubApi.thumbnailUrl(50, "https://img.example/empty.jpg");
    expect(first).toBeNull();

    invokeMock.mockResolvedValueOnce(new Uint8Array([9, 8, 7]).buffer);
    const second = await hubApi.thumbnailUrl(50, "https://img.example/empty.jpg");
    expect(second).toBe("blob:thumb-1");
  });

  it("retries once on a transient error", async () => {
    invokeMock
      .mockRejectedValueOnce(new Error("transient network error"))
      .mockResolvedValueOnce(new Uint8Array([4, 5, 6]).buffer);

    const url = await hubApi.thumbnailUrl(77, "https://img.example/retry.jpg");
    expect(url).toBe("blob:thumb-1");
    expect(invokeMock).toHaveBeenCalledTimes(2);
  });
});
