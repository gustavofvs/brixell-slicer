import { beforeEach, describe, expect, it } from "vitest";
import { partOf, printedLayer } from "./livePart";
import type { CloudJob } from "./cloudApi";

const job = (over: Partial<CloudJob>) => ({ printerId: 42, projectId: 7, name: "Cubo", progress: 50, currentLayer: null, totalLayers: null, ...over }) as CloudJob;

describe("live part", () => {
  beforeEach(() => localStorage.clear());

  it("maps the printer's layer count onto the file's by share", () => {
    expect(printedLayer(job({ currentLayer: 128, totalLayers: 200 }), 400)).toBe(255);
    expect(printedLayer(job({ progress: 10 }), 100)).toBe(9);
    expect(printedLayer(job({ progress: 0 }), 100)).toBe(0);
    expect(printedLayer(job({ progress: 100 }), 100)).toBe(99);
  });

  it("only shows the kept part for the job it was sent as", () => {
    localStorage.setItem("brixell.printer.liveParts", JSON.stringify({ "42": { name: "Cubo", jobBefore: 6, colors: ["#fff"] } }));
    expect(partOf(job({}))?.colors).toEqual(["#fff"]);
    expect(partOf(job({ projectId: 6 }))).toBeNull();
    expect(partOf(job({ name: "Outro" }))).toBeNull();
  });
});
