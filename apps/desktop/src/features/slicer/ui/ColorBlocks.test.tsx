import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { SlicerProvider, useSlicer } from "../SlicerContext";
import { changedOverrides, type PlateObject } from "../state";
import type { SliceResult } from "../types";
import { PrimeNotice } from "./PrimeNotice";
import { BrixTowerToggle, ColorBlocksToggle } from "./ColorBlocksToggle";
import { testSetup } from "./fixtures";

function Sent() {
  return <output>{JSON.stringify(changedOverrides(useSlicer().state))}</output>;
}

const processes = testSetup.processes.map((p) => ({ ...p, values: { ...p.values, brixell_color_blocks: true } }));
const part = (id: number) => ({ id, name: `p${id}`, filament: id, placement: { x: 0, y: 0 }, footprint: { minX: 0, maxX: 1, minY: 0, maxY: 1 } }) as unknown as PlateObject;

/** The toggle on, over a plate with `parts` parts, sliced when the engine's word is given. */
function plate(parts: number, colorBlocks?: string) {
  function Setup() {
    const { dispatch } = useSlicer();
    return (
      <button
        onClick={() => {
          dispatch({ type: "objectsAdded", objects: Array.from({ length: parts }, (_, i) => part(i + 1)) });
          if (colorBlocks) {
            dispatch({ type: "sliceStarted", at: 1 });
            dispatch({ type: "sliceDone", at: 1, result: { summary: { filamentChanges: 7, gramsPerFilament: [1, 1], colorBlocks } } as unknown as SliceResult });
          }
        }}
      >
        go
      </button>
    );
  }
  render(
    <TooltipProvider>
      <SlicerProvider setup={{ ...testSetup, processes }}>
        <ColorBlocksToggle />
        <Setup />
      </SlicerProvider>
    </TooltipProvider>,
  );
  return userEvent.click(screen.getByRole("button", { name: "go" }));
}

describe("fewer color changes", () => {
  it("says at once that a plate with a single part gains nothing", async () => {
    await plate(1);
    expect(screen.getByRole("status")).toHaveTextContent(t.colorBlocks.why.single);
  });

  it("says that it waits for the next slice", async () => {
    await plate(2);
    expect(screen.getByRole("status")).toHaveTextContent(t.colorBlocks.nextSlice);
  });

  it("counts the changes that were left when it worked", async () => {
    await plate(2, "used");
    expect(screen.getByRole("status")).toHaveTextContent(t.colorBlocks.used(7));
  });

  it("offers to spread parts that are too close", async () => {
    await plate(2, "near");
    expect(screen.getByRole("status")).toHaveTextContent(t.colorBlocks.why.near);
    expect(screen.getByRole("button", { name: t.colorBlocks.spread })).toBeInTheDocument();
  });

  it("turns the setting on for the slicer, and off again", async () => {
    const processes = testSetup.processes.map((p) => ({ ...p, values: { ...p.values, brixell_color_blocks: false } }));
    render(
      <TooltipProvider>
        <SlicerProvider setup={{ ...testSetup, processes }}>
          <ColorBlocksToggle />
          <Sent />
        </SlicerProvider>
      </TooltipProvider>,
    );
    const toggle = screen.getByRole("switch", { name: t.colorBlocks.toggle });
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    expect(toggle).toBeChecked();
    expect(screen.getByRole("status").textContent).toContain('"brixell_color_blocks":true');
    await userEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(screen.getByRole("status").textContent).not.toContain("true");
  });

  it("asks for a Brix in place of the prime tower", async () => {
    const processes = testSetup.processes.map((p) => ({ ...p, values: { ...p.values, brixell_prime_in: "tower" } }));
    render(
      <TooltipProvider>
        <SlicerProvider setup={{ ...testSetup, processes }}>
          <BrixTowerToggle />
          <Sent />
        </SlicerProvider>
      </TooltipProvider>,
    );
    await userEvent.click(screen.getByRole("switch", { name: t.brixTower.toggle }));
    expect(screen.getByRole("status").textContent).toContain('"brixell_prime_in":"brix"');
  });

  it("says why there is no Brix", () => {
    const { rerender } = render(<PrimeNotice figure="printed" />);
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<PrimeNotice figure="no room" />);
    expect(screen.getByRole("status").textContent).toBe(t.brixTower.missing["no room"]);
  });
});
