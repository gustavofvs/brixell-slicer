import { describe, expect, it } from "vitest";
import { analyzeBed, computeGridSignature, DEFAULT_BED_ROI, type FramePixels } from "./bedCheck";

function makeFrame(width: number, height: number, fill: [number, number, number]): FramePixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = fill[0];
    data[i * 4 + 1] = fill[1];
    data[i * 4 + 2] = fill[2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function drawRect(frame: FramePixels, x0: number, y0: number, x1: number, y1: number, color: [number, number, number]) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * frame.width + x) * 4;
      frame.data[idx] = color[0];
      frame.data[idx + 1] = color[1];
      frame.data[idx + 2] = color[2];
    }
  }
}

describe("bedCheck", () => {
  it("reports tooDark when camera brightness is very low", () => {
    const dark = makeFrame(160, 90, [8, 8, 10]);
    const res = analyzeBed(dark, null);
    expect(res.status).toBe("tooDark");
    expect(res.meanBrightness).toBeLessThan(22);
  });

  it("ignores uniform lighting shifts against a calibrated empty bed", () => {
    const refFrame = makeFrame(160, 90, [90, 92, 95]);
    const reference = computeGridSignature(refFrame, DEFAULT_BED_ROI);
    const brighterSameBed = makeFrame(160, 90, [118, 120, 124]);
    const res = analyzeBed(brighterSameBed, reference, DEFAULT_BED_ROI);
    expect(res.status).toBe("clear");
    expect(res.mode).toBe("calibrated");
    expect(res.confidence).toBeGreaterThanOrEqual(80);
  });

  it("detects a central object against a calibrated reference and outputs bounding box", () => {
    const refFrame = makeFrame(160, 90, [70, 72, 76]);
    const reference = computeGridSignature(refFrame, DEFAULT_BED_ROI);
    const withPart = makeFrame(160, 90, [70, 72, 76]);
    drawRect(withPart, 62, 34, 98, 62, [235, 80, 30]);
    const res = analyzeBed(withPart, reference, DEFAULT_BED_ROI);
    expect(res.status).toBe("occupied");
    expect(res.boundingBox).not.toBeNull();
    expect(res.regionLabel).toContain("centro");
  });

  it("distinguishes clean vs occupied bed in zero-setup heuristic mode", () => {
    const clean = makeFrame(160, 90, [80, 82, 85]);
    expect(analyzeBed(clean, null).status).toBe("clear");

    const occupied = makeFrame(160, 90, [80, 82, 85]);
    drawRect(occupied, 64, 34, 96, 62, [245, 245, 250]);
    const res = analyzeBed(occupied, null);
    expect(res.status).toBe("occupied");
    expect(res.mode).toBe("heuristic");
    expect(res.boundingBox).not.toBeNull();
  });
});
