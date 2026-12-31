import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { CloudJob } from "../cloudApi";
import { SpeedPicker } from "./SpeedPicker";

const job = {
  printerId: -1,
  projectId: 9,
  state: "printing",
  remainingMinutes: 100,
  speedMode: 2,
  speedModes: ["silent", "standard", "sport", "ludicrous"].map((title, i) => ({ mode: i + 1, title })),
} as CloudJob;

const show = (over: Partial<CloudJob> = {}, onPick = vi.fn(async () => undefined)) => {
  render(
    <TooltipProvider>
      <SpeedPicker job={{ ...job, ...over }} colors={null} disabled={false} onPick={onPick} />
    </TooltipProvider>,
  );
  return { onPick, row: within(screen.getByRole("group", { name: "Velocidade" })) };
};

beforeEach(() => localStorage.clear());

it("shows what each speed would save or cost on the rest of the print", async () => {
  const { onPick, row } = show();
  expect(row.getAllByRole("button").map((b) => b.textContent)).toEqual(["Silencioso+1 h 40 min", "Normalagora", "Rápido−19 min", "Muito rápido−40 min"]);
  await userEvent.click(row.getByRole("button", { name: /^Rápido/ }));
  expect(onPick).toHaveBeenCalledWith(3);
});

it("keeps to the names while a Kobra has not shown the difference", () => {
  const { row } = show({ printerId: 42 });
  expect(row.getByRole("button", { name: "Rápido" })).toBeInTheDocument();
});
