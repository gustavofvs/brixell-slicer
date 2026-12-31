import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Shell } from "../ShellContext";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn() }));

const { SlicerProvider } = await import("../../SlicerContext");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { ShellContext } = await import("../ShellContext");
const { Sidebar } = await import("./Sidebar");
const { testSetup } = await import("../fixtures");
const { t } = await import("../../../../i18n");

const { resumeTour, endLesson } = await import("../../../welcome/lesson");
const { TOUR } = await import("../../../welcome/tourSteps");

const show = () =>
  render(
    <SlicerProvider setup={testSetup} initialView="prepare">
      <TooltipProvider>
        <ShellContext.Provider value={{} as Shell}>
          <Sidebar onExtras={() => {}} onMenu={() => {}} />
        </ShellContext.Provider>
      </TooltipProvider>
    </SlicerProvider>,
  );

describe("Sidebar", () => {
  beforeEach(() => localStorage.clear());

  it("opens on the print settings, with the rest one click away", async () => {
    show();
    expect(screen.getByRole("tab", { name: t.sidebar.process })).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("tab", { name: t.sidebar.filaments }));
    expect(screen.getByRole("tabpanel", { name: t.sidebar.filaments })).toHaveAttribute("data-state", "active");
    await userEvent.click(screen.getByRole("tab", { name: t.sidebar.objects }));
    expect(screen.getByRole("tabpanel", { name: t.sidebar.objects })).toHaveTextContent(t.sidebar.noObjects);
  });

  it("opens the tab the welcome lesson points at", () => {
    show();
    act(() => resumeTour(TOUR.findIndex((s) => s.id === "filaments")));
    expect(screen.getByRole("tab", { name: t.sidebar.filaments })).toHaveAttribute("aria-selected", "true");
    act(() => resumeTour(TOUR.findIndex((s) => s.id === "process")));
    expect(screen.getByRole("tab", { name: t.sidebar.process })).toHaveAttribute("aria-selected", "true");
    act(() => endLesson());
  });
});
