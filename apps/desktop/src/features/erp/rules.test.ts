import { describe, expect, it } from "vitest";
import { loadedSlots } from "../printer/mapping";
import { approvalNow, feed, follow, isNamedFor, needsPerson, printName, report, surelyNot, PERSON_LASTS_MS, SHOWS_UP_MS } from "./rules";
import { job, onPrinter, printer, shared, view } from "./testing";

const T = 1_000_000;

describe("the name on the printer", () => {
  it("is short, readable and tells two equal pieces apart", () => {
    const a = job({}, { title: "Troféu de futebol: edição/especial 2027 com nome" });
    const b = job({}, { title: a.dispatch.title, job_id: "99aa00bb" });
    expect(printName(a.dispatch)).toBe("Troféu de futebol edição 5b0c1e");
    expect(printName(a.dispatch)).not.toBe(printName(b.dispatch));
    expect(isNamedFor(`${printName(a.dispatch)}.gcode`, a.dispatch.job_id)).toBe(true);
    expect(isNamedFor(`${printName(a.dispatch)}.gcode`, b.dispatch.job_id)).toBe(false);
  });

  it("survives a title with no letters", () => {
    expect(printName(job({}, { title: "///" }).dispatch)).toBe("5b0c1e");
  });
});

describe("the word about the empty bed", () => {
  it("expires, and then someone has to look again", () => {
    expect(approvalNow(job(), T + PERSON_LASTS_MS)).toBe("person");
    expect(approvalNow(job(), T + PERSON_LASTS_MS + 1)).toBe("ask");
    expect(needsPerson(job(), view(), T)).toBe(false);
    expect(needsPerson(job(), view(), T + PERSON_LASTS_MS + 1)).toBe(true);
  });
});

describe("following a print", () => {
  const ordered = job({ starting: true, jobBefore: 7 });
  const plan = { seconds: 3600, filaments: [{ filament_id: "gold", grams: 98 }] };
  const running = job({ state: "printing", printerJob: 8, plan });

  it("knows its own by name, never the one before it", () => {
    expect(follow(ordered, onPrinter(), undefined, T)).toEqual({ do: "seen", printerJob: 8 });
    expect(follow(ordered, onPrinter({ projectId: 7 }), undefined, T)).toBeNull();
    expect(follow(ordered, onPrinter({ name: "Other 99aa00.gcode" }), undefined, T)).toBeNull();
  });

  it("asks a person when the printer never shows it, and still sees it later", () => {
    const late = T + SHOWS_UP_MS + 1;
    expect(follow(ordered, null, undefined, late)).toEqual({ do: "advance", change: { state: "unsure" } });
    const unsure = { ...ordered, state: "unsure" as const };
    expect(follow(unsure, null, undefined, late)).toBeNull();
    expect(follow(unsure, onPrinter(), undefined, late)).toEqual({ do: "seen", printerJob: 8 });
  });

  it("does nothing with a job that was never ordered", () => {
    expect(follow(job(), onPrinter(), undefined, T)).toBeNull();
  });

  it("tells pauses, the end and how much was used", () => {
    expect(follow(running, onPrinter(), 40, T)).toBeNull();
    expect(follow(running, onPrinter({ state: "paused" }), 40, T)).toMatchObject({ change: { state: "paused" } });
    expect(follow(running, onPrinter({ state: "finished", elapsedMinutes: 70 }), 100, T)).toEqual({ do: "advance", change: { state: "done", filaments: plan.filaments, seconds: 4200 } });
    expect(follow(running, onPrinter({ state: "cancelled", progress: 0 }), 40, T)).toMatchObject({ change: { state: "failed", reason: "person", used_pct: 40 } });
    expect(follow(running, onPrinter({ state: "cancelled", reason: "clog" }), 40, T)).toMatchObject({ change: { state: "failed", reason: "printer_error", note: "clog" } });
  });

  it("does not guess when another print took its place", () => {
    const other = onPrinter({ projectId: 9, name: "Other" });
    expect(follow(running, other, 50, T)).toMatchObject({ change: { state: "unsure" } });
    expect(follow(running, other, 99, T)).toMatchObject({ change: { state: "done" } });
    expect(follow({ ...running, state: "unsure" }, other, undefined, T)).toBeNull();
  });
});

describe("which slot feeds what", () => {
  const all = () => true;
  const gold = job().dispatch.filaments;
  const run = (wanted = gold, used = [{ filament: 0, grams: 100 }], plate = { materials: ["PETG"], colors: ["#000000"] }, slots: [string, [number, number, number]][] = [["PETG", [20, 20, 20]], ["PETG", [205, 170, 60]]]) =>
    feed(wanted, used, plate, loadedSlots(printer(slots)), all);

  it("gives a one-color part the color of the order", () => {
    expect(run()).toMatchObject({ ok: true, mapping: [{ filament: 0, slot: 1 }] });
  });

  it("does not take another material or a color that is only close", () => {
    expect(run(gold, undefined, undefined, [["PLA", [212, 175, 55]], ["PETG", [255, 220, 120]]])).toMatchObject({ ok: false, why: "missing", what: { material: "PETG", name: "Gold" } });
    expect(run([{ ...gold[0]!, material: "PLA" }])).toEqual({ ok: false, why: "material" });
  });

  it("needs every color of the order in the print", () => {
    const white = { filament_id: "w", material: "PETG", color_name: "White", color_hex: "#ffffff", grams: 10 };
    const two = { materials: ["PETG", "PETG"], colors: ["#d4af37", "#ffffff"] };
    const used = [
      { filament: 0, grams: 90 },
      { filament: 1, grams: 10 },
    ];
    const loaded: [string, [number, number, number]][] = [["PETG", [255, 255, 255]], ["PETG", [212, 175, 55]], ["PETG", [255, 0, 0]]];
    expect(run([gold[0]!, white], used, two, loaded)).toMatchObject({ ok: true, mapping: [{ slot: 1 }, { slot: 0 }] });
    expect(run([gold[0]!, { ...white, color_name: "Red", color_hex: "#ff0000" }], used, two, loaded)).toMatchObject({ ok: false, why: "missing", what: { name: "Red" } });
  });
});

describe("what the ERP sees", () => {
  it("is offline without a recent reading", () => {
    expect(report(shared, null, [])).toMatchObject({ state: "offline", slots: [] });
    expect(report(shared, { detail: printer([], { online: false }), job: null, proven: true }, [])).toMatchObject({ state: "offline", camera_ready: false });
  });

  it("names the job only when it is the one on the printer", () => {
    const seen = { detail: printer(), job: onPrinter(), proven: false };
    const mine = job({ state: "printing", printerJob: 8 });
    expect(report(shared, seen, [mine])).toMatchObject({ state: "printing", job_id: mine.dispatch.job_id, progress_pct: 40, eta_seconds: 1800, slots: [{ slot: 1, color_hex: "#d4af37" }] });
    expect(report(shared, seen, [{ ...mine, printerJob: 5 }])).not.toHaveProperty("job_id");
    expect(report(shared, { ...seen, job: onPrinter({ state: "finished" }) }, [mine])).toMatchObject({ state: "idle" });
  });
});

it("only a clear no means that the print did not begin", () => {
  expect(surelyNot({ code: "cloudInvalid", detail: "busy" })).toBe(true);
  expect(surelyNot({ code: "bambuSlot", detail: "" })).toBe(true);
  for (const code of ["cloudNetwork", "cloudParse", "bambuOffline", "bambuUnconfirmed", "unknown"]) expect(surelyNot({ code, detail: "" })).toBe(false);
});
