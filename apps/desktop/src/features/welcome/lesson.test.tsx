import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { AccountsProvider } from "../accounts/AccountsContext";
import { SlicerProvider, useSlicer } from "../slicer/SlicerContext";
import type { MachineInfo, PrinterSetup } from "../slicer/types";
import { goToTourStep, LESSON_KEY, resetLesson, startLesson } from "./lesson";
import { LessonHost } from "./LessonHost";
import { TOUR } from "./tourSteps";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: (...args: unknown[]) => invokeMock(...args),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
// No WebGL in jsdom: the picture of Brix stays.
vi.mock("../slicer/brixStage", () => ({ loadBrixStage: async () => null }));

const machine = (name: string, model: string, vendor: string, bed: number): MachineInfo => ({
  name,
  vendor,
  model,
  bedPolygon: [],
  bedSize: [bed, bed],
  maxHeight: bed,
  nozzleDiameter: 0.4,
  multiMaterial: false,
  user: false,
});
const kobra = machine("Anycubic Kobra 4 0.4 nozzle", "Anycubic Kobra 4", "Anycubic", 250);
const mini = machine("Bambu Lab A1 mini 0.4 nozzle", "Bambu Lab A1 mini", "Bambu Lab", 180);
const setupOf = (m: MachineInfo): PrinterSetup => ({
  machine: m,
  processes: [],
  defaultProcess: "",
  filaments: [],
  defaultFilament: "",
  settings: [],
  strengths: [],
});

function Probe() {
  const { state } = useSlicer();
  return <output data-testid="probe">{`${state.view} ${state.level} ${state.setup?.machine.name}`}</output>;
}

const show = () =>
  render(
    <TooltipProvider>
      <AccountsProvider>
        <SlicerProvider setup={setupOf(kobra)} initialView="home">
          <Probe />
          <LessonHost />
        </SlicerProvider>
      </AccountsProvider>
    </TooltipProvider>,
  );

beforeEach(() => {
  localStorage.clear();
  // Not what this computer would get by itself.
  localStorage.setItem("brixell.effects", "full");
  resetLesson();
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args?: { name?: string; printer?: string }) => {
    if (cmd === "list_printers") return [kobra, mini];
    if (cmd === "get_printer_setup") return setupOf(JSON.stringify(args ?? {}).includes("mini") ? mini : kobra);
    if (cmd === "account_status") return { available: true, signedIn: false, username: null, role: "user" };
    if (cmd === "cloud_status") return { signedIn: false, user: null };
    if (cmd === "font_families") return ["Arial"];
    return null;
  });
});

describe("the welcome lesson", () => {
  it("goes from the name to the plate without an account, with the printer picked", async () => {
    const user = userEvent.setup();
    show();
    await user.type(await screen.findByRole("textbox", { name: t.lesson.hello.name }, { timeout: 5000 }), "Ana{Enter}");

    expect(await screen.findByRole("heading", { name: t.lesson.account.title("Ana") })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: t.accounts.later }));

    await user.click(await screen.findByRole("button", { name: "Bambu Lab" }));
    await user.click(screen.getByRole("radio", { name: /A1 mini/ }));
    await waitFor(() => expect(screen.getByTestId("probe")).toHaveTextContent(mini.name));
    await user.click(screen.getByRole("button", { name: t.lesson.next }));

    await user.click(await screen.findByRole("radio", { name: new RegExp(t.lesson.level.advanced.label) }));
    await user.click(screen.getByRole("button", { name: t.lesson.next }));

    // Looks change at once, under the opening itself.
    await user.click(await screen.findByRole("radio", { name: t.lesson.look.glass.off }));
    expect(document.documentElement.dataset.fx).toBe("light");
    await user.click(screen.getByRole("button", { name: t.lesson.look.go }));

    expect(await screen.findByRole("heading", { name: t.lesson.tour.name.title })).toBeInTheDocument();
    expect(screen.getByTestId("probe")).toHaveTextContent("prepare advanced");
    expect(localStorage.getItem(LESSON_KEY)).toBe("tour");

    // The name typed at the start is the one that gets printed.
    await user.click(screen.getByRole("button", { name: t.lesson.tour.name.add }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_text", { options: expect.objectContaining({ text: "Ana", font: "Arial", tag: 2 }) }));
  });

  it("does not come back once skipped, and can be taken again", async () => {
    const user = userEvent.setup();
    const first = show();
    await user.click(await screen.findByRole("button", { name: t.lesson.skip }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    first.unmount();
    resetLesson();
    show();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    act(startLesson);
    expect(await screen.findByRole("heading", { name: t.lesson.hello.title })).toBeInTheDocument();
  });

  it("waits while the person looks around, and ends on Brix's corner", async () => {
    localStorage.setItem(LESSON_KEY, "tour");
    const user = userEvent.setup();
    show();
    // Reopened on the home screen: the plate is one click away.
    await user.click(await screen.findByRole("button", { name: t.lesson.tour.away.back }));
    expect(screen.getByRole("heading", { name: t.lesson.tour.name.title })).toBeInTheDocument();

    act(() => goToTourStep(TOUR.length - 1));
    await user.click(await screen.findByRole("button", { name: t.lesson.tour.home.done }));
    expect(localStorage.getItem(LESSON_KEY)).toBe("done");
    expect(screen.queryByRole("region", { name: t.lesson.label })).not.toBeInTheDocument();
  });
});
