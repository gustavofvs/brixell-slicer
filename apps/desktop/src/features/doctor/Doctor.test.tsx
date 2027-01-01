import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { SlicerProvider, useSlicer } from "../slicer/SlicerContext";
import { testSetup } from "../slicer/ui/fixtures";
import { openDoctor } from "./doctor";
import { DoctorHost } from "./DoctorHost";

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: async (cmd: string) => ({ get_printer_setup: testSetup, list_printers: [testSetup.machine] })[cmd],
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

const Probe = () => <output data-testid="walls">{String(useSlicer().state.overrides.wall_loops)}</output>;
const walls = () => screen.getByTestId("walls").textContent;

beforeEach(() => localStorage.clear());

it("changes one thing, takes it back, and offers the next one on the next visit", async () => {
  const user = userEvent.setup();
  const d = t.doctor;
  render(
    <TooltipProvider>
      <SlicerProvider setup={testSetup}>
        <Probe />
        <DoctorHost />
      </SlicerProvider>
    </TooltipProvider>,
  );
  act(() => openDoctor());
  await user.click(await screen.findByRole("button", { name: d.defects.weak.name }));
  expect(screen.getByRole("heading", { name: d.steps.moreWalls.title })).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: d.apply }));
  expect(walls()).toBe("3");
  expect(screen.getByRole("status")).toHaveTextContent(d.changed);
  // Two changes at once would not tell which one worked.
  expect(screen.queryByText(d.otherwise)).toBeNull();

  await user.click(screen.getByRole("button", { name: t.toolbar.undo }));
  expect(walls()).toBe("undefined");

  await user.click(screen.getByRole("button", { name: d.apply }));
  await user.click(screen.getByRole("button", { name: t.learn.back }));
  await user.click(screen.getByRole("button", { name: d.defects.weak.name }));
  expect(screen.getByRole("heading", { name: d.steps.layDown.title })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: d.did }));
  expect(screen.getByRole("status")).toHaveTextContent(d.noted);
  expect(screen.queryByRole("button", { name: t.toolbar.undo })).toBeNull();
});

it("opens at the defect the person told about, and says when it is the printer", async () => {
  render(
    <SlicerProvider setup={testSetup}>
      <DoctorHost />
    </SlicerProvider>,
  );
  act(() => openDoctor({ defect: "shifted" }));
  expect(await screen.findByText(t.doctor.machineFault)).toBeInTheDocument();
});
