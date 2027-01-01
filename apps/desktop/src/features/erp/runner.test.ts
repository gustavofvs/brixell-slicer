import { beforeEach, describe, expect, it, vi } from "vitest";
import { erpNow, forgetErp, type ErpJob } from "./api";
import { ErpRunner, shareable } from "./runner";
import { job, onPrinter, printer, shared, view } from "./testing";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: (...a: unknown[]) => invokeMock(...a), Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
const release = vi.fn();
const prepareMock = vi.fn();
vi.mock("./prepare", () => ({ prepare: (...a: unknown[]) => prepareMock(...a) }));

const ID = job().dispatch.job_id;
let now = 1_000_000;

/** The Rust side in short: the journal's rules, and a printer that does what it is told. */
function world(first: ErpJob, next: { detail?: ReturnType<typeof printer>; send?: () => void; proven?: boolean } = {}) {
  let held = first;
  const w = {
    detail: next.detail ?? printer(),
    on: null as ReturnType<typeof onPrinter> | null,
    sent: [] as Record<string, unknown>[],
    states: [] as string[],
    reported: [] as { state: string }[],
    get job() {
      return held;
    },
    set job(j: ErpJob) {
      held = j;
      forgetErp({ ...erpNow(), jobs: [held] });
    },
  };
  invokeMock.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
    switch (cmd) {
      case "erp_jobs":
        return [held];
      case "erp_advance": {
        const change = args.change as { state: ErpJob["state"]; reason?: ErpJob["reason"]; note?: string };
        if (["done", "failed", "refused"].includes(held.state) || change.state === held.state) return false;
        w.states.push(change.reason ? `${change.state}:${change.reason}` : change.state);
        held = { ...held, state: change.state, reason: change.reason ?? null, note: change.note ?? null, changedAt: now };
        return true;
      }
      case "erp_starting":
        if (held.starting || held.state === "refused") throw { code: "erpNotWaiting", detail: "" };
        held = { ...held, starting: true, jobBefore: args.jobBefore as never, plan: args.plan as never, changedAt: now };
        return null;
      case "erp_not_started":
        held = { ...held, starting: false };
        return null;
      case "erp_seen":
        held = { ...held, printerJob: args.printerJob as never, state: "printing", starting: false };
        w.states.push("printing");
        return null;
      case "erp_report":
        w.reported = args.printers as never;
        return null;
      case "cloud_printer_detail":
        return w.detail;
      case "cloud_job":
        return w.on;
      case "cloud_send_print":
        w.sent.push(args.args as never);
        next.send?.();
        return "1";
      case "bed_calibration":
        return { proven: next.proven ?? false };
      default:
        return null;
    }
  });
  forgetErp({ view: view(), jobs: [held] });
  return w;
}

const settle = () => new Promise((r) => setTimeout(r, 20));
const checkBed = vi.fn(async () => "clear" as "clear" | "occupied" | "uncertain");

async function turns(runner: ErpRunner, n = 1, step = 10_000) {
  for (let i = 0; i < n; i++) {
    await runner.tick();
    await settle();
    now += step;
  }
}

beforeEach(() => {
  now = 1_000_000;
  invokeMock.mockReset();
  release.mockReset();
  checkBed.mockReset().mockResolvedValue("clear");
  localStorage.clear();
  prepareMock.mockReset().mockImplementation(async (_d: unknown, _p: unknown, slicing: () => Promise<void>) => {
    await slicing();
    return {
      result: { gcodePath: "/tmp/a.gcode", summary: { printSeconds: 3600, gramsPerFilament: [98], changes: [], fileLayers: 80 } },
      machine: { name: "Anycubic Kobra 4 0.4 nozzle", model: "Anycubic Kobra 4" },
      materials: ["Anycubic PETG @Kobra 4"],
      colors: ["#000000"],
      pauses: [],
      names: ["trophy"],
      knownModels: [],
      release,
    };
  });
});

const make = () => new ErpRunner({ checkBed }, () => now);

describe("a print nobody has to touch", () => {
  it("goes from the order to the end, once", async () => {
    const w = world(job());
    const r = make();
    await turns(r, 2);
    expect(w.sent).toEqual([expect.objectContaining({ printerId: 42, fileName: "Soccer trophy 5b0c1e", bed: "person", mapping: [expect.objectContaining({ filament: 0, slot: 0 })] })]);
    expect(release).toHaveBeenCalledOnce();
    w.on = onPrinter();
    await turns(r, 2);
    expect(erpNow().progress[ID]).toBe(40);
    expect(w.reported[0]).toMatchObject({ state: "printing", job_id: ID });
    w.on = onPrinter({ state: "finished", progress: 100 });
    await turns(r, 4);
    expect(w.states).toEqual(["downloading", "slicing", "printing", "done"]);
    expect(w.sent).toHaveLength(1);
  });

  it("writes the order down before it goes out", async () => {
    world(job());
    await turns(make());
    const order = invokeMock.mock.calls.map(([c]) => c as string);
    expect(order.indexOf("erp_starting")).toBeGreaterThan(-1);
    expect(order.indexOf("erp_starting")).toBeLessThan(order.indexOf("cloud_send_print"));
  });

  it("sends nothing when the journal cannot be written or the ERP gave up", async () => {
    const w = world(job());
    const real = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, args: never) => {
      if (cmd === "erp_starting") throw { code: "erpDisk", detail: "full" };
      return real(cmd, args);
    });
    await turns(make());
    expect(w.sent).toEqual([]);
  });

  it("after a lost answer it waits for the printer, then asks, and never sends again", async () => {
    const w = world(job(), {
      send: () => {
        throw { code: "cloudNetwork", detail: "" };
      },
    });
    const r = make();
    await turns(r, 25);
    expect(w.sent).toHaveLength(1);
    expect(w.job.state).toBe("unsure");
    w.on = onPrinter();
    await turns(r, 2);
    expect(w.job.state).toBe("printing");
  });

  it("gives it back when the printer refuses for certain", async () => {
    const w = world(job(), {
      send: () => {
        throw { code: "cloudInvalid", detail: "busy" };
      },
    });
    await turns(make(), 3);
    expect(w.job).toMatchObject({ state: "refused", reason: "printer_busy", starting: false });
    expect(w.sent).toHaveLength(1);
  });

  it("goes on after the app was closed in the middle", async () => {
    const before = world(job({ state: "slicing" }));
    await turns(make());
    expect(before.sent).toHaveLength(1);
    const ordered = world(job({ state: "slicing", starting: true, jobBefore: 7 }));
    ordered.on = onPrinter();
    now += 1;
    await turns(make(), 2);
    expect(ordered.sent).toEqual([]);
    expect(ordered.job).toMatchObject({ state: "printing", printerJob: 8 });
  });
});

