import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { SlicerProvider, useSlicer } from "../SlicerContext";
import { changedOverrides } from "../state";
import { PrimeNotice } from "./PrimeNotice";
import { BrixTowerToggle, ColorBlocksToggle } from "./ColorBlocksToggle";
import { testSetup } from "./fixtures";

function Sent() {
  return <output>{JSON.stringify(changedOverrides(useSlicer().state))}</output>;
}

describe("fewer color changes", () => {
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
