import { afterEach, describe, expect, it, vi } from "vitest";
import { pluginHost } from "../plugins/runtime/host";
import { adviceValues } from "./advice";
import type { SlicerState } from "./state";

const state = { process: "p", overrides: { enable_support: true }, setup: null } as unknown as SlicerState;
const plugin = (modes: string[]) => ({ plugins: [{ official: true, enabled: true, modes, manifest: { id: "supportless" } }] }) as unknown as ReturnType<typeof pluginHost.snapshot>;

describe("adviceValues", () => {
  afterEach(() => void vi.restoreAllMocks());

  it("knows that printing without supports is on, though it only acts when slicing", () => {
    const seen = vi.spyOn(pluginHost, "snapshot");
    seen.mockReturnValue(plugin([]));
    expect(adviceValues(state)).toEqual({ enable_support: true });
    seen.mockReturnValue(plugin(["supportless"]));
    expect(adviceValues(state)).toEqual({ enable_support: false, brixell_supportless: true });
  });
});
