import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { HubProvider } from "../../hub/HubContext";
import { resetHomeTrendingCache } from "../../hub/ui/HomeCatalogStrip";
import { cloudApi } from "../../printer/cloudApi";
import { SlicerProvider, useSlicer } from "../SlicerContext";
import type { PrinterSetup } from "../types";
import { HomeScreen } from "./HomeScreen";
import { ShellContext } from "./ShellContext";

const invokeMock = vi.fn();
let isDesktop = true;

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => isDesktop,
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

const setup: PrinterSetup = {
  machine: {
    name: "Anycubic Kobra 4 0.4 nozzle",
    model: "Kobra 4",
    bedPolygon: [
      [0, 0],
      [250, 0],
      [250, 250],
      [0, 250],
    ],
    bedSize: [250, 250],
    maxHeight: 250,
    nozzleDiameter: 0.4,
    multiMaterial: true,
    user: false,
  },
  processes: [{ name: "0.20mm Standard @Anycubic Kobra 4", layerHeight: 0.2, values: {}, user: false }],
  defaultProcess: "0.20mm Standard @Anycubic Kobra 4",
  filaments: [
    {
      name: "Anycubic PLA @Anycubic",
      material: "PLA",
      vendor: "Anycubic",
      density: 1.24,
      diameterMm: 1.75,
      costPerKg: 100,
      nozzleTemp: 210,
      bedTemp: 60,
      user: false,
    },
  ],
  defaultFilament: "Anycubic PLA @Anycubic",
  settings: [],
  strengths: [],
};

function ViewProbe() {
  const { state } = useSlicer();
  return <span data-testid="active-view">{state.view}</span>;
}

function renderHome(openProfiles = vi.fn(), printers: PrinterSetup | null = setup) {
  return render(
    <TooltipProvider>
      <SlicerProvider setup={printers ?? undefined} initialView="home">
        <HubProvider>
          <ShellContext.Provider
            value={{
              openLauncher: vi.fn(),
              openSettings: vi.fn(),
              openProfiles,
              prefetchView: vi.fn(),
              printing: null,
              setPrinting: vi.fn(),
              connectGuide: false,
              setConnectGuide: vi.fn(),
              sliceAll: vi.fn(),
              totals: false,
              setTotals: vi.fn(),
              view: { kind: "iso", n: 0 },
              requestView: vi.fn(),
            }}
          >
            <ViewProbe />
            <HomeScreen />
          </ShellContext.Provider>
        </HubProvider>
      </SlicerProvider>
    </TooltipProvider>,
  );
}

