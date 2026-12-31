import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmHost } from "@/components/ui/confirm";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { resetPrepTracking } from "./prepStages";
import { PrinterWorkbench } from "./PrinterWorkbench";
import { forgetPlace, keepPlace } from "./workbench/headPosition";
import { setWorkbenchTab } from "./workbench/workbenchNav";

function renderWorkbench() {
  return render(
    <TooltipProvider>
      <PrinterWorkbench />
      <ConfirmHost />
    </TooltipProvider>,
  );
}

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("../slicer/SlicerContext", () => ({
  useSlicer: () => ({
    state: {
      setup: null,
      slots: [],
    },
    dispatch: vi.fn(),
  }),
}));

const joinMock = vi.fn(async () => 7);
const leaveMock = vi.fn(async () => {});
const setEncryptionConfigMock = vi.fn();
const setClientRoleMock = vi.fn(async () => {});

vi.mock("agora-rtc-sdk-ng", () => ({
  default: {
    createClient: () => ({
      on: vi.fn(),
      removeAllListeners: vi.fn(),
      setClientRole: setClientRoleMock,
      setEncryptionConfig: setEncryptionConfigMock,
      join: joinMock,
      leave: leaveMock,
      subscribe: vi.fn(async () => {}),
      remoteUsers: [],
    }),
  },
}));

const kobra = { id: 42, name: "Kobra da oficina", model: "Anycubic Kobra 4", online: true, busy: true };

const detail = {
  printer: kobra,
  ace: [
    {
      id: 0,
      name: "ACE 2 Pro",
      temp: 33,
      humidity: 26,
      loadedSlot: 0,
      autoFeed: true,
      drying: { active: false, targetTemp: 0, durationMinutes: 0, remainingMinutes: 0 },
      slots: [
        { index: 0, material: "PLA", color: [255, 0, 0], loaded: true, rfid: true },
        { index: 1, material: "PETG", color: [0, 128, 255], loaded: true, rfid: false },
        { index: 2, material: "", color: [0, 0, 0], loaded: false, rfid: false },
        { index: 3, material: "ABS", color: [20, 20, 20], loaded: true, rfid: false },
      ],
    },
  ],
  temperatures: {
    nozzle: 215,
    targetNozzle: 220,
    bed: 60,
    targetBed: 60,
    nozzleLimit: [0, 320],
    bedLimit: [0, 110],
  },
  device: {
    firmware: "2.4.1",
    latestFirmware: "2.4.2",
    firmwareUpdateAvailable: true,
    printCount: 84,
    totalPrintTime: "120hour15min",
    materialUsed: "14.2kg",
    nozzleDiameter: 0.4,
    buildVolume: [260, 260, 260],
    mac: "AA:BB:CC:DD:EE:FF",
    serial: "K4-00123",
    aceFirmware: [{ boxId: 0, name: "ACE 2 Pro", version: "1.3.1", latestVersion: "1.3.1", updateAvailable: false }],
  },
  features: {
    autoLeveling: true,
    timelapse: true,
    vibrationCompensation: true,
    flowCalibration: true,
    camera: true,
    axisMove: true,
    light: true,
    lightTypes: [1, 2],
    aiDetection: true,
  },
};

const activeJob = {
  projectId: 99,
  printerId: 42,
  name: "suporte-vaso",
  state: "printing",
  statusCode: 1,
  progress: 64,
  remainingMinutes: 42,
  elapsedMinutes: 75,
  currentLayer: 128,
  totalLayers: 200,
  layerHeight: 0.2,
  totalTime: "1hour57min",
  filamentUsedMm: 12500,
  fanSpeed: 80,
  targetNozzleTemp: 220,
  targetBedTemp: 60,
  speedMode: 2,
  speedModes: [
    { mode: 1, title: "Silencioso" },
    { mode: 2, title: "Normal" },
    { mode: 3, title: "Esporte" },
  ],
  reason: null,
  imageUrl: null,
};

function mockCloud(signedIn = true, overrideDetail = detail, overrideJob: typeof activeJob | null = activeJob) {
  invokeMock.mockImplementation(async (cmd: string) => {
    switch (cmd) {
      case "cloud_status":
        return signedIn ? { signedIn: true, user: { id: 1, email: "g@x.com", nickname: "Gustavo" } } : { signedIn: false, user: null };
      case "cloud_printers":
        return [overrideDetail.printer];
      case "cloud_printer_detail":
        return overrideDetail;
      case "cloud_job":
        return overrideJob;
      case "cloud_open_camera":
        return {
          appId: "app-1",
          channel: "ch-1",
          rtcToken: "tok-1",
          clientUid: 7,
          publisherUid: 8,
          encryptionMode: "AES_256_GCM2",
          encryptionKey: "enc-key",
          encryptionKdfSalt: btoa("01234567890123456789012345678901"),
        };
      default:
        return undefined;
    }
  });
}

