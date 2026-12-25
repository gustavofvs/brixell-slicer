import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "@/i18n";
import { DEFAULT_PRINT_OPTIONS, PRINT_OPTIONS_KEY } from "./cloudApi";
import { allPrints, noteChoice } from "../learn/prints";
import { SendToPrinterDialog } from "./SendToPrinterDialog";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

const kobra = { id: 42, name: "Kobra da oficina", model: "Anycubic Kobra 4", online: true, busy: false };
const detail = {
  printer: kobra,
  ace: [
    {
      id: 1,
      name: "ACE Pro",
      temp: 32,
      humidity: 25,
      loadedSlot: 0,
      autoFeed: true,
      drying: null,
      slots: [
        { index: 0, material: "PLA", color: [255, 255, 255], loaded: true, rfid: true },
        { index: 1, material: "PETG", color: [0, 0, 0], loaded: true, rfid: false },
      ],
    },
  ],
  temperatures: { nozzle: 28, targetNozzle: 0, bed: 25, targetBed: 0, nozzleLimit: [0, 320], bedLimit: [0, 110] },
  device: {
    firmware: "1.0.0",
    latestFirmware: "1.0.0",
    firmwareUpdateAvailable: false,
    printCount: 10,
    totalPrintTime: "12hour",
    materialUsed: "1.2kg",
    nozzleDiameter: 0.4,
    buildVolume: [260, 260, 260],
    mac: null,
    serial: null,
    aceFirmware: [],
  },
  features: {
    autoLeveling: true,
    timelapse: true,
    vibrationCompensation: false,
    flowCalibration: true,
    camera: true,
    axisMove: true,
    light: true,
    lightTypes: [1, 2],
    aiDetection: true,
  },
};

function cloud(signedIn: boolean) {
  invokeMock.mockImplementation(async (cmd: string) => {
    switch (cmd) {
      case "cloud_status":
        return signedIn ? { signedIn: true, user: { id: 1, email: "g@x.com", nickname: "Gustavo" } } : { signedIn: false, user: null };
      case "cloud_printers":
        return [kobra];
      case "cloud_printer_detail":
        return detail;
      case "cloud_job":
        return null;
      case "cloud_send_print":
        return "msg-1";
      case "bed_calibration":
        return null;
      default:
        return undefined;
    }
  });
}

function open(stale = false, guided = false, byHand?: { swaps: number; start: number }, model?: string, floatingStarts?: number[]) {
  render(
    <SendToPrinterDialog
      open
      guided={guided}
      onOpenChange={() => {}}
      gcode="/cache/plate.gcode"
      gramsPerFilament={[0, 7.5]}
      plateMaterials={["Anycubic PLA", "Anycubic PETG"]}
      objectNames={["vaso.stl"]}
      stale={stale}
      pauses={[2.4]}
      byHand={byHand}
      inAir={{ floatingStarts }}
      machine="Anycubic Kobra 4 0.4 nozzle"
      model={model}
      knownModels={["Anycubic Kobra 4", "Anycubic Kobra 3"]}
    />,
  );
}

/** The same printer with a box on each nozzle; the plate was sliced for the left one. */
async function openTwoNozzles(leftLoaded: boolean, control = "full") {
  const box = (id: number, nozzle: number, loaded: boolean) => ({ ...detail.ace[0]!, id, nozzle, slots: [{ index: id * 4, material: "PETG", color: [0, 0, 0], loaded, rfid: true }] });
  const real = invokeMock.getMockImplementation()!;
  invokeMock.mockImplementation(async (cmd: string) => (cmd === "cloud_printer_detail" ? { ...detail, local: { control, problem: null, alerts: [], fans: {}, lightOn: null, cameraOff: false, aiOn: null, dual: true }, ace: [box(0, 0, true), box(1, 1, leftLoaded)] } : real(cmd)));
  render(
    <SendToPrinterDialog
      open
      onOpenChange={() => {}}
      gcode="/cache/plate.gcode"
      gramsPerFilament={[0, 7.5]}
      plateMaterials={["Anycubic PLA", "Anycubic PETG"]}
      plateNozzles={[1, 0]}
      stale={false}
      pauses={[]}
      objectNames={["vaso.stl"]}
      machine="Anycubic Kobra 4 0.4 nozzle"
      knownModels={["Anycubic Kobra 4"]}
    />,
  );
}

