import { act, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SlicerProvider } from "../slicer/SlicerContext";
import type { PrinterSetup } from "../slicer/types";
import { HubProvider, useHub } from "./HubContext";

const invokeMock = vi.fn();
const errorToast = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: (...args: unknown[]) => invokeMock(...args),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("sonner", () => ({ toast: { error: (m: string) => errorToast(m), success: vi.fn() } }));

const setup = {
  machine: { name: "m", model: "m", bedPolygon: [], bedSize: [250, 250], maxHeight: 250, nozzleDiameter: 0.4, multiMaterial: true, user: false },
  processes: [{ name: "0.20", layerHeight: 0.2, values: {}, user: false }],
  defaultProcess: "0.20",
  filaments: [],
  defaultFilament: "PLA",
  settings: [],
  strengths: [],
} as unknown as PrinterSetup;

let hub: ReturnType<typeof useHub>;
function Probe() {
  const value = useHub();
  useEffect(() => {
    hub = value;
  });
  return null;
}

const detail = (id: number) => ({ detail: { summary: { id, title: `Modelo ${id}` }, files: [] }, recommendations: null });

async function mount(answer: (cmd: string, args: Record<string, unknown>) => unknown) {
  invokeMock.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
    if (cmd === "catalog_token_status") return { configured: false, source: "none" };
    if (cmd === "catalog_library_get") return { version: 1, savedThings: [], collections: [], journal: [], variants: [] };
    return answer(cmd, args) ?? null;
  });
  render(
    <SlicerProvider setup={setup} initialView="home">
      <HubProvider>
        <Probe />
      </HubProvider>
    </SlicerProvider>,
  );
  await waitFor(() => expect(hub.tokenReady).toBe(true));
}

describe("HubContext", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    errorToast.mockReset();
  });

  it("shows the model opened last, even when an older one answers later", async () => {
    let answerFirst: (v: unknown) => void = () => {};
    await mount((cmd, args) => {
      if (cmd !== "catalog_detail") return null;
      return args.thingId === 1 ? new Promise((r) => (answerFirst = r)) : detail(2);
    });
    await act(async () => {
      void hub.openModel(1);
      await hub.openModel(2);
      answerFirst(detail(1));
      await Promise.resolve();
    });
    expect(hub.detail?.detail.summary.id).toBe(2);
    expect(hub.detailLoading).toBe(false);
  });

  it("says when the library could not be saved", async () => {
    await mount((cmd) => {
      if (cmd === "catalog_create_collection") throw { code: "catalogIo", detail: "disk full" };
      return null;
    });
    let ok = true;
    await act(async () => {
      ok = await hub.createCollection("Vasos");
    });
    expect(ok).toBe(false);
    expect(errorToast).toHaveBeenCalledOnce();
  });

  it("keeps to the search on screen when it loads more, and stops after a page that failed", async () => {
    const asked: { term: string; page: number }[] = [];
    let fail = false;
    await mount((cmd, args) => {
      if (cmd !== "catalog_search") return null;
      const { term, page } = args.query as { term: string; page: number };
      asked.push({ term, page });
      if (fail) throw { code: "catalogOffline", detail: "" };
      return { items: [{ id: page, title: term }], total: 99, page, perPage: 20, hasMore: true, fromCache: false };
    });
    await act(() => hub.runSearch(1, undefined, "vaso"));
    act(() => hub.setTerm("gato"));
    await act(() => hub.runSearch(2));
    expect(asked).toEqual([
      { term: "vaso", page: 1 },
      { term: "vaso", page: 2 },
    ]);
    expect(hub.moreFailed).toBe(false);
    fail = true;
    await act(() => hub.runSearch(3));
    expect(hub.moreFailed).toBe(true);
    expect(hub.page?.items).toHaveLength(2);
    fail = false;
    await act(() => hub.runSearch(3));
    expect(hub.moreFailed).toBe(false);
  });
});
