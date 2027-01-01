import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "@/i18n";
import { HubProvider } from "../../hub/HubContext";
import { SlicerProvider } from "../SlicerContext";
import type { PrinterSetup } from "../types";
import { Launcher } from "./Launcher";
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
  processes: [{ name: "0.20mm Standard", layerHeight: 0.2, values: {}, user: false }],
  defaultProcess: "0.20mm Standard",
  filaments: [{ name: "Anycubic PLA", material: "PLA", vendor: "Anycubic", density: 1.24, diameterMm: 1.75, costPerKg: 100, nozzleTemp: 210, bedTemp: 60, user: false }],
  defaultFilament: "Anycubic PLA",
  settings: [],
  strengths: [],
};

describe("Launcher hybrid Hub search", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    localStorage.clear();
    isDesktop = true;
  });

  it("shows local library matches immediately and remote Thingiverse results after debounce", async () => {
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
                summary: {
                  provider: "thingiverse",
                  id: 1,
                  title: "Suporte Local Kobra",
                  creator: "eu",
                  thumbnailUrl: "",
                  likeCount: 1,
                  makeCount: 1,
                  fileCount: 1,
                  license: { raw: "cc-by", commercialAllowed: true, attributionRequired: true },
                  tags: [],
                  isCachedOffline: true,
                  isFavorite: true,
                },
                localThumbnail: null,
                pinnedFiles: [],
                isFavorite: true,
                inPrintQueue: false,
                updatedAtMs: 100,
              },
            ],
            collections: [],
            journal: [],
            variants: [],
          };
        case "catalog_search":
          return {
            items: [
              {
                provider: "thingiverse",
                id: 2,
                title: "Suporte Remoto Kobra",
                creator: "comunidade",
                thumbnailUrl: "",
                likeCount: 22,
                makeCount: 4,
                fileCount: 1,
                license: { raw: "cc-by", commercialAllowed: true, attributionRequired: true },
                tags: [],
                isCachedOffline: false,
                isFavorite: false,
              },
            ],
            total: 1,
            page: 1,
            perPage: 5,
            hasMore: false,
            fromCache: false,
          };
        default:
          return null;
      }
    });

    const user = userEvent.setup();
    render(
      <SlicerProvider setup={setup}>
        <HubProvider>
          <ShellContext.Provider
            value={{
              openLauncher: vi.fn(),
              openSettings: vi.fn(),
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
            <Launcher open={true} onOpenChange={vi.fn()} />
          </ShellContext.Provider>
        </HubProvider>
      </SlicerProvider>,
    );

    const input = screen.getByPlaceholderText(t.launcher.placeholder);
    await user.type(input, "Kobra");

    // Local match appears immediately.
    expect(screen.getByText("Suporte Local Kobra")).toBeInTheDocument();

    // Remote Thingiverse match appears after the 280ms debounce.
    await waitFor(() => expect(screen.getByText("Suporte Remoto Kobra")).toBeInTheDocument(), { timeout: 2000 });

    // Coming later, it goes below what was already there to click.
    await user.clear(input);
    await user.type(input, "cubo");
    const cube = screen.getByText(t.launcher.addShape(t.shapes.cube ?? ""));
    const remote = await waitFor(() => screen.getByText("Suporte Remoto Kobra"), { timeout: 2000 });
    expect(cube.compareDocumentPosition(remote) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
