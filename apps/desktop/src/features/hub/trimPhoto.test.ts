import { describe, expect, it } from "vitest";
import { photoArea } from "./trimPhoto";

/** A square picture whose pixel at (x, y) has the grey `paint` gives. */
function picture(size: number, paint: (x: number, y: number) => number) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) data.set([paint(x, y), paint(x, y), paint(x, y), 255], 4 * (y * size + x));
  return { data, width: size, height: size };
}

describe("white padding around a photo", () => {
  it("cuts the bars above and below a wide photo", () => {
    const area = photoArea(picture(100, (_, y) => (y < 12 || y >= 88 ? 255 : 90)))!;
    expect(area).toEqual({ x: 0, y: 15, width: 100, height: 70 });
  });

  it("cuts the bars beside a tall photo", () => {
    const area = photoArea(picture(100, (x) => (x < 20 || x >= 80 ? 254 : 60)))!;
    expect(area).toEqual({ x: 23, y: 0, width: 54, height: 100 });
  });

  it("leaves a part photographed on white alone", () => {
    expect(photoArea(picture(100, (x, y) => (Math.hypot(x - 50, y - 50) < 30 ? 80 : 255)))).toBeNull();
  });

  it("leaves a photo with no bars, or only a white sky, alone", () => {
    expect(photoArea(picture(100, () => 120))).toBeNull();
    expect(photoArea(picture(100, (_, y) => (y < 30 ? 255 : 90)))).toBeNull();
    expect(photoArea(picture(100, () => 255))).toBeNull();
  });
});
