import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmHost } from "@/components/ui/confirm";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { AccountsProvider } from "../../accounts/AccountsContext";
import { forgetBambuPrinters } from "../bambuApi";
import type { LocalDetail } from "../cloudApi";
import { PrinterWorkbench } from "../PrinterWorkbench";
import { SendToPrinterDialog } from "../SendToPrinterDialog";
import { setWorkbenchTab } from "../workbench/workbenchNav";
import { LinkDialog } from "./LinkDialog";

const invokeMock = vi.fn();
const heard = new Map<string, (e: { payload: unknown }) => void>();

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: (...args: unknown[]) => invokeMock(...args),
  Channel: class {
    onmessage = () => {};
  },
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, cb: (e: { payload: unknown }) => void) => {
    heard.set(name, cb);
    return () => void heard.delete(name);
  }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../../slicer/SlicerContext", () => ({
  useSlicer: () => ({ state: { setup: null, slots: [] }, dispatch: vi.fn() }),
}));

const h2d = { id: -7, name: "H2D da oficina", model: "Bambu Lab H2D", online: true, busy: false };
const ams = {
  id: 0,
  name: "AMS 2 Pro",
  temp: 28,
  humidity: 20,
  loadedSlot: null,
  autoFeed: null,
  drying: null,
  external: false,
  dryMax: null,
  nozzle: 0,
  slots: [
    { index: 0, material: "PLA", color: [255, 0, 0], loaded: true, rfid: true, remain: 80 },
    { index: 1, material: "PETG", color: [0, 128, 255], loaded: true, rfid: false, remain: null },
  ],
};
const local: LocalDetail = {
  control: "full",
  problem: null,
  alerts: [],
  fans: { part: 0, aux: 0, box: null },
  lightOn: false,
  cameraOff: false,
  aiOn: null,
  dual: true,
};
const detail = {
  printer: h2d,
  ace: [ams],
  temperatures: {
    nozzle: 31,
    targetNozzle: 0,
    bed: 25,
    targetBed: 0,
    nozzleLimit: [0, 350],
    bedLimit: [0, 120],
    nozzles: [
      { id: 0, temp: 31, target: 0, active: true },
      { id: 1, temp: 32, target: 0, active: false },
    ],
    chamber: 27,
    targetChamber: 0,
    chamberLimit: [0, 65],
  },
  device: {
    firmware: "01.02.00.00",
    latestFirmware: null,
    firmwareUpdateAvailable: false,
    printCount: null,
    totalPrintTime: null,
    materialUsed: null,
    nozzleDiameter: 0.4,
    buildVolume: [350, 320, 325],
    mac: null,
    serial: "00M00A000000001",
    aceFirmware: [],
  },
  features: {
    autoLeveling: true,
    timelapse: true,
    vibrationCompensation: true,
    flowCalibration: true,
    camera: true,
    axisMove: true,
    light: true,
    lightTypes: [],
    aiDetection: null,
  },
  local,
};

/** A signed-out cloud and one Bambu Lab, or none, in the network. */
function network(over: { local?: Partial<LocalDetail>; printers?: unknown[]; online?: boolean; answers?: Record<string, unknown> } = {}) {
  const online = over.online ?? true;
  invokeMock.mockImplementation(async (cmd: string) => {
    const said = over.answers?.[cmd];
    if (typeof said === "function") return (said as () => unknown)();
    if (said !== undefined) return said;
    switch (cmd) {
      case "cloud_status":
        return { signedIn: false, user: null };
      case "cloud_printers":
        throw { code: "cloudSignedOut", message: "" };
      case "bambu_printers":
        return over.printers ?? [h2d];
      case "bambu_printer_detail":
        return { ...detail, printer: { ...h2d, online }, local: { ...local, ...over.local } };
      case "bambu_job":
        return null;
      default:
        return undefined;
    }
  });
}

beforeEach(() => {
  invokeMock.mockReset();
  heard.clear();
  forgetBambuPrinters();
  localStorage.clear();
  setWorkbenchTab("overview");
});

