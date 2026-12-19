import { describe, expect, it } from "vitest";
import { releaseSummary } from "./releaseNotes";

describe("releaseSummary", () => {
  it("keeps only what comes before the more marker, as plain text", () => {
    const body = [
      "<!-- template comment -->",
      "Faster slicing and **cloud prints**.",
      "",
      "- Send to [printer](https://x.y)",
      "- `ACE` sync",
      "<!-- more -->",
      "## What's new",
      "Long text",
    ].join("\n");
    expect(releaseSummary(body)).toBe("Faster slicing and cloud prints.\n\n• Send to printer\n• ACE sync");
  });

  it("uses the whole text when there is no marker", () => {
    expect(releaseSummary("- feat: a\n- fix: b")).toBe("• feat: a\n• fix: b");
  });

  it("is empty without notes", () => {
    expect(releaseSummary(undefined)).toBe("");
    expect(releaseSummary("  ")).toBe("");
  });
});
