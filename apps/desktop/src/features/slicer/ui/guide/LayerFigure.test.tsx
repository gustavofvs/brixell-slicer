import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { PURPOSES, TASTES } from "../../guide/recipe";
import { LayerFigure, TASTE_LAYERS } from "./LayerFigure";

it("prints every purpose in as many layers as the choice asks for, from the plate up", () => {
  for (const purpose of PURPOSES) {
    for (const taste of TASTES) {
      const { container, unmount } = render(<LayerFigure purpose={purpose} taste={taste} />);
      const heights = new Set([...container.querySelectorAll("rect")].map((r) => r.getAttribute("y")));
      expect(heights.size, `${purpose} ${taste}`).toBe(TASTE_LAYERS[taste]);
      unmount();
    }
  }
});