describe("LinkDialog", () => {
  const open = (onOpenPanel = vi.fn()) => {
    render(<LinkDialog onClose={vi.fn()} onOpenPanel={onOpenPanel} />);
    return onOpenPanel;
  };
  const found = { host: "192.168.0.20", serial: "00M00A000000001", name: "H2D da oficina", model: "O1D", modelName: "Bambu Lab H2D", lan: true, linked: false };

  it("links the printer it found with only the code", async () => {
    const user = userEvent.setup();
    network({ answers: { bambu_discover: [found], bambu_models: [], bambu_add: h2d } });
    const openPanel = open();
    expect(await screen.findByRole("radio", { name: /H2D da oficina/ })).toBeChecked();
    expect(screen.getByRole("button", { name: t.bambu.link.connect })).toBeDisabled();
    await user.type(screen.getByLabelText(t.bambu.link.code), "12345678");
    await user.click(screen.getByRole("button", { name: t.bambu.link.connect }));

    expect(await screen.findByText(t.bambu.link.doneFull)).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("bambu_add", {
      args: { host: "192.168.0.20", code: "12345678", serial: found.serial, model: "O1D", name: found.name },
    });
    await user.click(screen.getByRole("button", { name: t.bambu.link.openPanel }));
    expect(openPanel).toHaveBeenCalled();
  });

  it("picks the only printer there is, also to link it again", async () => {
    network({ answers: { bambu_discover: [{ ...found, linked: true }], bambu_models: [], bambu_add: h2d } });
    open();
    expect(await screen.findByRole("radio", { name: /H2D da oficina/ })).toBeChecked();
  });

  it("asks for the serial number when the printer does not tell it", async () => {
    const user = userEvent.setup();
    network({
      answers: {
        bambu_discover: [],
        bambu_models: [{ code: "O1D", name: "Bambu Lab H2D" }],
        bambu_add: () => Promise.reject({ code: "bambuNeedsSerial", message: "" }),
      },
    });
    open();
    await user.click(await screen.findByRole("button", { name: t.bambu.link.byHand }));
    await user.type(screen.getByLabelText(t.bambu.link.host), "192.168.0.20");
    await user.type(screen.getByLabelText(t.bambu.link.code), "12345678");
    await user.click(screen.getByRole("button", { name: t.bambu.link.connect }));
    expect(await screen.findByLabelText(t.bambu.link.serial)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(t.printer.errors.bambuNeedsSerial);
  });

  it("says what to change on the printer when it only lets itself be watched", async () => {
    const user = userEvent.setup();
    network({ local: { control: "readOnly" }, answers: { bambu_discover: [found], bambu_models: [], bambu_add: h2d } });
    open();
    await user.type(await screen.findByLabelText(t.bambu.link.code), "12345678");
    await screen.findByRole("radio", { name: /H2D da oficina/ });
    await user.click(screen.getByRole("button", { name: t.bambu.link.connect }));
    expect(await screen.findByText(t.bambu.link.doneReadOnly)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: t.bambu.mode.how }));
    expect(await screen.findByText(t.bambu.mode.steps[2]!)).toBeInTheDocument();
    expect(screen.getByText(t.bambu.mode.loses[0]!)).toBeInTheDocument();
  });
});

