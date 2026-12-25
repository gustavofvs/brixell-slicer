import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BrickIcon } from "./BrickIcon";

describe("the brick icons", () => {
  it("draw three faces a brick, inside the frame", () => {
    const { container } = render(<BrickIcon name="plate" />);
    expect(container.querySelectorAll("g")).toHaveLength(3);
    const paths = [...container.querySelectorAll("path")].map((p) => p.getAttribute("d")!);
    expect(paths).toHaveLength(9);
    for (const n of paths.join(" ").match(/[\d.-]+/g)!.map(Number)) {
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(20);
    }
  });
});
