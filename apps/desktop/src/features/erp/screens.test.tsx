import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { BrixellAccountProvider } from "../accounts/BrixellAccount";
import { SlicerProvider } from "../slicer/SlicerContext";
import { testSetup } from "../slicer/ui/fixtures";
import { ShellContext, type Shell } from "../slicer/ui/ShellContext";
import { erpNow, forgetErp, type ErpJob, type ErpView } from "./api";
import { ErpSettings } from "./ErpSettings";
import { ErpWorker } from "./ErpWorker";
import { JobsButton } from "./JobsButton";
import { JobsScreen } from "./JobsScreen";
import { job, printer, shared, view } from "./testing";

type Answer = (args: Record<string, unknown>) => unknown;
const calls = vi.fn();
let answers: Record<string, Answer> = {};

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
    calls(cmd, args);
    return answers[cmd]?.(args);
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
const prepareMock = vi.fn();
vi.mock("./prepare", () => ({ prepare: (...a: unknown[]) => prepareMock(...a) }));

const shell = { openSettings: vi.fn(), prefetchView: vi.fn() } as unknown as Shell;
let jobs: ErpJob[] = [];
let now: ErpView = view();
const wait = (next: Partial<ErpJob> = {}, dispatch: Partial<ErpJob["dispatch"]> = {}) => job({ receivedAt: Date.now(), ...next }, { approval: "ask", ...dispatch });

beforeEach(() => {
  calls.mockReset();
  localStorage.clear();
  jobs = [];
  now = view();
  prepareMock.mockReset();
  answers = {
    printer_setup: () => testSetup,
    account_status: () => ({ available: true, signedIn: true, username: "maria", role: "user" }),
    erp_status: () => now,
    erp_jobs: () => jobs,
    cloud_status: () => ({ signedIn: true, user: { id: 1, email: "", nickname: "Maria" } }),
    cloud_printers: () => [printer().printer],
    cloud_printer_detail: () => printer(),
    cloud_job: () => null,
    bambu_printers: () => [],
    bed_calibration: () => null,
  };
});

function show(ui: React.ReactNode) {
  forgetErp({ view: now, jobs });
  return render(
    <TooltipProvider>
      <BrixellAccountProvider>
        <SlicerProvider>
          <ShellContext.Provider value={shell}>{ui}</ShellContext.Provider>
        </SlicerProvider>
      </BrixellAccountProvider>
    </TooltipProvider>,
  );
}