describe("PrinterWorkbench with a Bambu Lab", () => {
  const show = () =>
    render(
      <TooltipProvider>
        <AccountsProvider>
          <PrinterWorkbench />
        </AccountsProvider>
        <ConfirmHost />
      </TooltipProvider>,
    );

  it("shows the two nozzles and the chamber without any account", async () => {
    network();
    show();
    expect((await screen.findAllByText(t.bambu.nozzle["0"]!)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(t.bambu.nozzle["1"]!).length).toBeGreaterThan(0);
    expect(screen.getAllByText(t.bambu.chamber).length).toBeGreaterThan(0);
    expect(screen.queryByText(t.bambu.mode.notice)).not.toBeInTheDocument();
  });

  it("only watches with Developer Mode off, and says how to allow control", async () => {
    const user = userEvent.setup();
    network({ local: { control: "readOnly" } });
    show();
    expect(await screen.findByText(t.bambu.mode.notice)).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: t.printer.workbench.tabs.axis }));
    expect(screen.getByText(t.bambu.lockedAxis)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+X" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: t.bambu.mode.how }));
    expect(await screen.findByText(t.bambu.mode.title)).toBeInTheDocument();
  });

  it("explains a code that no longer opens the printer", async () => {
    network({ online: false, local: { problem: "bambuCode" } });
    show();
    expect(await screen.findByText(t.printer.errors.bambuCode)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: t.bambu.link.again })).toBeInTheDocument();
  });

  it("offers to link again when the saved code is gone", async () => {
    network();
    const answer = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation((cmd: string, ...rest: unknown[]) =>
      /detail/.test(cmd) ? Promise.reject({ code: "bambuCode", detail: "" }) : answer(cmd, ...rest),
    );
    show();
    expect(await screen.findByText(t.printer.errors.bambuCode)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: t.bambu.link.again })).toBeInTheDocument();
  });

  it("lists the printer's notices with the maker's page and clears them", async () => {
    const user = userEvent.setup();
    const url = "https://wiki.bambulab.com/en/hms/home";
    network({ local: { alerts: [{ code: "0300-0100-0001-0001", url, severity: 1 }] } });
    show();
    const card = await screen.findByRole("alert");
    expect(card).toHaveTextContent("0300-0100-0001-0001");
    expect(within(card).getByRole("link")).toHaveAttribute("href", url);
    await user.click(within(card).getByRole("button", { name: t.bambu.alerts.clear }));
    expect(invokeMock).toHaveBeenCalledWith("bambu_clear_error", { printerId: -7 });
  });
});

describe("SendToPrinterDialog for a Bambu Lab", () => {
  const send = (props: Partial<Parameters<typeof SendToPrinterDialog>[0]> = {}) => {
    const onBambuConnect = vi.fn();
    render(
      <AccountsProvider>
        <SendToPrinterDialog
          open
          onOpenChange={() => {}}
          gcode="/cache/plate.gcode.3mf"
          gramsPerFilament={[7.5]}
          plateMaterials={["Bambu PLA Basic"]}
          objectNames={["vaso.stl"]}
          stale={false}
          pauses={[]}
          model="Bambu Lab H2D"
          knownModels={["Bambu Lab H2D", "Bambu Lab A1"]}
          bambu
          onBambuConnect={onBambuConnect}
          {...props}
        />
      </AccountsProvider>,
    );
    return onBambuConnect;
  };

  it("sends straight to the printer and shows how much is there", async () => {
    const user = userEvent.setup();
    let done = () => {};
    network({ answers: { bambu_send_print: () => new Promise<void>((ok) => (done = ok)) } });
    send();
    await screen.findAllByText(/PLA/);
    const box = screen.queryByRole("checkbox");
    if (box) await user.click(box);
    const go = screen.getByRole("button", { name: t.printer.sendNow });
    await waitFor(() => expect(go).toBeEnabled());
    await user.click(go);
    await waitFor(() => expect(heard.has("bambu-upload")).toBe(true));
    act(() => heard.get("bambu-upload")!({ payload: { printerId: -7, share: 0.42 } }));
    expect(await screen.findByRole("progressbar")).toHaveAttribute("aria-valuenow", "42");
    expect(screen.getByText(t.bambu.send.uploading(42))).toBeInTheDocument();
    const args = invokeMock.mock.calls.find(([cmd]) => cmd === "bambu_send_print")![1] as { args: Record<string, unknown> };
    expect(args.args).toMatchObject({ printerId: -7, mapping: [{ filament: 0, slot: 0, material: "PLA" }] });
    expect(invokeMock).not.toHaveBeenCalledWith("cloud_send_print", expect.anything());
    await act(async () => done());
  });

  it("offers Bambu Connect when the printer takes no prints from other programs", async () => {
    const user = userEvent.setup();
    network({ local: { control: "readOnly" } });
    const connect = send();
    expect(await screen.findByText(t.bambu.send.locked)).toBeInTheDocument();
    // The only way in is the one shown.
    expect(screen.queryByRole("button", { name: t.printer.sendNow })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: t.printer.bambuConnect }));
    expect(connect).toHaveBeenCalled();
  });

  it("offers to link one when there is none", async () => {
    network({ printers: [] });
    send();
    expect(await screen.findByText(t.bambu.send.none)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: t.printer.workbench.openBambu })).toBeInTheDocument();
  });
});
