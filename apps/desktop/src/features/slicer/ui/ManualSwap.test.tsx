import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { SlicerProvider } from "../SlicerContext";
import type { SliceResult } from "../types";
import { ManualSwapToggle } from "./ManualSwapToggle";
import { SwapPanel } from "./SwapPanel";
import { testSetup } from "./fixtures";

const m = t.manualSwap;

function show(children: React.ReactNode) {
  return render(
    <TooltipProvider>
      <SlicerProvider setup={testSetup}>{children}</SlicerProvider>
    </TooltipProvider>,
  );
}

describe("swapping colors by hand", () => {
  beforeEach(() => localStorage.clear());

  it("teaches the first time only, and the lesson can be skipped", async () => {
    show(<ManualSwapToggle />);
    const toggle = screen.getByRole("switch", { name: m.toggle });
    await userEvent.click(toggle);
    await userEvent.click(await screen.findByRole("button", { name: m.tutorial.skip }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(toggle).toBeChecked();
    await userEvent.click(toggle);
    await userEvent.click(toggle);
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: t.sidebar.whatIs(m.toggle) }));
    await userEvent.click(screen.getByRole("button", { name: m.learn }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("walks through every step to the end", async () => {
    show(<ManualSwapToggle />);
    await userEvent.click(screen.getByRole("button", { name: t.sidebar.whatIs(m.toggle) }));
    await userEvent.click(screen.getByRole("button", { name: m.learn }));
    await userEvent.click(await screen.findByRole("button", { name: m.tutorial.next }));
    await userEvent.click(await screen.findByRole("radio", { name: new RegExp(m.tutorial.mixed) }));
    expect(screen.getByText(m.tutorial.mixedHint)).toBeTruthy();
    for (let i = 0; i < 3; i++) await userEvent.click(screen.getByRole("button", { name: m.tutorial.next }));
    await userEvent.click(screen.getByRole("button", { name: m.tutorial.done }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists each stop and goes to its layer", async () => {
    const onLayer = vi.fn();
    const swaps = [{ layer: 40, z: 8.2, from: 1, to: 2, seconds: 4320 }];
    show(<SwapPanel result={{ summary: { gramsPerFilament: [3, 2], swaps } } as unknown as SliceResult} onLayer={onLayer} />);
    const panel = screen.getByRole("region", { name: m.list });
    expect(within(panel).getByText(m.title(1))).toBeTruthy();
    await userEvent.click(within(panel).getByRole("button", { name: m.row(1, 1, 2, 41) }));
    expect(onLayer).toHaveBeenCalledWith(40);
  });

  it("says plainly when there are too many", () => {
    const swaps = Array.from({ length: 90 }, (_, i) => ({ layer: i + 5, z: i, from: 1, to: 2, seconds: i }));
    show(<SwapPanel result={{ summary: { gramsPerFilament: [3, 2], swaps } } as unknown as SliceResult} onLayer={() => {}} />);
    expect(screen.getByText(m.verdict.tooMany)).toBeTruthy();
    expect(screen.getByText(m.byHeight)).toBeTruthy();
    expect(screen.getByText(m.more(60))).toBeTruthy();
  });
});