describe("HomeScreen", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    localStorage.clear();
    resetHomeTrendingCache();
    isDesktop = true;
  });

  it("navigates to Hub, renders slice stats on recent files, and edits filament slots from printer card", async () => {
    localStorage.setItem(
      "brixell.recent",
      JSON.stringify([
        {
          path: "/tmp/suporte.3mf",
          name: "suporte.3mf",
          openedAt: Date.now(),
          lastSliceSeconds: 5025,
          lastSliceGrams: 48.2,
        },
      ]),
    );

    const popularSummary = {
      provider: "thingiverse",
      id: 99,
      title: "Organizador modular",
      creator: "makerpro",
      thumbnailUrl: "",
      likeCount: 120,
      makeCount: 14,
      fileCount: 2,
      license: { raw: "cc-by", commercialAllowed: true, attributionRequired: true },
      tags: [],
      isCachedOffline: false,
      isFavorite: false,
    };

    const queueSummary = {
      provider: "thingiverse",
      id: 77,
      title: "Suporte da fila",
      creator: "ana",
      thumbnailUrl: "",
      likeCount: 40,
      makeCount: 5,
      fileCount: 1,
      license: { raw: "cc0", commercialAllowed: true, attributionRequired: false },
      tags: [],
      isCachedOffline: true,
      isFavorite: true,
    };

    invokeMock.mockImplementation(async (cmd: string) => {
      switch (cmd) {
        case "get_printer_setup":
          return setup;
        case "list_printers":
          return [setup.machine];
        case "catalog_token_status":
          return { configured: true, source: "builtin" };
        case "catalog_library_get":
          return {
            version: 1,
            savedThings: [
              {
                summary: queueSummary,
                localThumbnail: null,
                pinnedFiles: [],
                isFavorite: true,
                inPrintQueue: true,
                updatedAtMs: 100,
              },
            ],
            collections: [],
            journal: [],
            variants: [],
          };
        case "catalog_popular":
          return { items: [popularSummary], total: 1, page: 1, perPage: 6, hasMore: false, fromCache: false };
        case "get_recent_thumbnail":
          return new ArrayBuffer(0);
        case "catalog_detail":
          return {
            detail: {
              summary: queueSummary,
              description: "",
              instructions: "",
              tags: [],
              detailsParts: [],
              previewImage: "",
              publicUrl: "",
              files: [{ id: 5, name: "peca.stl", sizeBytes: 100, format: "stl", downloadUrl: "", thumbnailUrl: null, cachedPath: "/cache/peca.stl" }],
            },
            recommendations: { settings: [], suggestedMaterial: null, supportFreeHint: false },
          };
        case "open_models":
          return { models: [], details: [], filaments: {}, errors: [] };
        default:
          return null;
      }
    });

    const openProfiles = vi.fn();
    const user = userEvent.setup();
    renderHome(openProfiles);

    expect(screen.getByText(/1 h 24 min/)).toBeInTheDocument();
    expect(screen.getByText(/48,2 g/)).toBeInTheDocument();

    await waitFor(() => expect(screen.getByText("Suporte da fila")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: t.home.editFilamentHint(1, "Anycubic PLA") }));
    expect(openProfiles).toHaveBeenCalledWith({ kind: "filament", name: "Anycubic PLA @Anycubic", slot: 0 });

    await user.click(screen.getByRole("tab", { name: t.home.stripTrendingTab }));
    await waitFor(() => expect(screen.getByText("Organizador modular")).toBeInTheDocument());

    await user.click(screen.getByRole("tab", { name: new RegExp(t.home.stripQueueTab) }));
    await user.click(screen.getByRole("button", { name: new RegExp(t.home.stripOpenOnPlate) }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("catalog_detail", { thingId: 77 }));

    await user.click(screen.getByRole("button", { name: new RegExp(t.home.exploreModels) }));
    expect(screen.getByTestId("active-view")).toHaveTextContent("hub");
  });

  it("does not tell the owner of a Bambu Lab printer to lubricate the Kobra of the account", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "catalog_token_status") return { configured: false, source: "none" };
      if (cmd === "catalog_library_get") return { version: 1, savedThings: [], collections: [], journal: [], variants: [] };
      if (cmd === "list_printers") return [setup.machine];
      if (cmd === "catalog_popular") return { items: [], total: 0, page: 1, perPage: 6, hasMore: false, fromCache: false };
      return null;
    });
    const printer = { id: 7, name: "Kobra", model: "Anycubic Kobra 4", online: false, busy: false };
    const read = vi.spyOn(cloudApi, "status").mockResolvedValue({ signedIn: true } as Awaited<ReturnType<typeof cloudApi.status>>);
    vi.spyOn(cloudApi, "printers").mockResolvedValue([printer]);
    vi.spyOn(cloudApi, "job").mockResolvedValue(null);
    const detail = { printer, device: { totalPrintTime: "400hour" }, slots: [] };
    vi.spyOn(cloudApi, "printerDetail").mockResolvedValue(detail as unknown as Awaited<ReturnType<typeof cloudApi.printerDetail>>);
    const notice = t.printer.workbench.lubrication.noticeTitle;

    const kobra = renderHome();
    expect(await screen.findByText(notice)).toBeInTheDocument();
    kobra.unmount();

    read.mockClear();
    renderHome(vi.fn(), { ...setup, machine: { ...setup.machine, name: "Bambu Lab A1 mini 0.4 nozzle", model: "A1 mini", cloud: false } });
    await waitFor(() => expect(read).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it("shows the spools that are in the ACE, not the ones the project is set for", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "catalog_token_status") return { configured: false, source: "none" };
      if (cmd === "catalog_library_get") return { version: 1, savedThings: [], collections: [], journal: [], variants: [] };
      if (cmd === "list_printers") return [setup.machine];
      if (cmd === "catalog_popular") return { items: [], total: 0, page: 1, perPage: 6, hasMore: false, fromCache: false };
      return null;
    });
    const printer = { id: 7, name: "Kobra", model: "Anycubic Kobra 4", online: true, busy: false };
    vi.spyOn(cloudApi, "status").mockResolvedValue({ signedIn: true } as Awaited<ReturnType<typeof cloudApi.status>>);
    vi.spyOn(cloudApi, "printers").mockResolvedValue([printer]);
    vi.spyOn(cloudApi, "job").mockResolvedValue(null);
    const slots = [
      { index: 0, material: "PETG", color: [20, 20, 20], loaded: true },
      { index: 1, material: "", color: [0, 0, 0], loaded: false },
    ];
    const detail = { printer, device: {}, temperatures: {}, ace: [{ slots }] };
    vi.spyOn(cloudApi, "printerDetail").mockResolvedValue(detail as unknown as Awaited<ReturnType<typeof cloudApi.printerDetail>>);
    const user = userEvent.setup();
    renderHome();
    await user.click(await screen.findByRole("button", { name: t.home.aceSlotHint(1, "PETG") }));
    expect(screen.getByTestId("active-view")).toHaveTextContent("printer");
    vi.restoreAllMocks();
  });

  it("says so when the printer profiles cannot be read", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "get_printer_setup") throw { code: "profiles", detail: "no profiles here" };
      if (cmd === "catalog_token_status") return { configured: false, source: "none" };
      if (cmd === "catalog_library_get") return { version: 1, savedThings: [], collections: [], journal: [], variants: [] };
      return null;
    });
    renderHome(vi.fn(), null);
    expect(await screen.findByRole("alert")).toHaveTextContent(t.plate.setupError);
    expect(screen.queryByText(t.plate.loading)).not.toBeInTheDocument();
  });

  it("builds the lighthouse with the running print, and only for a printer it can read", async () => {
    const mini = { ...setup.machine, name: "Bambu Lab A1 mini 0.4 nozzle", model: "A1 mini", cloud: false };
    let chosen = setup;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "get_printer_setup") return chosen;
      if (cmd === "catalog_token_status") return { configured: false, source: "none" };
      if (cmd === "catalog_library_get") return { version: 1, savedThings: [], collections: [], journal: [], variants: [] };
      if (cmd === "list_printers") return [setup.machine, mini];
      return null;
    });
    const printer = { id: 7, name: "Kobra", model: "Anycubic Kobra 4", online: true, busy: true };
    vi.spyOn(cloudApi, "status").mockResolvedValue({ signedIn: true } as Awaited<ReturnType<typeof cloudApi.status>>);
    vi.spyOn(cloudApi, "printers").mockResolvedValue([printer]);
    const job = { id: 1, name: "vaso", state: "printing", statusCode: null, progress: 52, remainingMinutes: 41 };
    vi.spyOn(cloudApi, "job").mockResolvedValue(job as unknown as Awaited<ReturnType<typeof cloudApi.job>>);
    const detail = { printer, device: {}, temperatures: {}, ace: [] };
    vi.spyOn(cloudApi, "printerDetail").mockResolvedValue(detail as unknown as Awaited<ReturnType<typeof cloudApi.printerDetail>>);

    const kobra = renderHome();
    await waitFor(() => expect(kobra.container.querySelector("[data-stage]")).toHaveAttribute("data-stage", "7"));
    kobra.unmount();

    chosen = { ...setup, machine: mini };
    const other = renderHome(vi.fn(), chosen);
    await waitFor(() => expect(cloudApi.printerDetail).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(other.container.querySelector("[data-stage]")).toBeNull());
    vi.restoreAllMocks();
  });

  it("follows a linked Bambu Lab only when it is the printer chosen", async () => {
    const h2d = { ...setup.machine, name: "Bambu Lab H2D 0.4 nozzle", model: "H2D", vendor: "Bambu Lab", cloud: false, gcode3mf: true };
    let used: PrinterSetup = { ...setup, machine: h2d };
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "get_printer_setup") return used;
      if (cmd === "catalog_token_status") return { configured: false, source: "none" };
      if (cmd === "catalog_library_get") return { version: 1, savedThings: [], collections: [], journal: [], variants: [] };
      if (cmd === "list_printers") return [setup.machine, h2d];
      return null;
    });
    const printer = { id: 7, name: "Oficina", model: "Bambu Lab H2D", online: true, busy: true };
    vi.spyOn(cloudApi, "status").mockResolvedValue({ signedIn: true } as Awaited<ReturnType<typeof cloudApi.status>>);
    vi.spyOn(cloudApi, "printers").mockResolvedValue([printer]);
    const job = { id: 1, name: "vaso", state: "printing", statusCode: null, progress: 52, remainingMinutes: 41 };
    vi.spyOn(cloudApi, "job").mockResolvedValue(job as unknown as Awaited<ReturnType<typeof cloudApi.job>>);
    const detail = { printer, device: {}, temperatures: {}, ace: [] };
    vi.spyOn(cloudApi, "printerDetail").mockResolvedValue(detail as unknown as Awaited<ReturnType<typeof cloudApi.printerDetail>>);

    const chosen = renderHome(vi.fn(), used);
    await waitFor(() => expect(screen.getByText("52%")).toBeInTheDocument());
    chosen.unmount();

    used = setup;
    renderHome();
    await waitFor(() => expect(screen.queryByText("52%")).not.toBeInTheDocument());
    expect(screen.getByRole("heading", { name: setup.machine.model })).toBeInTheDocument();
    vi.restoreAllMocks();
  });
});