describe("PrinterWorkbench", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    joinMock.mockClear();
    leaveMock.mockClear();
    setEncryptionConfigMock.mockClear();
    setClientRoleMock.mockClear();
    setWorkbenchTab("overview");
    localStorage.clear();
    resetPrepTracking();
  });

  it("prompts to connect account when signed out", async () => {
    mockCloud(false);
    renderWorkbench();
    expect(await screen.findByText(t.printer.workbench.signedOutTitle)).toBeInTheDocument();
  });

  it("renders vertical side tabs, perforated 3D spools with tracked grams, drying cap, and device info", async () => {
    const user = userEvent.setup();
    mockCloud(true);
    renderWorkbench();

    expect(await screen.findByText("suporte-vaso")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "suporte-vaso" })).toHaveAttribute("aria-valuenow", "64");
    expect(screen.getByText("128 / 200")).toBeInTheDocument();

    // Switch to Filamentos & Secagem side tab.
    await user.click(screen.getByRole("tab", { name: t.printer.workbench.tabs.ace }));
    expect(screen.getByRole("button", { name: t.printer.workbench.ace.editSlot(1) })).toHaveTextContent("PLA");
    expect(screen.getByRole("button", { name: t.printer.workbench.ace.editSlot(2) })).toHaveTextContent("PETG");
    // Slot 1 automatically deducted extruded grams from 12500 mm PLA (~37 g -> ~963 g remaining).
    expect(screen.getByRole("button", { name: t.printer.workbench.ace.editSlot(1) })).toHaveTextContent("963 g");
    expect(screen.getByText(t.printer.workbench.ace.empty)).toBeInTheDocument();
    expect(screen.getByText(t.printer.workbench.ace.drying.mixedCap("PLA"))).toBeInTheDocument();

    // Clicking a spool opens the weight editor and updates the 3D fill tier live.
    await user.click(screen.getByRole("button", { name: t.printer.workbench.ace.editSlot(2) }));
    await user.click(screen.getByRole("button", { name: "25%" }));
    expect(document.querySelector('[data-fill-tier="quarter"]')).not.toBeNull();

    // Switch to Device tab.
    await user.click(screen.getByRole("tab", { name: t.printer.workbench.tabs.device }));
    expect(screen.getByText("2.4.1")).toBeInTheDocument();
    expect(screen.getByText(t.printer.workbench.device.updateAvailable("2.4.2"))).toBeInTheDocument();

    // Switch to Axis tab (locked while printing).
    await user.click(screen.getByRole("tab", { name: t.printer.workbench.tabs.axis }));
    expect(screen.getByText(t.printer.workbench.axis.lockedBusy)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+X" })).toBeDisabled();
  });

  it("shows on the plate where the axes went, from home on, and forgets it when a print starts", async () => {
    const user = userEvent.setup();
    const tx = t.printer.workbench.axis;
    forgetPlace(42);
    const idle = { ...detail, printer: { ...kobra, busy: false } };
    mockCloud(true, idle, null);
    setWorkbenchTab("axis");
    renderWorkbench();

    // Nothing is known before going home, and moving doesn't invent a place.
    expect(await screen.findByRole("img", { name: tx.plateUnknown })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "+X" }));
    expect(screen.getByText(tx.xyUnknown)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: tx.homeAll }));
    expect(await screen.findByText(tx.xyAt(0, 0))).toBeInTheDocument();
    expect(screen.getByText(tx.zAt(0))).toBeInTheDocument();

    // At the edge no order goes out.
    invokeMock.mockClear();
    await user.click(screen.getByRole("button", { name: "-X" }));
    expect(screen.getByText(tx.edge)).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("cloud_move_axis", expect.anything());

    await user.click(screen.getByRole("button", { name: "50 mm" }));
    for (let i = 0; i < 6; i++) await user.click(screen.getByRole("button", { name: "+X" }));
    expect(await screen.findByText(tx.xyAt(260, 0))).toBeInTheDocument();
    // The last of them only had 10 mm left.
    expect(invokeMock).toHaveBeenCalledWith("cloud_move_axis", { printerId: 42, axis: "x", direction: "positive", distanceMm: 10 });

    // The button under the pointer shows where it leads.
    await user.hover(screen.getByRole("button", { name: "+Y" }));
    expect(screen.getByTestId("head-target")).toBeInTheDocument();

    // Correcting by keyboard: from the shown place, 10 mm to the left.
    await user.click(screen.getByRole("button", { name: tx.place }));
    expect(screen.getByRole("application")).toHaveFocus();
    await user.keyboard("{ArrowLeft}{Enter}");
    expect(screen.getByText(tx.xyAt(250, 0))).toBeInTheDocument();

    mockCloud(true, detail, activeJob);
    await user.click(screen.getByRole("button", { name: t.printer.refresh }));
    expect(await screen.findByRole("img", { name: tx.plateUnknown })).toBeInTheDocument();
  });

  it("does not move the drawing when the printer refuses the order", async () => {
    const user = userEvent.setup();
    const tx = t.printer.workbench.axis;
    keepPlace(42, { xy: [100, 100], z: 20, justHomed: null }, null);
    mockCloud(true, { ...detail, printer: { ...kobra, busy: false } }, null);
    setWorkbenchTab("axis");
    renderWorkbench();
    expect(await screen.findByText(tx.xyAt(100, 100))).toBeInTheDocument();
    invokeMock.mockRejectedValueOnce({ code: "cloudNetwork", message: "" });
    await user.click(screen.getByRole("button", { name: "+X" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "+X" })).toBeEnabled());
    expect(screen.getByText(tx.xyAt(100, 100))).toBeInTheDocument();
  });

  it("warns when it is time to lubricate, can be put off, and starts over once done", async () => {
    const user = userEvent.setup();
    const tx = t.printer.workbench.lubrication;
    mockCloud(true, { ...detail, printer: { ...kobra, busy: false }, device: { ...detail.device, totalPrintTime: "312hour15min" } }, null);
    const view = renderWorkbench();

    expect(await screen.findByText(tx.noticeTitle)).toBeInTheDocument();
    expect(screen.getByText(tx.dueNever("312"))).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: tx.later }));
    expect(screen.queryByText(tx.noticeTitle)).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: t.printer.workbench.tabs.device }));
    expect(screen.getByText(tx.dueNow)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: tx.done }));
    expect(screen.getByText(tx.remaining("300"))).toBeInTheDocument();

    // The answer is kept for the next time the panel opens.
    view.unmount();
    setWorkbenchTab("overview");
    renderWorkbench();
    await screen.findByText(t.printer.workbench.task.idleTitle);
    expect(screen.queryByText(tx.noticeTitle)).not.toBeInTheDocument();
  });

  it("does not talk about lubrication on a printer that warns by itself", async () => {
    mockCloud(true, { ...detail, printer: { ...kobra, model: "Bambu Lab A1" }, device: { ...detail.device, totalPrintTime: "900hour" } });
    renderWorkbench();
    await screen.findByText("suporte-vaso");
    expect(screen.queryByText(t.printer.workbench.lubrication.noticeTitle)).not.toBeInTheDocument();
  });

  it("shows the step before the print when the cloud sends a code it never named", async () => {
    const waiting = { ...detail, temperatures: { ...detail.temperatures, nozzle: 141, targetNozzle: 140, targetBed: 0 } };
    const starting = { ...activeJob, name: "Cone", state: "unknown", statusCode: 27, progress: 0, currentLayer: 0, targetNozzleTemp: 220, targetBedTemp: 0 };
    mockCloud(true, waiting, starting);
    renderWorkbench();

    expect(await screen.findByRole("listitem", { current: "step" })).toHaveTextContent(t.printer.prep.step.levelling);
    expect(screen.getByRole("status")).toHaveTextContent(t.printer.prep.now.levelling);
    expect(screen.getByText(t.printer.prep.inferred)).toBeInTheDocument();
    expect(screen.getByText(t.printer.workbench.thermal.target(140))).toBeInTheDocument();
    expect(screen.getByText(t.printer.workbench.thermal.noTarget)).toBeInTheDocument();
    expect(screen.queryByText(t.printer.workbench.task.goPrepare)).not.toBeInTheDocument();
    expect(screen.queryByText(t.printer.busy)).not.toBeInTheDocument();
  });

  it("keeps the steps before the print off the camera, with stop still at hand", async () => {
    const starting = { ...activeJob, state: "preparing", statusCode: 9, progress: 0, currentLayer: 0 };
    mockCloud(true, detail, starting);
    renderWorkbench();

    const stop = await screen.findByRole("button", { name: t.printer.stop });
    const stage = stop.closest("section")!;
    // On the picture: one line with the step. The list and the explanation stand below it.
    expect(within(stage).getByText(t.printer.prep.now.levelling)).toBeInTheDocument();
    expect(within(stage).queryByRole("listitem")).not.toBeInTheDocument();
    expect(within(stage).queryByText(t.printer.prep.why.levelling)).not.toBeInTheDocument();
    expect(screen.getByRole("listitem", { current: "step" })).toHaveTextContent(t.printer.prep.step.levelling);
    expect(stop).toBeEnabled();
  });

  it("sends pause, preheat combo, cool down, fan, smart drying, light, and remote settings orders", async () => {
    const user = userEvent.setup();
    mockCloud(true);
    renderWorkbench();
    await screen.findByText("suporte-vaso");

    await user.click(screen.getByRole("button", { name: t.printer.pause }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("cloud_control", {
        printerId: 42,
        projectId: 99,
        control: "pause",
      }),
    );

    // Toggle light from top bar (passes active projectId, auto lightType=null, brightness=100).
    await user.click(screen.getByRole("button", { name: t.printer.workbench.lightOn }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("cloud_set_light", {
        printerId: 42,
        projectId: 99,
        on: true,
        lightType: null,
        brightness: 100,
      }),
    );

    // Open Filamentos & Secagem and start safe recommended drying (PLA caps at 45°C, 6h).
    await user.click(screen.getByRole("tab", { name: t.printer.workbench.tabs.ace }));
    await user.click(screen.getByRole("button", { name: t.printer.workbench.ace.drying.start }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("cloud_set_drying", {
        printerId: 42,
        boxId: 0,
        active: true,
        targetTemp: 45,
        durationMinutes: 360,
      }),
    );

    // Switch to Settings tab and test AI settings + refresh sensors.
    await user.click(screen.getByRole("tab", { name: t.printer.workbench.tabs.settings }));
    await user.click(screen.getByRole("button", { name: t.printer.workbench.settings.ai.apply }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("cloud_set_ai_settings", {
        printerId: 42,
        settings: { enabled: true, sensitivity: 1, noticeMode: 1 },
      }),
    );
    await user.click(screen.getByRole("button", { name: t.printer.workbench.ace.refreshSensors }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("cloud_refresh_ace", { printerId: 42 }));

    // Switch to Thermal tab and test quick combo + cool down + fan.
    await user.click(screen.getByRole("tab", { name: t.printer.workbench.tabs.thermal }));
    await user.click(screen.getByRole("button", { name: t.printer.workbench.thermal.presetPla }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("cloud_set_temperature", {
        printerId: 42,
        nozzle: 210,
        bed: 60,
      }),
    );

    await user.click(screen.getByRole("button", { name: t.printer.workbench.thermal.coolDown }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("cloud_set_temperature", {
        printerId: 42,
        nozzle: 0,
        bed: 0,
      }),
    );

    await user.click(screen.getByRole("button", { name: "100%" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("cloud_set_fan", {
        printerId: 42,
        speedPct: 100,
        channel: "part",
      }),
    );
  });

  it("lets the user converse with Brix Copilot and execute 1-click actions", async () => {
    const user = userEvent.setup();
    mockCloud(true, { ...detail, printer: { ...kobra, busy: false } }, null);
    renderWorkbench();
    await screen.findByText(t.printer.workbench.task.idleTitle);
    await user.click(screen.getByRole("tab", { name: t.printer.workbench.tabs.brix }));
    await user.click(screen.getByRole("button", { name: "Qual secagem recomenda?" }));
    const actionBtn = await screen.findByRole("button", { name: "Secar a 45°C por 6h" });
    await user.click(actionBtn);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("cloud_set_drying", {
        printerId: 42,
        boxId: 0,
        active: true,
        targetTemp: 45,
        durationMinutes: 360,
      }),
    );
  });

  it("allows axis jogs and home all when idle", async () => {
    const user = userEvent.setup();
    mockCloud(true, { ...detail, printer: { ...kobra, busy: false } }, null);
    renderWorkbench();
    await screen.findByText(t.printer.workbench.task.idleTitle);

    await user.click(screen.getByRole("tab", { name: t.printer.workbench.tabs.axis }));
    await user.click(screen.getByRole("button", { name: "+X" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("cloud_move_axis", {
        printerId: 42,
        axis: "x",
        direction: "positive",
        distanceMm: 10,
      }),
    );

    await user.click(screen.getByRole("button", { name: t.printer.workbench.axis.homeAll }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("cloud_move_axis", {
        printerId: 42,
        axis: "xy",
        direction: "home",
        distanceMm: 0,
      });
      expect(invokeMock).toHaveBeenCalledWith("cloud_move_axis", {
        printerId: 42,
        axis: "z",
        direction: "home",
        distanceMm: 0,
      });
    });
  });

  it("connects to the camera on demand with encryption config", async () => {
    const user = userEvent.setup();
    mockCloud(true);
    renderWorkbench();
    await screen.findByText("suporte-vaso");

    await user.click(screen.getByRole("button", { name: t.printer.workbench.camera.start }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("cloud_open_camera", { printerId: 42 });
      expect(setEncryptionConfigMock).toHaveBeenCalledWith("aes-256-gcm2", "enc-key", expect.any(Uint8Array));
      expect(joinMock).toHaveBeenCalledWith("app-1", "ch-1", "tok-1", 7);
    });
  });

  it("mounts interactive 3D spool mode while holding Shift and hovering", async () => {
    const user = userEvent.setup();
    mockCloud(true);
    renderWorkbench();
    await screen.findByText("suporte-vaso");

    await user.click(screen.getByRole("tab", { name: t.printer.workbench.tabs.ace }));
    const spoolEl = document.querySelector("[data-spool-style]") as HTMLElement;
    expect(spoolEl).not.toBeNull();
    expect(spoolEl).not.toHaveAttribute("data-interactive-3d");

    fireEvent.keyDown(window, { key: "Shift" });
    fireEvent.pointerEnter(spoolEl);
    await waitFor(() => expect(spoolEl).toHaveAttribute("data-interactive-3d", "true"));

    fireEvent.keyUp(window, { key: "Shift" });
    await waitFor(() => expect(spoolEl).not.toHaveAttribute("data-interactive-3d"));
  });

  it("keeps the camera stage plain and searches sub-features as sub-tabs", async () => {
    const user = userEvent.setup();
    mockCloud(true);
    renderWorkbench();
    await screen.findByText("suporte-vaso");

    // With the camera closed the stage only offers to open it; no product photo.
    expect(screen.queryByRole("img", { name: "Foto da Anycubic Kobra 4" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: t.printer.workbench.camera.start })).toBeInTheDocument();

    const search = screen.getByRole("searchbox", { name: t.printer.workbench.searchPlaceholder });
    await user.type(search, "espaguete");
    const aiSub = await screen.findByRole("button", { name: t.printer.workbench.subFeatures.ai });
    expect(screen.getByRole("tab", { name: t.printer.workbench.tabs.settings })).toBeInTheDocument();
    await user.click(aiSub);
    expect(screen.getByRole("tab", { name: t.printer.workbench.tabs.settings })).toHaveAttribute("data-state", "active");

    await user.click(screen.getByRole("button", { name: t.printer.workbench.clearSearch }));
    await user.type(search, "secagem");
    const drySub = await screen.findByRole("button", { name: t.printer.workbench.subFeatures.drying });
    await user.click(drySub);
    expect(screen.getByRole("tab", { name: t.printer.workbench.tabs.ace })).toHaveAttribute("data-state", "active");
  });

  it("sends projectId null when toggling light while idle after a finished job", async () => {
    const user = userEvent.setup();
    const finishedJob = { ...activeJob, projectId: 77, state: "finished", progress: 100 };
    mockCloud(true, { ...detail, printer: { ...kobra, busy: false } }, finishedJob);
    renderWorkbench();
    await screen.findByText(t.printer.workbench.task.idleTitle);

    await user.click(screen.getByRole("button", { name: t.printer.workbench.lightOn }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("cloud_set_light", {
        printerId: 42,
        projectId: null,
        on: true,
        lightType: null,
        brightness: 100,
      }),
    );
  });

  it("asks for confirmation in a modal before stopping an active print", async () => {
    const user = userEvent.setup();
    mockCloud(true);
    renderWorkbench();
    await screen.findByText("suporte-vaso");

    await user.click(screen.getByRole("button", { name: t.printer.stop }));
    expect(await screen.findByText(t.warnings.stopPrintTitle)).toBeInTheDocument();

    // Cancel keeps printing and does not call cloud_control stop.
    await user.click(screen.getByRole("button", { name: t.printer.keep }));
    await waitFor(() => expect(screen.queryByText(t.warnings.stopPrintTitle)).not.toBeInTheDocument());
    expect(invokeMock).not.toHaveBeenCalledWith("cloud_control", {
      printerId: 42,
      projectId: 99,
      control: "stop",
    });

    // Confirm sends the stop command.
    await user.click(screen.getByRole("button", { name: t.printer.stop }));
    await user.click(await screen.findByRole("button", { name: t.warnings.stopPrintConfirm }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("cloud_control", {
        printerId: 42,
        projectId: 99,
        control: "stop",
      }),
    );
  });
});