describe("send to printer", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    localStorage.clear();
  });

  it("asks to sign in on the Anycubic page when there is no account", async () => {
    cloud(false);
    open();
    const button = await screen.findByRole("button", { name: t.printer.signIn });
    await userEvent.click(button);
    expect(invokeMock).toHaveBeenCalledWith("cloud_login");
    expect(await screen.findByText(t.printer.waitingLogin)).toBeTruthy();
  });

  it("says before sending that a part would print in mid air", async () => {
    cloud(true);
    open(false, false, undefined, undefined, [7.2, 9]);
    expect(await screen.findByText(t.supportless.floating(2, "7,2"))).toBeInTheDocument();
  });

  it("blocks the send and says why while the printer is busy", async () => {
    cloud(true);
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, ...rest: unknown[]) =>
      cmd === "cloud_printer_detail" ? { ...detail, printer: { ...kobra, busy: true } } : base(cmd, ...rest),
    );
    open();
    expect(await screen.findByText(t.printer.busyBlock("Kobra da oficina"))).toBeTruthy();
    expect((screen.getByRole("button", { name: t.printer.sendNow }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("never sends what was sliced for another printer", async () => {
    cloud(true);
    open(false, false, undefined, "Anycubic Kobra 3");
    expect(await screen.findByText(t.printer.wrongModel("Anycubic Kobra 3", "Anycubic Kobra 4"))).toBeTruthy();
    await screen.findByText(t.printer.filamentN(2, "7,5 g"));
    expect((screen.getByRole("button", { name: t.printer.sendNow }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("sends the slice with the ACE slot and chosen print options", async () => {
    cloud(true);
    open();
    expect(await screen.findByText("Kobra da oficina")).toBeTruthy();
    await screen.findByText(t.printer.filamentN(2, "7,5 g"));

    // Toggle supported options; unsupported resonance compensation stays disabled.
    const leveling = screen.getByRole("switch", { name: t.printer.options.autoLeveling });
    const timelapse = screen.getByRole("switch", { name: t.printer.options.timelapse });
    const resonance = screen.getByRole("switch", { name: t.printer.options.vibrationCompensation });
    const flow = screen.getByRole("switch", { name: t.printer.options.flowCalibration });
    expect(resonance).toBeDisabled();

    await userEvent.click(leveling);
    await userEvent.click(timelapse);
    await userEvent.click(flow);

    expect(JSON.parse(localStorage.getItem(PRINT_OPTIONS_KEY) ?? "{}")).toEqual({
      ...DEFAULT_PRINT_OPTIONS,
      autoLeveling: true,
      timelapse: true,
      flowCalibration: true,
    });

    const send = screen.getByRole("button", { name: t.printer.sendNow });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(send);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("cloud_send_print", {
        args: {
          printerId: 42,
          gcode: "/cache/plate.gcode",
          fileName: "vaso",
          filaments: 1,
          mapping: [{ filament: 1, slot: 1, material: "PETG", color: [0, 0, 0], grams: 7.5 }],
          pauses: [2.4],
          machine: "Anycubic Kobra 4 0.4 nozzle",
          options: {
            autoLeveling: true,
            timelapse: true,
            vibrationCompensation: false,
            flowCalibration: true,
          },
          bed: "person",
        },
      }),
    );
  });

  it("remembers what Brix configured once it is on its way to the printer", async () => {
    cloud(true);
    noteChoice("/cache/plate.gcode", { name: "vaso", machine: "Kobra 4", materials: ["PLA"], purpose: "use", taste: "balanced", lowAdhesion: false, learned: {}, printSeconds: 60 });
    open();
    const send = await screen.findByRole("button", { name: t.printer.sendNow });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    expect(allPrints()).toEqual([]);
    await userEvent.click(send);
    await waitFor(() => expect(allPrints()).toMatchObject([{ name: "vaso", printerId: kobra.id, state: "printing" }]));
  });

  it("only sends a print with swaps by hand once the person says they will stay", async () => {
    cloud(true);
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, ...rest: unknown[]) => (cmd === "cloud_printer_detail" ? { ...detail, ace: [] } : base(cmd, ...rest)));
    open(false, false, { swaps: 3, start: 1 });
    expect(await screen.findByText(t.manualSwap.title(3))).toBeTruthy();
    const send = screen.getByRole("button", { name: t.printer.sendNow }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    await userEvent.click(screen.getByRole("switch", { name: t.manualSwap.confirm(3) }));
    expect(send.disabled).toBe(false);
    await userEvent.click(send);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("cloud_send_print", { args: expect.objectContaining({ filaments: 0, mapping: [] }) }));
  });

  it("does not send swaps by hand to a printer with its ACE connected", async () => {
    cloud(true);
    open(false, false, { swaps: 3, start: 1 });
    expect(await screen.findByText(t.manualSwap.aceAttached)).toBeTruthy();
    expect((screen.getByRole("button", { name: t.printer.sendNow }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("checks the plate first when the camera knows it, and sends nothing when that fails", async () => {
    cloud(true);
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, ...rest: unknown[]) => {
      if (cmd === "bed_calibration") {
        const corners = [
          [0.2, 0.9],
          [0.8, 0.9],
          [0.7, 0.3],
          [0.3, 0.3],
        ];
        return {
          positions: [70, 120, 170],
          setup: { widthMm: 260, depthMm: 260, corners, markedAtMm: 120, reversed: false },
          frame: [640, 360],
          proven: true,
          savedAt: 1,
        };
      }
      if (cmd === "bed_start") throw { code: "cloudInvalid", detail: "busy" };
      return base(cmd, ...rest);
    });
    open();
    const check = await screen.findByRole("button", { name: t.printer.bed.send.check });
    await waitFor(() => expect(check).toBeEnabled());
    await userEvent.click(check);
    expect(await screen.findByText(new RegExp(t.printer.problems.busy))).toBeTruthy();
    expect(invokeMock).not.toHaveBeenCalledWith("cloud_send_print", expect.anything());

    // Only the person's own word goes on without the camera.
    await userEvent.click(screen.getByRole("button", { name: t.printer.bed.sendNow }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("cloud_send_print", { args: expect.objectContaining({ bed: "person" }) }));
  });

  it("lets the person pick another spool by looking at them", async () => {
    cloud(true);
    open();
    const white = await screen.findByRole("radio", { name: t.printer.slotN(1, "PLA") });
    expect(screen.getByRole("radio", { name: t.printer.slotN(2, "PETG") })).toBeChecked();
    await userEvent.click(white);
    expect(white).toBeChecked();
    // Looking at the ACE again does not throw the choice away.
    await userEvent.click(screen.getByRole("button", { name: t.printer.refresh }));
    await waitFor(() => expect(invokeMock.mock.calls.filter(([c]) => c === "cloud_printer_detail").length).toBeGreaterThan(1));
    expect(screen.getByRole("radio", { name: t.printer.slotN(1, "PLA") })).toBeChecked();
    expect(screen.getByText(t.printer.otherMaterial(2, "PETG", "PLA"))).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: t.printer.sendNow }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("cloud_send_print", { args: expect.objectContaining({ mapping: [expect.objectContaining({ filament: 1, slot: 0 })] }) }),
    );
    // A second tap before the printer says that it is busy would print twice.
    await waitFor(() => expect(screen.queryByRole("button", { name: t.printer.sendNow })).toBeNull());
  });

  it("does not send an outdated slice", async () => {
    cloud(true);
    open(true);
    await screen.findByText("Kobra da oficina");
    expect(screen.getByText(t.printer.stale)).toBeTruthy();
    expect((screen.getByRole("button", { name: t.printer.sendNow }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("warns when a selected ACE slot has fewer tracked grams than needed", async () => {
    localStorage.setItem(
      "brixell.printer.spools.v1.42",
      JSON.stringify({
        "1": { capacityGrams: 1000, remainingGrams: 3, material: "PETG", colorHex: "#000000", lastJobId: null, lastJobMm: 0, updatedAt: 1 },
      }),
    );
    cloud(true);
    open();
    expect(await screen.findByText(t.printer.lowFilamentWarning(2, "3,0 g", "7,5 g"))).toBeTruthy();
  });
});

describe("printing with everything checked", () => {
  const spool = (remainingGrams: number) =>
    localStorage.setItem(
      "brixell.printer.spools.v1.42",
      JSON.stringify({ "1": { capacityGrams: 1000, remainingGrams, material: "PETG", colorHex: "#000000", lastJobId: null, lastJobMm: 0, updatedAt: 1 } }),
    );
  const knownBed = () => {
    const base = invokeMock.getMockImplementation()!;
    const corners = [
      [0.2, 0.9],
      [0.8, 0.9],
      [0.7, 0.3],
      [0.3, 0.3],
    ];
    invokeMock.mockImplementation(async (cmd: string, ...rest: unknown[]) =>
      cmd === "bed_calibration"
        ? { positions: [70, 120, 170], setup: { widthMm: 260, depthMm: 260, corners, markedAtMm: 120, reversed: false }, frame: [640, 360], proven: true, savedAt: 1 }
        : cmd === "bed_start"
          ? Promise.reject({ code: "cloudInvalid", detail: "busy" })
          : base(cmd, ...rest),
    );
  };

  beforeEach(() => {
    invokeMock.mockReset();
    localStorage.clear();
    cloud(true);
  });

  it("starts the plate check by itself when the spool has enough", async () => {
    spool(500);
    knownBed();
    open(false, true);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("bed_start", expect.anything()));
    expect(screen.getByText(t.printer.guided.filamentOk("7,5 g"))).toBeTruthy();
    expect(invokeMock).not.toHaveBeenCalledWith("cloud_send_print", expect.anything());
  });

  it("waits for the person when filament may run out", async () => {
    spool(3);
    knownBed();
    open(false, true);
    await waitFor(() => expect(screen.getByRole("button", { name: t.printer.printAnyway })).toBeEnabled());
    expect(screen.getByText(t.printer.guided.filamentLow)).toBeTruthy();
    expect(invokeMock).not.toHaveBeenCalledWith("bed_start", expect.anything());
  });

  it("never prints on its own without the camera: the person says the plate is empty", async () => {
    spool(500);
    open(false, true);
    const go = await screen.findByRole("button", { name: t.printer.guided.bedEmpty });
    await waitFor(() => expect(go).toBeEnabled());
    expect(invokeMock).not.toHaveBeenCalledWith("cloud_send_print", expect.anything());
    await userEvent.click(go);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("cloud_send_print", { args: expect.objectContaining({ bed: "person" }) }));
  });

  it("says nothing about filament with that check off", async () => {
    localStorage.setItem("brixell.help.filament", "off");
    spool(3);
    open();
    await screen.findByText(t.printer.filamentN(2, "7,5 g"));
    expect(screen.queryByText(t.printer.lowFilamentWarning(2, "3,0 g", "7,5 g"))).toBeNull();
  });
});

describe("error texts", () => {
  it("never mixes the cloud's English into a known answer", async () => {
    const { problemText, refusedText } = await import("./SendToPrinterDialog");
    expect(refusedText("No slicer found")).toBe(t.printer.problems.fileNotRead);
    expect(refusedText("Weird thing")).toBe(t.printer.errors.cloudRefusedWith("Weird thing"));
    expect(problemText("emptySlot:3")).toBe(t.printer.problems.emptySlot(3));
    expect(problemText("busy")).toBe(t.printer.problems.busy);
    expect(problemText("cameraUnavailable")).toBe(t.printer.problems.cameraUnavailable);
    expect(refusedText("Printer is busy, unable to initiate printing")).toBe(t.printer.problems.busy);
    expect(problemText("???")).toBe(t.printer.errors.cloudInvalid);
  });

  it("takes the spool of the nozzle the plate was sliced for", async () => {
    cloud(true);
    await openTwoNozzles(true);
    const radios = await screen.findAllByRole("radio", { name: /PETG/ });
    expect(radios.filter((r) => r.getAttribute("aria-checked") === "true")).toHaveLength(1);
    expect(radios[0]).toBeDisabled();
    expect(radios[1]).toHaveAttribute("aria-checked", "true");
  });

  it("says so when no spool reaches that nozzle", async () => {
    cloud(true);
    await openTwoNozzles(false);
    expect(await screen.findByText(t.bambu.send.wrongNozzle(2, t.bambu.nozzle[1]!))).toBeInTheDocument();
  });

  it("explains first, and asks nothing, when the printer only lets the app watch", async () => {
    cloud(true);
    await openTwoNozzles(true, "readOnly");
    expect(await screen.findByText(t.bambu.send.locked)).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(screen.queryByText(t.printer.options.title)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: t.printer.sendNow })).toBeDisabled();
  });
});