describe("the jobs", () => {
  it("says what to do when there is nothing", () => {
    now = view({ on: false, status: { kind: "off" } });
    const off = show(<JobsScreen />);
    expect(screen.getByText(t.erp.empty.offTitle)).toBeInTheDocument();
    off.unmount();
    now = view({ printers: [] });
    show(<JobsScreen />);
    expect(screen.getByText(t.erp.empty.noPrinters)).toBeInTheDocument();
  });

  it("shows what the piece needs and who asked for it", () => {
    jobs = [wait({}, { label: "Name: João", order: "2501A", details: [{ label: "Nome", value: "João Pedro" }], due_at: "2020-01-01T12:00:00Z", seconds: 7200 })];
    show(<JobsScreen />);
    const card = within(screen.getByRole("article", { name: "Soccer trophy" }));
    expect(card.getByText("João Pedro")).toBeInTheDocument();
    expect(card.getByText("PETG Gold")).toBeInTheDocument();
    expect(card.getByText("100 g")).toBeInTheDocument();
    expect(card.getByText(t.erp.job.order("2501A"))).toBeInTheDocument();
    expect(card.getByText(new RegExp(t.erp.job.late("").trim()))).toBeInTheDocument();
  });

  it("refuses with a reason the ERP understands", async () => {
    jobs = [wait()];
    show(<JobsScreen />);
    await userEvent.click(screen.getByRole("button", { name: t.erp.job.refuse }));
    await userEvent.click(await screen.findByRole("menuitem", { name: t.erp.job.whyFilament }));
    expect(calls).toHaveBeenCalledWith("erp_advance", { id: jobs[0]!.dispatch.job_id, change: { state: "refused", reason: "no_filament" } });
  });

  it("asks what happened when nobody knows, and never offers to print", async () => {
    const plan = { seconds: 60, filaments: [{ filament_id: "gold", grams: 98 }] };
    jobs = [wait({ state: "unsure", starting: true, plan })];
    show(<JobsScreen />);
    expect(screen.queryByRole("button", { name: t.erp.job.print })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: t.erp.job.printed }));
    expect(calls).toHaveBeenCalledWith("erp_advance", { id: jobs[0]!.dispatch.job_id, change: { state: "done", filaments: plan.filaments, seconds: 60 } });
  });

  it("does not print on a printer that was taken off", () => {
    jobs = [wait({}, { printer_id: "anycubic-7" })];
    show(<JobsScreen />);
    expect(screen.getByRole("button", { name: t.erp.job.print })).toBeDisabled();
    expect(screen.getByText(t.erp.notes.notShared)).toBeInTheDocument();
  });

  it("counts the ones that wait in the title bar, and hides without an ERP", () => {
    jobs = [wait(), wait({ state: "done" }, { job_id: "b" }), wait({ state: "unsure" }, { job_id: "c" })];
    const bar = show(<JobsButton tight />);
    expect(screen.getByRole("button", { name: t.erp.open(2) })).toBeInTheDocument();
    bar.unmount();
    jobs = [];
    now = view({ on: false });
    show(<JobsButton tight={false} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("printing with a click", () => {
  const release = vi.fn();
  beforeEach(() => {
    release.mockReset();
    prepareMock.mockImplementation(async () => ({
      result: { gcodePath: "/tmp/a.gcode", summary: { printSeconds: 3600, gramsPerFilament: [98], changes: [], fileLayers: 80 } },
      machine: { name: "Anycubic Kobra 4 0.4 nozzle", model: "Anycubic Kobra 4" },
      materials: ["Anycubic PETG @Kobra 4"],
      colors: ["#000000"],
      pauses: [],
      names: ["trophy"],
      knownModels: ["Anycubic Kobra 4"],
      release,
    }));
  });
  const both = (
    <>
      <JobsScreen />
      <ErpWorker />
    </>
  );
  const pressPrint = async () => {
    await userEvent.click(screen.getByRole("button", { name: t.erp.job.print }));
    const go = await waitFor(() => {
      const b = within(screen.getByRole("dialog")).getByRole("button", { name: t.printer.sendNow });
      expect(b).toBeEnabled();
      return b;
    });
    await userEvent.click(go);
  };

  it("writes it down, sends it with the name of the job, and lets go of the parts", async () => {
    jobs = [wait()];
    show(both);
    await pressPrint();
    await waitFor(() => expect(calls).toHaveBeenCalledWith("cloud_send_print", expect.objectContaining({ args: expect.objectContaining({ printerId: shared.id, fileName: "Soccer trophy 5b0c1e", bed: "person" }) })));
    const order = calls.mock.calls.map(([c]) => c as string);
    expect(order.indexOf("erp_starting")).toBeLessThan(order.indexOf("cloud_send_print"));
    expect(release).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(release).toHaveBeenCalledOnce());
    expect(erpNow().printing).toBeNull();
  });

  it("does not send when it cannot be written down", async () => {
    jobs = [wait()];
    answers.erp_starting = () => {
      throw { code: "erpDisk", detail: "" };
    };
    show(both);
    await pressPrint();
    expect(await screen.findByText(t.erp.errors.erpDisk)).toBeInTheDocument();
    expect(calls).not.toHaveBeenCalledWith("cloud_send_print", expect.anything());
  });

  it("never picks another color for an order by itself", async () => {
    jobs = [wait()];
    answers.cloud_printer_detail = () => printer([["PETG", [255, 255, 255]]]);
    show(both);
    await userEvent.click(screen.getByRole("button", { name: t.erp.job.print }));
    expect(await screen.findByText(t.erp.notes.missing("PETG", "Gold"))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: t.printer.sendNow })).toBeDisabled();
    // Whoever is there may know better.
    await userEvent.click(screen.getByRole("radio", { name: t.printer.slotN(1, "PETG") }));
    expect(screen.getByRole("button", { name: t.printer.sendNow })).toBeEnabled();
  });

  it("explains a project that cannot be used", async () => {
    prepareMock.mockRejectedValue({ code: "erpNotProject", detail: "" });
    jobs = [wait()];
    show(both);
    await userEvent.click(screen.getByRole("button", { name: t.erp.job.print }));
    expect(await screen.findByText(t.erp.errors.erpNotProject)).toBeInTheDocument();
  });

  it("does not open by itself", async () => {
    jobs = [wait()];
    show(both);
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("connecting", () => {
  beforeEach(() => {
    now = view({ on: false, address: null, company: null, printers: [], status: { kind: "off" } });
  });

  it("finds the company, warns about an open network and connects", async () => {
    answers.erp_companies = () => ({ address: "http://192.168.0.5:8080", open: true, companies: [{ id: "1", name: "Shop" }] });
    answers.erp_connect = () => {
      now = view({ printers: [] });
    };
    show(<ErpSettings />);
    await userEvent.type(screen.getByLabelText(t.erp.connect.address), "192.168.0.5:8080{Enter}");
    expect(await screen.findByText(t.erp.connect.openNetwork)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Shop" })).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: t.erp.connect.connect }));
    expect(calls).toHaveBeenCalledWith("erp_connect", { typed: "http://192.168.0.5:8080", company: { id: "1", name: "Shop" } });
    expect(await screen.findByText(t.erp.link.online("Shop"))).toBeInTheDocument();
  });

  it("says what is wrong with the address", async () => {
    answers.erp_companies = () => {
      throw { code: "erpNotSecure", detail: "" };
    };
    show(<ErpSettings />);
    await userEvent.type(screen.getByLabelText(t.erp.connect.address), "http://erp.example.com{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(t.erp.errors.erpNotSecure);
  });

  it("shares only the printers that are switched on, and can take off one that is gone", async () => {
    now = view({ printers: [{ ...shared, id: 9, key: "anycubic-9", name: "Old one" }] });
    show(<ErpSettings />);
    await userEvent.click(await screen.findByRole("switch", { name: "Kobra" }));
    expect(calls).toHaveBeenCalledWith("erp_set_printers", { printers: [expect.objectContaining({ key: "anycubic-9" }), expect.objectContaining({ key: "anycubic-42", driver: "anycubic_cloud" })] });
    await userEvent.click(screen.getByRole("switch", { name: "Old one" }));
    expect(calls).toHaveBeenLastCalledWith("erp_status", {});
    expect(calls).toHaveBeenCalledWith("erp_set_printers", { printers: [] });
  });
});
