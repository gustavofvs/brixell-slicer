import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Shell } from "../ShellContext";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn() }));

const { SlicerProvider } = await import("../../SlicerContext");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { FilamentSection } = await import("./FilamentSection");
const { testSetup } = await import("../fixtures");
const { ShellContext } = await import("../ShellContext");
const { t } = await import("../../../../i18n");

const material = testSetup.filaments.find((f) => f.name === testSetup.defaultFilament)!.material;
const two = (refuses: string[]) => ({
  ...testSetup,
  machine: { ...testSetup.machine, nozzles: 2, mainNozzle: 1, eachNozzle: [{ blocked: [], maxHeight: 250, refuses }, { blocked: [], maxHeight: 250, refuses: [] }] },
});

const show = (setup: typeof testSetup) =>
  render(
    <SlicerProvider setup={setup} initialView="prepare">
      <TooltipProvider>
        <ShellContext.Provider value={{} as Shell}>
          <FilamentSection />
        </ShellContext.Provider>
      </TooltipProvider>
    </SlicerProvider>,
  );

const choice = (side: 0 | 1) => screen.getAllByRole("radio", { name: t.bambu.nozzle[side] })[0]!;

describe("FilamentSection", () => {
  beforeEach(() => localStorage.clear());

  it("asks for a nozzle only on a printer with two", () => {
    show(testSetup);
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  });

  it("starts on the main nozzle and changes to the other", async () => {
    show(two([]));
    expect(screen.getByRole("radiogroup", { name: t.filamentPanel.nozzleFor(1) })).toBeInTheDocument();
    expect(choice(0)).toHaveAttribute("aria-checked", "true");
    await userEvent.setup().click(choice(1));
    expect(choice(1)).toHaveAttribute("aria-checked", "true");
    expect(choice(0)).toHaveAttribute("aria-checked", "false");
  });

  it("closes the nozzle the maker keeps the material out of", () => {
    show(two([material]));
    expect(choice(1)).toBeDisabled();
    expect(choice(0)).toBeEnabled();
  });
});
