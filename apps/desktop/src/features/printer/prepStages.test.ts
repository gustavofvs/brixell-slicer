import { beforeEach, describe, expect, it } from "vitest";
import type { CloudJob, PrinterDetail, Temperatures } from "./cloudApi";
import { resetPrepTracking, settleJob, trackPrep } from "./prepStages";

const T0 = 1_000_000;

function detail(temps: Partial<Temperatures> = {}, busy = true): PrinterDetail {
  return {
    printer: { id: 42, name: "Kobra", model: "Anycubic Kobra 4", online: true, busy },
    temperatures: { nozzle: 30, targetNozzle: 0, bed: 25, targetBed: 0, nozzleLimit: null, bedLimit: null, ...temps },
  } as PrinterDetail;
}

function job(statusCode: number, state: CloudJob["state"], extra: Partial<CloudJob> = {}): CloudJob {
  return {
    projectId: 9,
    printerId: 42,
    name: "Cone",
    state,
    statusCode,
    progress: 0,
    currentLayer: 0,
    targetNozzleTemp: null,
    targetBedTemp: null,
    ...extra,
  } as CloudJob;
}

/** One reading, settled and tracked like the screens do. */
const read = (j: CloudJob | null, d: PrinterDetail, seconds: number) => trackPrep(settleJob(j, d), d, T0 + seconds * 1000);

/** Heats for 30 s, probes for 60 s, purges for 20 s, prints. */
function wholeRun(from: number, projectId: number) {
  const j = (code: number, state: CloudJob["state"] = "preparing", extra: Partial<CloudJob> = {}) => job(code, state, { projectId, ...extra });
  read(null, detail({}, false), from);
  for (let s = 10; s < 40; s += 10) read(j(6), detail({ nozzle: 30 + s, targetNozzle: 140, bed: 60, targetBed: 60 }), from + s);
  for (let s = 40; s < 100; s += 10) read(j(9), detail({ nozzle: 140, targetNozzle: 140, bed: 60, targetBed: 60 }), from + s);
  for (let s = 100; s < 120; s += 10) read(j(6), detail({ nozzle: 200, targetNozzle: 220, bed: 60, targetBed: 60 }), from + s);
  read(j(1, "printing", { currentLayer: 1, progress: 1 }), detail({ nozzle: 220, targetNozzle: 220 }), from + 120);
}

describe("prepStages", () => {
  beforeEach(() => {
    localStorage.clear();
    resetPrepTracking();
  });

  it("reads a code without a public meaning as preparing while the printer is busy", () => {
    expect(settleJob(job(27, "unknown"), detail())?.state).toBe("preparing");
    expect(settleJob(job(26, "unknown", { currentLayer: 12, progress: 30 }), detail())?.state).toBe("printing");
    expect(settleJob(job(27, "unknown"), detail({}, false))?.state).toBe("unknown");
    expect(settleJob(job(2, "finished"), detail())?.state).toBe("finished");
  });

  it("does not call it printing before the first layer", () => {
    expect(settleJob(job(1, "printing"), detail({ targetNozzle: 140 }))?.state).toBe("preparing");
    expect(settleJob(job(1, "printing"), detail({ targetNozzle: 220 }))?.state).toBe("preparing");
    expect(settleJob(job(1, "printing", { currentLayer: 1 }), detail({ targetNozzle: 220 }))?.state).toBe("printing");
    expect(settleJob(job(1, "printing", { currentLayer: null }), detail({ targetNozzle: 220 }))?.state).toBe("printing");
    expect(settleJob(job(1, "printing", { currentLayer: 3 }), detail({ targetNozzle: 140 }))?.state).toBe("printing");
  });

  it("finds levelling from the temperatures of the reported screen (141/140 nozzle, 60 bed)", () => {
    const view = read(job(27, "unknown"), detail({ nozzle: 141, targetNozzle: 140, bed: 60, targetBed: null }), 0);
    expect(view).toMatchObject({ stage: "levelling", inferred: true, statusCode: 27, stageLeft: null, totalLeft: null });
  });

  it("walks through the stages, the second heating being the nozzle", () => {
    const hot = { nozzle: 140, targetNozzle: 140, bed: 60, targetBed: 60 };
    expect(read(job(4, "preparing"), detail(), 0)?.stage).toBe("downloading");
    expect(read(job(5, "preparing"), detail(), 5)?.stage).toBe("checking");
    expect(read(job(6, "preparing"), detail({ ...hot, nozzle: 60 }), 10)?.stage).toBe("heating");
    expect(read(job(27, "unknown"), detail(hot), 15)?.stage).toBe("levelling");
    expect(read(job(27, "unknown"), detail({ ...hot, nozzle: 132 }), 20)?.stage).toBe("levelling");
    expect(read(job(6, "preparing"), detail({ ...hot, nozzle: 150, targetNozzle: 220 }), 25)?.stage).toBe("nozzle");
  });

  it("estimates heating from how fast it is warming", () => {
    read(job(6, "preparing"), detail({ nozzle: 140, targetNozzle: 140, bed: 30, targetBed: 60 }), 0);
    const view = read(job(6, "preparing"), detail({ nozzle: 140, targetNozzle: 140, bed: 40, targetBed: 60 }), 10);
    expect(view?.stageLeft).toBeCloseTo(20);
  });

  it("learns the times of a watched run and uses them on the next one", () => {
    wholeRun(0, 1);
    read(null, detail({}, false), 1000);
    const start = read(job(9, "preparing", { projectId: 2 }), detail({ nozzle: 140, targetNozzle: 140 }), 1010);
    expect(start).toMatchObject({ stageLeft: 60, totalLeft: 110 });
    const later = read(job(9, "preparing", { projectId: 2 }), detail({ nozzle: 140, targetNozzle: 140 }), 1025);
    expect(later).toMatchObject({ stageLeft: 45, totalLeft: 95 });
  });

  it("does not learn or promise a time when the app opened in the middle", () => {
    const hot = detail({ nozzle: 140, targetNozzle: 140 });
    read(job(9, "preparing", { projectId: 1 }), hot, 0);
    read(job(1, "printing", { projectId: 1, currentLayer: 1 }), detail({ targetNozzle: 220 }), 10);
    read(null, detail({}, false), 20);
    expect(read(job(9, "preparing", { projectId: 2 }), hot, 30)).toMatchObject({ stageLeft: null, totalLeft: null });

    wholeRun(100, 3);
    resetPrepTracking();
    expect(read(job(9, "preparing", { projectId: 4 }), hot, 5000)).toMatchObject({ stageLeft: null, totalLeft: null });
  });

  it("does not learn from a cancelled preparation", () => {
    read(null, detail({}, false), 0);
    read(job(9, "preparing"), detail({ targetNozzle: 140 }), 10);
    read(job(3, "cancelled"), detail({}, false), 20);
    expect(read(job(9, "preparing", { projectId: 10 }), detail({ targetNozzle: 140 }), 30)?.stageLeft).toBeNull();
  });
});
