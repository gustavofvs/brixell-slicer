import { describe, expect, it } from "vitest";
import { readableOn } from "./color";

describe("readableOn", () => {
  it("picks black on light colors and white on dark ones", () => {
    expect(readableOn("#ffffff")).toBe("#000000");
    expect(readableOn("#f2f2f2")).toBe("#000000");
    expect(readableOn("#000000")).toBe("#ffffff");
    expect(readableOn("#1d4ed8")).toBe("#ffffff");
  });

  it("falls back to black for anything that is not a 6-digit hex", () => {
    expect(readableOn("red")).toBe("#000000");
  });
});
