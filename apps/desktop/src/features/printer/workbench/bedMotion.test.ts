import { describe, expect, it } from "vitest";
import { t } from "@/i18n/pt-BR";
import type { MoveAxis, MoveDirection } from "../cloudApi";
import { areaLabel, isPartlyClear, unseenPlaces, type BedReport } from "./bedApi";
import { changedBlocks, defaultPositions, FRAME_HEIGHT, FRAME_WIDTH, photographPlate, type MotionDeps } from "./bedMotion";
import { bedReportText } from "./bedText";

interface Order {
  axis: MoveAxis;
  direction: MoveDirection;
  distanceMm: number;
}

/** A printer whose moves take time and show in the picture. */
class FakePrinter {
  orders: Order[] = [];
  y = 0;
  z = 20;
  target = { y: 0, z: 20 };
  clock = 0;
  zMax = 260;
  ignores: (order: Order) => boolean = () => false;
  refuses: (order: Order) => boolean = () => false;
  liftVisible = true;
  /** Where the bed was at each burst. */
  shots: { position: number; round: number; y: number; pictures: number }[] = [];

  sleep = async (ms: number) => {
    this.clock += ms;
    const go = (from: number, to: number) => from + Math.sign(to - from) * Math.min(Math.abs(to - from), ms * 0.05);
    this.y = go(this.y, this.target.y);
    this.z = go(this.z, this.target.z);
  };

  move = async (axis: MoveAxis, direction: MoveDirection, distanceMm: number) => {
    const order = { axis, direction, distanceMm };
    this.orders.push(order);
    if (this.refuses(order)) throw new Error("refused");
    if (this.ignores(order)) return;
    if (axis === "xy") this.target.y = 0;
    if (axis === "y") this.target.y += distanceMm;
    if (axis === "z") this.target.z = Math.min(this.zMax, this.target.z + distanceMm);
  };

  capture = () => {
    const picture = new Uint8ClampedArray(FRAME_WIDTH * FRAME_HEIGHT * 4).fill(60);
    const paint = (x0: number, x1: number, y0: number, value: number) => {
      for (let y = Math.max(0, Math.round(y0)); y < Math.min(FRAME_HEIGHT, y0 + 40); y++) {
        picture.fill(value, (y * FRAME_WIDTH + x0) * 4, (y * FRAME_WIDTH + x1) * 4);
      }
    };
    paint(100, 500, 60 + this.y, 200);
    if (this.liftVisible) paint(520, 620, 300 - this.z, 230);
    return picture;
  };
}

function check(printer: FakePrinter, extra: Partial<MotionDeps> = {}) {
  return photographPlate({
    positions: [70, 120, 170, 220],
    rounds: 1,
    signal: new AbortController().signal,
    onStage: () => {},
    startCamera: async () => true,
    capture: printer.capture,
    lightOn: async () => {},
    move: printer.move,
    sleep: printer.sleep,
    onPictures: async (position, round, burst) => {
      printer.shots.push({ position, round, y: printer.y, pictures: burst.pixels.length / (burst.width * burst.height * 4) });
    },
    ...extra,
  });
}

