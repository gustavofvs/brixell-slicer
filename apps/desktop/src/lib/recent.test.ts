import { beforeEach, describe, expect, it } from "vitest";
import { fileName, forgetFile, loadRecent, rememberFiles } from "./recent";

describe("recent files", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("keeps the newest first without duplicates", () => {
    rememberFiles(["/a/x.stl"], 1);
    rememberFiles(["/b/y.3mf"], 2);
    rememberFiles(["/a/x.stl"], 3);
    expect(loadRecent().map((r) => [r.name, r.openedAt])).toEqual([
      ["x.stl", 3],
      ["y.3mf", 2],
    ]);
  });

  it("forgets a file and survives broken storage", () => {
    rememberFiles(["/a/x.stl", "/b/y.stl"]);
    expect(forgetFile("/a/x.stl").map((r) => r.name)).toEqual(["y.stl"]);
    localStorage.setItem("brixell.recent", "{oops");
    expect(loadRecent()).toEqual([]);
  });

  it("reads Windows paths too", () => {
    expect(fileName("C:\\peças\\suporte.stl")).toBe("suporte.stl");
  });
});
