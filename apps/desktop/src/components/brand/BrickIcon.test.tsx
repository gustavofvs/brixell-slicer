import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GROUP_ICONS } from "@/components/icons";
import { SETTINGS_LAYOUT } from "@/features/slicer/settingsLayout";
import { BrickIcon } from "./BrickIcon";

describe("the icons of the app", () => {
  it("have a drawing for every group of settings", () => {
    const groups = SETTINGS_LAYOUT.flatMap((p) => p.groups.map((g) => g.id));
    expect([...groups, "more"].filter((id) => !GROUP_ICONS[id])).toEqual([]);
  });

  it("draw three faces a brick, inside the frame", () => {
    const { container } = render(<BrickIcon name="preview" />);
    expect(container.querySelectorAll("g")).toHaveLength(4);
    const paths = [...container.querySelectorAll("path")].map((p) => p.getAttribute("d")!);
    expect(paths).toHaveLength(12);
    for (const n of paths.join(" ").match(/[\d.-]+/g)!.map(Number)) {
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(20);
    }
  });
});