describe("photographing the plate", () => {
  it("photographs every position with the bed standing there", async () => {
    const printer = new FakePrinter();
    expect(await check(printer, { rounds: 2 })).toEqual({ kind: "done" });
    expect(printer.shots).toEqual([0, 1].flatMap((round) => [70, 120, 170, 220].map((position) => ({ position, round, y: position, pictures: 5 }))));
  });

  it("goes up before anything else and never lowers or homes Z", async () => {
    const printer = new FakePrinter();
    await check(printer);
    expect(printer.orders[0]).toEqual({ axis: "z", direction: "positive", distanceMm: 50 });
    expect(printer.orders.filter((o) => o.axis === "z").every((o) => o.direction === "positive")).toBe(true);
    const firstBedMove = printer.orders.findIndex((o) => o.axis !== "z");
    expect(printer.orders.slice(firstBedMove).some((o) => o.axis === "z")).toBe(false);
  });

  it("keeps the bed still when the nozzle isn't seen going up", async () => {
    const printer = new FakePrinter();
    printer.ignores = (o) => o.axis === "z";
    expect(await check(printer)).toEqual({ kind: "liftNotSeen" });
    expect(printer.orders).toHaveLength(1);
  });

  it("asks the person when the camera can't see the nozzle", async () => {
    const no = new FakePrinter();
    no.liftVisible = false;
    expect(await check(no, { confirmLift: async () => false })).toEqual({ kind: "liftNotSeen" });
    expect(no.orders.every((o) => o.axis === "z")).toBe(true);

    const yes = new FakePrinter();
    yes.liftVisible = false;
    expect(await check(yes, { confirmLift: async () => true })).toEqual({ kind: "done" });
  });

  it("stops when the first lift is refused, but accepts the top of Z on the second", async () => {
    const stuck = new FakePrinter();
    stuck.refuses = (o) => o.axis === "z";
    expect((await check(stuck)).kind).toBe("failed");
    expect(stuck.orders).toHaveLength(1);

    const high = new FakePrinter();
    high.refuses = () => high.orders.filter((o) => o.axis === "z").length === 2 && high.orders.at(-1)?.axis === "z";
    expect(await check(high)).toEqual({ kind: "done" });
  });

  it("stops when an accepted order doesn't move the bed", async () => {
    const printer = new FakePrinter();
    printer.ignores = (o) => o.axis === "y" && printer.orders.filter((p) => p.axis === "y").length === 3;
    expect(await check(printer)).toEqual({ kind: "bedStill" });
    expect(printer.shots.map((s) => s.position)).toEqual([70, 120]);
  });

  it("sends no order after a cancel", async () => {
    const printer = new FakePrinter();
    const controller = new AbortController();
    const result = await check(printer, {
      signal: controller.signal,
      move: async (...order) => {
        await printer.move(...order);
        if (order[0] === "xy") controller.abort();
      },
    });
    expect(result).toEqual({ kind: "cancelled" });
    expect(printer.orders.at(-1)?.axis).toBe("xy");
  });

  it("moves nothing without a picture", async () => {
    const printer = new FakePrinter();
    expect(await check(printer, { capture: () => null })).toEqual({ kind: "noPicture" });
    expect(await check(printer, { startCamera: async () => false })).toEqual({ kind: "noPicture" });
    expect(printer.orders).toHaveLength(0);
  });
});

describe("helpers", () => {
  it("doesn't take video noise for a move", () => {
    const flat = new Uint8ClampedArray(FRAME_WIDTH * FRAME_HEIGHT * 4).fill(80);
    const noisy = flat.map((v, i) => v + ((i * 7919) % 13) - 6);
    expect(changedBlocks(flat, noisy)).toBe(0);
  });

  it("spreads the positions, each one order away from the last", () => {
    for (const depth of [180, 220, 256, 260, 350, 420]) {
      const all = defaultPositions(depth);
      expect(all).toHaveLength(4);
      expect(all.every((p, i) => p - (all[i - 1] ?? 0) <= 100 && p < depth)).toBe(true);
    }
  });

  it("shows the Kobra 4's plate where its camera was measured", () => {
    expect(defaultPositions(260)).toEqual([100, 150, 200, 250]);
  });

  it("says which places the camera doesn't see", () => {
    const report: BedReport = {
      status: "uncertain",
      reasons: ["blindSpot"],
      area: null,
      bestPoseMm: null,
      outline: null,
      score: 0,
      coverage: 0.9,
      unseen: [[0, 2]],
    };
    expect(isPartlyClear(report)).toBe(true);
    expect(bedReportText(report)).toContain(t.printer.bed.area.places[0]![2]!);
    expect(
      unseenPlaces({
        ...report,
        unseen: [
          [0, 0],
          [0, 1],
          [0, 2],
          [1, 2],
        ],
      }),
    ).toBeNull();
    // Anything else in doubt still means the whole plate has to be looked at.
    expect(isPartlyClear({ ...report, reasons: ["blindSpot", "lightChanged"] })).toBe(false);
    expect(isPartlyClear({ ...report, status: "occupied", reasons: ["partFound"] })).toBe(false);
  });

  it("says where the part is", () => {
    const plate = { widthMm: 260, depthMm: 260 };
    const places = t.printer.bed.area.places;
    expect(areaLabel({ x: 10, y: 10, width: 20, depth: 20 }, plate)).toBe(places[0]?.[0]);
    expect(areaLabel({ x: 120, y: 120, width: 20, depth: 20 }, plate)).toBe(places[1]?.[1]);
    expect(areaLabel({ x: 230, y: 220, width: 20, depth: 20 }, plate)).toBe(places[2]?.[2]);
    expect(areaLabel({ x: 0, y: 0, width: 250, depth: 250 }, plate)).toBe(t.printer.bed.area.anywhere);
  });
});
