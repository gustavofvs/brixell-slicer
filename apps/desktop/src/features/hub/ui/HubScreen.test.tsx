import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { SlicerProvider } from "../../slicer/SlicerContext";
import type { PrinterSetup } from "../../slicer/types";
import { ShellContext } from "../../slicer/ui/ShellContext";
import { HubProvider } from "../HubContext";
import { HubScreen } from "./HubScreen";

const invokeMock = vi.fn();
let isDesktop = false;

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
  processes: [{ name: "0.20mm Standard", layerHeight: 0.2, values: { layer_height: 0.2, wall_loops: 2 }, user: false }],
  defaultProcess: "0.20mm Standard",
  filaments: [{ name: "Anycubic PLA", material: "PLA", vendor: "Anycubic", density: 1.24, diameterMm: 1.75, costPerKg: 100, nozzleTemp: 210, bedTemp: 60, user: false }],
  defaultFilament: "Anycubic PLA",
  settings: [],
  strengths: [],
};

function renderHub(openSettings = vi.fn()) {
  return render(
    <TooltipProvider>
      <SlicerProvider setup={setup} initialView="hub">
        <HubProvider>
          <ShellContext.Provider
            value={{
              openLauncher: vi.fn(),
              openSettings,
              openProfiles: vi.fn(),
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
            <HubScreen />
          </ShellContext.Provider>
        </HubProvider>
      </SlicerProvider>
    </TooltipProvider>,
  );
}

describe("HubScreen", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    isDesktop = false;
  });

  it("shows unavailable catalog notice offline without any per-user token input", () => {
    renderHub();

    expect(screen.getByText(t.hub.catalogUnavailableTitle)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /token/i })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/token/i)).not.toBeInTheDocument();
  });

  it("searches, toggles filters, displays suggested settings diff and batch dock", async () => {
    isDesktop = true;
    const summary = {
      provider: "thingiverse",
      id: 123,
      title: "Suporte articulado Kobra",
      creator: "maker1",
      thumbnailUrl: "",
      likeCount: 55,
      makeCount: 8,
      fileCount: 2,
      license: { raw: "cc-by", commercialAllowed: true, attributionRequired: true },
      tags: ["support_free"],
      isCachedOffline: false,
      isFavorite: false,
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
          return { version: 1, savedThings: [], collections: [], journal: [], variants: [] };
        case "catalog_search":
          return { items: [summary], total: 1, page: 1, perPage: 20, hasMore: false, fromCache: false };
        case "catalog_detail":
          return {
            detail: {
              summary,
              description: "Imprimir sem suporte",
              instructions: "",
              tags: ["support_free"],
              detailsParts: [],
              previewImage: "",
              publicUrl: "",
              files: [
                { id: 9, name: "braco.stl", sizeBytes: 1024, format: "stl", downloadUrl: "", thumbnailUrl: null, cachedPath: null },
              ],
            },
            recommendations: {
              settings: [{ settingId: "layer_height", value: 0.16, confidence: "high", sourceSnippet: "0.16 mm" }],
              suggestedMaterial: "PLA",
              supportFreeHint: true,
            },
          };
        default:
          return null;
      }
    });

    const user = userEvent.setup();
    renderHub();

    await waitFor(() => expect(screen.getByText("Suporte articulado Kobra")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: t.hub.filters.hasMakes }));
    expect(invokeMock).toHaveBeenCalledWith(
      "catalog_search",
      expect.objectContaining({
        query: expect.objectContaining({ filters: expect.objectContaining({ hasMakes: true }) }),
      }),
    );

    await user.click(screen.getByRole("button", { name: `${t.toolbar.select}: Suporte articulado Kobra` }));
    expect(screen.getByText(t.hub.batch.selected(1))).toBeInTheDocument();

    await user.click(screen.getByRole("heading", { name: "Suporte articulado Kobra" }));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeInTheDocument());
    expect(screen.getByText("braco.stl")).toBeInTheDocument();
    expect(screen.getByText("Imprimir sem suporte")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "support_free" })).toBeInTheDocument();
    expect(screen.getByText(t.hub.detail.licenseTitle)).toBeInTheDocument();
    expect(screen.getByText(t.hub.detail.settingsTitle)).toBeInTheDocument();
    expect(screen.getByText(/0\.16 mm/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: t.appSettings.close }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("reprints from local print journal offline without token", async () => {
    isDesktop = true;
    const saved = {
      summary: {
        provider: "thingiverse",
        id: 77,
        title: "Caixa organizadora",
        creator: "ana",
        thumbnailUrl: "",
        likeCount: 10,
        makeCount: 2,
        fileCount: 1,
        license: { raw: "cc0", commercialAllowed: true, attributionRequired: false },
        tags: [],
        isCachedOffline: true,
        isFavorite: true,
      },
      localThumbnail: null,
      pinnedFiles: ["/cache/77/1-caixa.stl"],
      isFavorite: true,
      inPrintQueue: true,
      updatedAtMs: 1000,
    };

    invokeMock.mockImplementation(async (cmd: string) => {
      switch (cmd) {
        case "get_printer_setup":
          return setup;
        case "list_printers":
          return [setup.machine];
        case "catalog_token_status":
          return { configured: false, source: "none" };
        case "catalog_library_get":
          return {
            version: 1,
            savedThings: [saved],
            collections: [],
            journal: [
              {
                id: "jrn-1",
                thingId: 77,
                createdAtMs: 2000,
                outcome: "success",
                notes: "Perfeito em PLA",
                printerName: "Anycubic Kobra 4 0.4 nozzle",
                processName: "0.20mm Standard",
                overrides: {},
                slots: [{ filament: "Anycubic PLA", color: "#ffffff" }],
                printSeconds: 1800,
                gramsTotal: 18.5,
                costTotal: 3.1,
              },
            ],
            variants: [],
          };
        case "open_models":
          return { models: [], details: [], filaments: {}, errors: [] };
        default:
          return null;
      }
    });

    const user = userEvent.setup();
    renderHub();

    await user.click(screen.getByRole("tab", { name: t.hub.tabs.library }));
    await waitFor(() => expect(screen.getByText("Caixa organizadora")).toBeInTheDocument());
  });

  it("appends subsequent pages cleanly when hasMore is true", async () => {
    isDesktop = true;
    const item = (id: number, title: string) => ({
      provider: "thingiverse",
      id,
      title,
      creator: "maker",
      thumbnailUrl: "",
      likeCount: 10,
      makeCount: 2,
      fileCount: 1,
      license: { raw: "cc-by", commercialAllowed: true, attributionRequired: true },
      tags: [],
      isCachedOffline: false,
      isFavorite: false,
    });

    invokeMock.mockImplementation(async (cmd: string, payload?: { query?: { page?: number } }) => {
      switch (cmd) {
        case "get_printer_setup":
          return setup;
        case "list_printers":
          return [setup.machine];
        case "catalog_token_status":
          return { configured: true, source: "builtin" };
        case "catalog_library_get":
          return { version: 1, savedThings: [], collections: [], journal: [], variants: [] };
        case "catalog_search":
          return payload?.query?.page === 2
            ? { items: [item(202, "Modelo Página 2")], total: 40, page: 2, perPage: 20, hasMore: false, fromCache: false }
            : { items: [item(101, "Modelo Página 1")], total: 40, page: 1, perPage: 20, hasMore: true, fromCache: false };
        default:
          return null;
      }
    });

    const user = userEvent.setup();
    renderHub();

    await waitFor(() => expect(screen.getByText("Modelo Página 1")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: t.hub.loadMore }));
    await waitFor(() => expect(screen.getByText("Modelo Página 2")).toBeInTheDocument());
    expect(screen.getByText("Modelo Página 1")).toBeInTheDocument();
  });

  it("lets the user pick individual files or toggle select-all checkbox in multi-file models", async () => {
    isDesktop = true;
    const summary = {
      provider: "thingiverse",
      id: 456,
      title: "Polvo articulado",
      creator: "maker2",
      thumbnailUrl: "",
      likeCount: 100,
      makeCount: 20,
      fileCount: 2,
      license: { raw: "cc-by", commercialAllowed: false, attributionRequired: true },
      tags: [],
      isCachedOffline: false,
      isFavorite: false,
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
          return { version: 1, savedThings: [], collections: [], journal: [], variants: [] };
        case "catalog_search":
          return { items: [summary], total: 1, page: 1, perPage: 20, hasMore: false, fromCache: false };
        case "catalog_detail":
          return {
            detail: {
              summary,
              description: "Imprimir junto",
              instructions: "",
              tags: [],
              detailsParts: [],
              previewImage: "",
              publicUrl: "",
              files: [
                { id: 1, name: "Octopus_v6.stl", sizeBytes: 1024, format: "stl", downloadUrl: "", thumbnailUrl: null, cachedPath: null },
                { id: 2, name: "Octopus_Head_v6.stl", sizeBytes: 2048, format: "stl", downloadUrl: "", thumbnailUrl: null, cachedPath: null },
              ],
            },
            recommendations: { settings: [], suggestedMaterial: null, supportFreeHint: true },
          };
        default:
          return null;
      }
    });

    const user = userEvent.setup();
    renderHub();

    await waitFor(() => expect(screen.getByText("Polvo articulado")).toBeInTheDocument());
    await user.click(screen.getByRole("heading", { name: "Polvo articulado" }));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeInTheDocument());

    const selectAll = screen.getByRole("checkbox", { name: t.hub.detail.selectAllFiles });
    expect(selectAll).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("button", { name: t.hub.detail.importAllArrange(2) })).toBeEnabled();

    await user.click(screen.getByRole("checkbox", { name: "Octopus_v6.stl" }));
    expect(selectAll).toHaveAttribute("aria-checked", "mixed");
    expect(screen.getByRole("button", { name: t.hub.detail.addToPlateCount(1) })).toBeEnabled();

    await user.click(selectAll);
    expect(selectAll).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("button", { name: t.hub.detail.addToPlateCount(2) })).toBeEnabled();

    await user.click(selectAll);
    expect(selectAll).toHaveAttribute("aria-checked", "false");
  });
});
