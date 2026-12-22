import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cloudApi, type CloudJob } from "./cloudApi";
import { runningJob, usePrinterGlance } from "./usePrinterGlance";

vi.mock("@/lib/tauri", async (original) => ({ ...(await original<object>()), inDesktopApp: () => true }));

const status = (signedIn: boolean) => ({ signedIn }) as unknown as Awaited<ReturnType<typeof cloudApi.status>>;

describe("usePrinterGlance", () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.useRealTimers());

  it("does not read anything while disabled", async () => {
    const read = vi.spyOn(cloudApi, "status").mockResolvedValue(status(false));
    renderHook(() => usePrinterGlance(false));
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(read).not.toHaveBeenCalled();
  });

  it("tells a signed-out account from a cloud that did not answer", async () => {
    vi.spyOn(cloudApi, "status").mockResolvedValue(status(false));
    const out = renderHook(() => usePrinterGlance(true));
    await waitFor(() => expect(out.result.current.glance?.signedIn).toBe(false));

    vi.spyOn(cloudApi, "status").mockResolvedValue(status(true));
    vi.spyOn(cloudApi, "printers").mockRejectedValue(new Error("offline"));
    const down = renderHook(() => usePrinterGlance(true));
    await waitFor(() => expect(down.result.current.glance).toMatchObject({ signedIn: true, detail: null }));
    expect(down.result.current.loading).toBe(false);
  });

  it("treats only jobs on the printer as running", () => {
    const job = (state: string) => ({ state }) as unknown as CloudJob;
    expect(runningJob(job("printing"))).not.toBeNull();
    expect(runningJob(job("paused"))).not.toBeNull();
    expect(runningJob(job("finished"))).toBeNull();
    expect(runningJob(null)).toBeNull();
  });
});
