import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { setPlateSetupOffered } from "@/lib/plateSetupPrefs";
import { SlicerProvider, useSlicer } from "../../SlicerContext";
import { setupOf, type Action } from "../../state";
import { testSetup } from "../fixtures";
import { PlateSetup } from "./PlateSetup";

const x = t.plateSetup;
let send: (action: Action) => void;

function Probe() {
  const { state, dispatch } = useSlicer();
  useEffect(() => {
    send = dispatch;
  }, [dispatch]);
  return <output>{state.plates.map((_, i) => String(setupOf(state, i).overrides.wall_loops ?? "-")).join(" ")}</output>;
}

const show = () =>
  render(
    <TooltipProvider>
      <SlicerProvider setup={testSetup}>
        <Probe />
        <PlateSetup />
      </SlicerProvider>
    </TooltipProvider>,
  );

const loops = (value: number): Action => ({ type: "setOverride", id: "wall_loops", value });

describe("choosing which plates the settings are for", () => {
  beforeEach(() => localStorage.clear());

  it("shows up with the second plate, and keeps a change on the open one", async () => {
    show();
    expect(screen.queryByRole("tab")).toBeNull();
    act(() => send({ type: "addPlate" }));
    expect(screen.getByRole("tab", { name: x.all })).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("tab", { name: x.only(2) }));
    act(() => send(loops(5)));
    expect(screen.getByRole("status")).toHaveTextContent("- 5");
    await userEvent.click(screen.getByRole("tab", { name: x.all }));
    expect(screen.getByRole("status")).toHaveTextContent("- -");
  });

  it("copies another plate", async () => {
    show();
    act(() => {
      send({ type: "ownSetup" });
      send(loops(6));
      send({ type: "addPlate" });
    });
    await userEvent.click(screen.getByRole("button", { name: x.copy }));
    await userEvent.click(await screen.findByRole("menuitem", { name: new RegExp(t.plate.name(1)) }));
    expect(screen.getByRole("status")).toHaveTextContent("6 6");
    expect(screen.getByRole("tab", { name: x.only(2) })).toHaveAttribute("aria-selected", "true");
  });

  it("turned off, stays only where a plate already has its own", () => {
    show();
    act(() => {
      send({ type: "ownSetup" });
      send({ type: "addPlate" });
      setPlateSetupOffered(false);
    });
    expect(screen.queryByRole("tab")).toBeNull();
    act(() => send({ type: "selectPlate", index: 0 }));
    expect(screen.getByRole("tab", { name: x.only(1) })).toBeInTheDocument();
  });
});
