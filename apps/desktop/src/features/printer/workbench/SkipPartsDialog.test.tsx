import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { t } from "@/i18n";
import { middle, plateView, type PrintedPart } from "../skipParts";
import { SkipPartsDialog } from "./SkipPartsDialog";

const square = (x: number, y: number): [number, number][] => [
  [x, y],
  [x + 20, y],
  [x + 20, y + 20],
  [x, y + 20],
];
const parts: PrintedPart[] = [
  { id: 1, name: "Cubo", outline: square(100, 100) },
  { id: 2, name: "Tampa", outline: square(140, 100) },
  { id: 3, name: "Base", outline: square(180, 100) },
];
const base = { parts, bed: [260, 260] as [number, number], onClose: vi.fn() };
const tx = t.printer.skip;

describe("SkipPartsDialog", () => {
  it("skips what was chosen and closes when the printer takes it", async () => {
    const onSkip = vi.fn().mockResolvedValue(true);
    const onClose = vi.fn();
    render(<SkipPartsDialog {...base} skipped={[]} fromHere onSkip={onSkip} onClose={onClose} />);
    expect(screen.getByRole("button", { name: tx.confirm(1) })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Tampa/ }));
    expect(screen.getByRole("status")).toHaveTextContent(tx.noUndo);
    fireEvent.click(screen.getByRole("button", { name: tx.confirm(1) }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSkip).toHaveBeenCalledWith([2]);
  });

  it("stays open when the printer refuses", async () => {
    const onSkip = vi.fn().mockResolvedValue(false);
    const onClose = vi.fn();
    render(<SkipPartsDialog {...base} skipped={[]} fromHere onSkip={onSkip} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: /Cubo/ }));
    fireEvent.click(screen.getByRole("button", { name: tx.confirm(1) }));
    await waitFor(() => expect(screen.getByRole("button", { name: tx.confirm(1) })).toBeEnabled());
    expect(onClose).not.toHaveBeenCalled();
  });

  it("never skips everything that is left", () => {
    render(<SkipPartsDialog {...base} skipped={[1]} fromHere onSkip={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Cubo/ })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Tampa/ }));
    fireEvent.click(screen.getByRole("button", { name: /Base/ }));
    expect(screen.getByRole("button", { name: tx.confirm(2) })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(tx.lastOne);
  });

  it("points to the part when only the printer's screen can do it", () => {
    render(<SkipPartsDialog {...base} skipped={[]} fromHere={false} onSkip={vi.fn()} />);
    expect(screen.queryByRole("button", { name: tx.confirm(1) })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Base/ }));
    expect(screen.getByText(tx.screenSteps(3)[1]!)).toBeInTheDocument();
  });

  it("names the phone app when a Bambu Lab only lets itself be watched", () => {
    render(<SkipPartsDialog {...base} skipped={[]} fromHere={false} bambu onSkip={vi.fn()} />);
    expect(screen.getByText(tx.bambuBody)).toBeInTheDocument();
    expect(screen.getByText(tx.bambuStep)).toBeInTheDocument();
    expect(screen.queryByText(tx.screenSteps(null)[0]!)).toBeNull();
  });
});

describe("the map", () => {
  it("shows the parts with room around, inside the plate", () => {
    const view = plateView([{ id: 1, name: "a", outline: square(2, 235) }], [260, 260]);
    expect(view).toEqual({ x: 0, y: 223, w: 34, h: 37 });
    expect(middle(square(10, 30))).toEqual([20, 40]);
  });
});
