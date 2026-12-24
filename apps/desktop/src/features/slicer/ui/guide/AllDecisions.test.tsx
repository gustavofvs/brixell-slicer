import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { because } from "@/i18n/guide.pt-BR";
import { t } from "@/i18n/pt-BR";
import type { Decision } from "../../guide/decide";
import { decisionLabel } from "../../guide/texts";

vi.mock("../../SlicerContext", () => ({ useSlicer: () => ({ state: { setup: { settings: [] } } }) }));
const { AllDecisions } = await import("./AllDecisions");

const decisions: Decision[] = [
  { id: "wall_loops", area: "strength", value: 4, usual: 2, why: "strength" },
  { id: "raft_layers", area: "adhesion", value: 0, why: "noRaft" },
  { id: "nozzle_temperature", area: "material", value: 225, usual: 220, why: "hotBond" },
];

it("shows what changed first, and everything on request", async () => {
  render(<AllDecisions decisions={decisions} />);
  expect(screen.queryByText(because.strength)).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: new RegExp(t.guide.all.title) }));
  expect(screen.getByText(because.strength)).toBeInTheDocument();
  expect(screen.getByText("225 °C")).toBeInTheDocument();
  expect(screen.queryByText(because.noRaft)).toBeNull();

  await userEvent.click(screen.getByRole("tab", { name: t.guide.all.every }));
  expect(screen.getByText(decisionLabel("raft_layers"))).toBeInTheDocument();
  expect(screen.getByText(because.noRaft)).toBeInTheDocument();
});
