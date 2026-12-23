import { describe, expect, it } from "vitest";
import type { MachineInfo } from "../slicer/types";
import { groupPrinters, searchPrinters, standardNozzle, vendorOf } from "./printerModels";

const machine = (model: string, nozzle: number, extra: Partial<MachineInfo> = {}): MachineInfo => ({
  name: `${model} ${nozzle} nozzle`,
  model,
  bedPolygon: [],
  bedSize: [250, 250],
  maxHeight: 250,
  nozzleDiameter: nozzle,
  multiMaterial: false,
  user: false,
  ...extra,
});

const list = [
  machine("Anycubic Kobra 4", 0.6),
  machine("Anycubic Kobra 4", 0.4),
  machine("Anycubic Kobra 4", 0.2),
  machine("A1 mini", 0.4, { vendor: "Bambu Lab", bedSize: [180, 180] }),
  machine("Anycubic Kobra 4", 0.4, { name: "Minha Kobra", user: true }),
];

describe("groupPrinters", () => {
  it("makes one entry per model, with its nozzles in order and no user copies", () => {
    const models = groupPrinters(list);
    expect(models.map((m) => m.label)).toEqual(["Kobra 4", "A1 mini"]);
    expect(models[0]!.nozzles.map((n) => n.nozzleDiameter)).toEqual([0.2, 0.4, 0.6]);
    expect(models[1]!.vendor).toBe("Bambu Lab");
  });

  it("starts on the 0.4 nozzle, or the closest one", () => {
    const [kobra] = groupPrinters(list);
    expect(standardNozzle(kobra!).nozzleDiameter).toBe(0.4);
    const [odd] = groupPrinters([machine("X", 0.3), machine("X", 0.6), machine("X", 0.8)]);
    expect(standardNozzle(odd!).nozzleDiameter).toBe(0.3);
  });
});

it("reads the maker from the name when the profile does not say", () => {
  expect(vendorOf(machine("Bambu Lab X1", 0.4))).toBe("Bambu Lab");
  expect(vendorOf(machine("Outra", 0.4))).toBe("");
});

describe("searchPrinters", () => {
  const models = groupPrinters(list);
  it("finds by maker and model, whatever the spacing", () => {
    expect(searchPrinters(models, "bambu a1").map((m) => m.model)).toEqual(["A1 mini"]);
    expect(searchPrinters(models, "kobra4")).toHaveLength(1);
    expect(searchPrinters(models, "ender")).toHaveLength(0);
    expect(searchPrinters(models, "  ")).toHaveLength(2);
  });
});
