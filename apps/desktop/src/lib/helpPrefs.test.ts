import { beforeEach, describe, expect, it } from "vitest";
import { HELPS, helps, setHelp } from "./helpPrefs";

describe("help switches", () => {
  beforeEach(() => localStorage.clear());

  it("start on, and each turns off by itself", () => {
    expect(HELPS.every(helps)).toBe(true);
    setHelp("compare", false);
    expect(helps("compare")).toBe(false);
    expect(helps("ask")).toBe(true);
  });

  it("the general one turns all off and gives back the choices made before", () => {
    setHelp("tips", false);
    setHelp("all", false);
    expect(HELPS.some(helps)).toBe(false);
    setHelp("all", true);
    expect(helps("ask")).toBe(true);
    expect(helps("tips")).toBe(false);
  });
});
