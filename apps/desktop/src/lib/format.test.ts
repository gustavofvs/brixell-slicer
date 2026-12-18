import { describe, expect, it } from "vitest";
import { formatDuration, formatGrams, formatMm, formatMoney } from "./format";

describe("pt-BR formatting", () => {
  it("formats durations", () => {
    expect(formatDuration(3725)).toBe("1 h 03 min");
    expect(formatDuration(45)).toBe("1 min");
    expect(formatDuration(0)).toBe("1 min");
    expect(formatDuration(600)).toBe("10 min");
  });

  it("uses a decimal comma", () => {
    expect(formatMm(12.34)).toBe("12,3 mm");
    expect(formatGrams(3.456)).toBe("3,46 g");
    expect(formatGrams(123.45)).toBe("123,5 g");
    expect(formatMoney(4.5).replace(/\s/g, " ")).toBe("R$ 4,50");
  });
});
