import { beforeEach, describe, expect, it } from "vitest";
import { getSpoolStyle, setSpoolStyle } from "./spoolStyle";

describe("spoolStyle", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("defaults to perforated and persists classic choice", () => {
    expect(getSpoolStyle()).toBe("perforated");
    setSpoolStyle("classic");
    expect(getSpoolStyle()).toBe("classic");
    expect(localStorage.getItem("brixell.spoolStyle")).toBe("classic");
    setSpoolStyle("perforated");
    expect(localStorage.getItem("brixell.spoolStyle")).toBeNull();
  });
});