describe("what stops it", () => {
  const ends = async (w: ReturnType<typeof world>, reason: string, n = 1) => {
    await turns(make(), n);
    expect(w.sent).toEqual([]);
    expect(w.job).toMatchObject({ state: "refused", reason });
  };

  it("a wrong color, a nearly empty spool, another print", async () => {
    await ends(world(job(), { detail: printer([["PETG", [255, 255, 255]]]) }), "no_filament");
    localStorage.setItem("brixell.printer.spools.v1.42", JSON.stringify({ "0": { remainingGrams: 50 } }));
    await ends(world(job()), "not_enough");
    await ends(world(job(), { detail: printer(undefined, { busy: true }) }), "printer_busy");
  });

  it("a printer that stays off, but not one that blinks", async () => {
    const w = world(job(), { detail: printer(undefined, { online: false }) });
    const r = make();
    await turns(r, 3);
    expect(w.job.state).toBe("accepted");
    await turns(r, 12);
    expect(w.job).toMatchObject({ state: "refused", reason: "printer_offline" });
  });

  it("a project that cannot be used", async () => {
    prepareMock.mockRejectedValue({ code: "erpNotProject", detail: "" });
    await ends(world(job()), "file_broken");
  });

  it("but not the internet: that is tried again", async () => {
    prepareMock.mockRejectedValueOnce({ code: "erpNetwork", detail: "" });
    const w = world(job());
    const r = make();
    await turns(r, 2);
    expect(w.sent).toEqual([]);
    await turns(r, 3);
    expect(w.sent).toHaveLength(1);
  });

  it("a word about the bed that is too old waits for someone", async () => {
    const w = world(job({ receivedAt: now - 60 * 60_000 }));
    await turns(make(), 3);
    expect(w.sent).toEqual([]);
    expect(w.job.state).toBe("accepted");
  });
});

describe("with the camera", () => {
  const camera = () => job({}, { approval: "camera" });

  it("prints only when it is sure", async () => {
    const w = world(camera(), { proven: true });
    await turns(make());
    expect(w.sent).toEqual([expect.objectContaining({ bed: "unattended" })]);
    checkBed.mockResolvedValue("uncertain");
    const unsure = world(camera(), { proven: true });
    await turns(make());
    expect(unsure.sent).toEqual([]);
    expect(unsure.job).toMatchObject({ state: "refused", reason: "bed_uncertain" });
  });

  it("does not trust one that never found a part", async () => {
    const w = world(camera());
    await turns(make());
    expect(checkBed).not.toHaveBeenCalled();
    expect(w.job).toMatchObject({ reason: "bed_uncertain" });
  });
});

describe("buttons pressed in the ERP", () => {
  it("act only on the print they were meant for", async () => {
    const w = world(job({ state: "printing", printerJob: 8 }));
    w.on = onPrinter();
    const r = make();
    await r.command({ printer_id: shared.key, action: "pause", job_id: "another" });
    expect(invokeMock).not.toHaveBeenCalledWith("cloud_control", expect.anything());
    await r.command({ printer_id: shared.key, action: "pause", job_id: ID });
    expect(invokeMock).toHaveBeenCalledWith("cloud_control", { printerId: 42, projectId: 8, control: "pause" });
  });
});

it("turned off, it still follows what is on a printer but takes nothing new", async () => {
  const w = world(job({ state: "printing", printerJob: 8 }));
  forgetErp({ view: view({ on: false }), jobs: [w.job] });
  w.on = onPrinter({ state: "finished", progress: 100 });
  await turns(make());
  expect(w.job.state).toBe("done");
  const fresh = world(job());
  forgetErp({ view: view({ on: false }), jobs: [fresh.job] });
  await turns(make(), 2);
  expect(fresh.sent).toEqual([]);
});

it("knows a Bambu by its serial number, which is the same on every computer", async () => {
  const detail = printer();
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === "cloud_printers") return [];
    if (cmd === "bambu_printers") return [{ ...detail.printer, id: -1, model: "Bambu Lab A1" }];
    if (cmd === "bambu_printer_detail") return { ...detail, device: { ...detail.device, serial: "00M1" } };
    return null;
  });
  expect(await shareable()).toMatchObject([{ id: -1, key: "bambu-00M1", driver: "bambu_lan" }]);
});
