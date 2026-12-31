import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "@/i18n";
import { formatDuration } from "@/lib/format";
import { setHelp } from "@/lib/helpPrefs";
import { askAboutNewParts, closeGuide, openGuide } from "../../guide/ask";
import type { GuidePlan } from "../../guide/plan";
import type { Answers, Recipe, Taste } from "../../guide/recipe";
import { initialState, type PlateObject, type SlicerState } from "../../state";
import type { SliceResult } from "../../types";

const slicePictures = vi.fn(async () => ({ whole: null, closeup: null }));
const cancelSlice = vi.fn(async () => undefined);
vi.mock("../../api", async (original) => ({ ...(await original<typeof import("../../api")>()), api: { slicePictures, cancelSlice } }));
const success = vi.fn();
vi.mock("sonner", () => ({ toast: { success, warning: vi.fn(), dismiss: vi.fn() } }));

const recipe = (taste: Taste): Recipe => ({ taste, process: taste, values: {}, tuning: {}, decisions: [], learned: {}, reasons: [{ id: "supports", on: false }] });
const propped = vi.fn<(r: Recipe) => Recipe | null>(() => null);
const planFor = (answers: Answers): GuidePlan =>
  ({ answers, recipes: (["balanced", "beautiful", "extreme"] as const).map(recipe), places: [], cautions: [], misfits: [], repaired: 0, facts: { holeMm: null, vessel: true }, propped }) as unknown as GuidePlan;
const resultOf = (r: Recipe) =>
  ({ gcodePath: `/${r.taste}.gcode`, summary: { printSeconds: 3600, gramsPerFilament: [12] }, cost: { total: 3 } }) as unknown as SliceResult;

const actions = {
  guidePlan: vi.fn(async (a: Answers): Promise<GuidePlan | null> => planFor(a)),
  guideSlice: vi.fn(async (_: GuidePlan, r: Recipe) => resultOf(r)),
  guideChoose: vi.fn(),
  scaleObjectToFit: vi.fn(),
  openInBambuConnect: vi.fn(async () => undefined),
};
const setPrinting = vi.fn();
const setConnectGuide = vi.fn();
const dispatch = vi.fn();
const part = { id: 1, name: "vaso", filament: 1 } as PlateObject;
const shared: { state: SlicerState; activeProjectTabId: string } = { state: initialState(), activeProjectTabId: "a" };
vi.mock("../../SlicerContext", () => ({ useSlicer: () => ({ ...shared, actions, dispatch }) }));
vi.mock("../ShellContext", () => ({ useShell: () => ({ setPrinting, setConnectGuide }) }));

const { BrixGuide } = await import("./BrixGuide");

const click = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
const answerAll = async () => {
  act(openGuide);
  await click(new RegExp(t.guide.purposes.display.label));
  await click(new RegExp(t.guide.tastes.extreme.label));
};

describe("Brix's questions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    act(closeGuide);
    shared.activeProjectTabId = "a";
    shared.state = { ...initialState(), view: "prepare", objects: [part] };
  });

  it("asks when a part arrives, without taking the keyboard", () => {
    render(<BrixGuide />);
    act(askAboutNewParts);
    expect(screen.getByRole("heading", { name: t.guide.purposeQuestion })).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
  });

  it("stays quiet when told to, and still answers when called", () => {
    setHelp("ask", false);
    render(<BrixGuide />);
    act(askAboutNewParts);
    expect(screen.queryByRole("region")).toBeNull();
    act(openGuide);
    expect(screen.getByRole("region", { name: t.guide.region })).toBeTruthy();
  });

  it("slices what was asked for first, then its neighbours, and prints the one chosen", async () => {
    render(<BrixGuide />);
    await answerAll();
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(actions.guideSlice).toHaveBeenCalledTimes(3));
    expect(actions.guideSlice.mock.calls.map(([, r]) => r.taste)).toEqual(["extreme", "balanced", "beautiful"]);
    expect(screen.getByRole("radio", { name: new RegExp(t.guide.tastes.extreme.label) })).toBeChecked();
    expect(dialog.textContent).toContain(t.guide.reasons.supportsOff);

    await userEvent.click(screen.getByRole("radio", { name: new RegExp(t.guide.tastes.balanced.label) }));
    await waitFor(() => expect(screen.getByRole("button", { name: t.guide.print })).toBeEnabled());
    await click(t.guide.print);
    expect(actions.guideChoose).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ taste: "balanced" }), resultOf(recipe("balanced")));
    expect(setPrinting).toHaveBeenCalledWith("guided");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("takes what else matters and works it out again, one against the other", async () => {
    render(<BrixGuide />);
    await answerAll();
    await click(t.guide.wishes.strong);
    await waitFor(() => expect(actions.guidePlan).toHaveBeenLastCalledWith({ purpose: "display", taste: "extreme", wishes: ["strong"] }));
    await click(t.guide.wishes.light);
    await waitFor(() => expect(actions.guidePlan).toHaveBeenLastCalledWith({ purpose: "display", taste: "extreme", wishes: ["light"] }));
    expect(screen.getByRole("button", { name: t.guide.wishes.light })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: t.guide.wishes.strong })).toHaveAttribute("aria-pressed", "false");
    // Offered for this open part; easy supports, only where there are supports.
    expect(screen.getByRole("button", { name: t.guide.wishes.water })).toBeTruthy();
    expect(screen.queryByRole("button", { name: t.guide.wishes.release })).toBeNull();
  });

  it("puts supports under what the slice shows starting in the air, before showing it", async () => {
    setHelp("compare", false);
    propped.mockImplementationOnce((r) => ({ ...r, reasons: [{ id: "propped" }] }));
    actions.guideSlice.mockImplementationOnce(async (_, r) => ({ ...resultOf(r), summary: { ...resultOf(r).summary, floatingStarts: [4] } }) as SliceResult);
    render(<BrixGuide />);
    await answerAll();
    await waitFor(() => expect(actions.guideChoose).toHaveBeenCalled());
    expect(actions.guideSlice).toHaveBeenCalledTimes(2);
    expect(actions.guideChoose.mock.calls[0]![1]).toMatchObject({ reasons: [{ id: "propped" }] });
  });

  it("offers the loaded spool that takes the heat", async () => {
    actions.guidePlan.mockImplementation(async (a) => ({ ...planFor(a), cautions: [{ id: "heat", material: "PLA", celsius: 55, better: { slot: 3, material: "PETG" } }] }));
    render(<BrixGuide />);
    await answerAll();
    await userEvent.click(await screen.findByRole("button", { name: t.guide.wishes.useInstead("PETG") }));
    expect(dispatch).toHaveBeenCalledWith({ type: "setObjectFilament", ids: [1], filament: 3 });
    actions.guidePlan.mockImplementation(async (a) => planFor(a));
  });

  it("hands the file to Bambu Connect when the printer has no cloud here", async () => {
    const machine = { name: "Bambu Lab A1 0.4 nozzle", cloud: false, gcode3mf: true };
    shared.state = { ...shared.state, setup: { machine } as unknown as SlicerState["setup"] };
    render(<BrixGuide />);
    await answerAll();
    await waitFor(() => expect(screen.getByRole("button", { name: t.printer.bambuConnect })).toBeEnabled());
    // Known to be installed: straight there. Otherwise, what to install comes first.
    localStorage.setItem("brixell.bambuConnect.installed", "1");
    await click(t.printer.bambuConnect);
    expect(actions.openInBambuConnect).toHaveBeenCalled();
    expect(setConnectGuide).not.toHaveBeenCalledWith(true);
    expect(setPrinting).not.toHaveBeenCalled();
  });

  it("says what to install before the first plate goes to Bambu Connect", async () => {
    const machine = { name: "Bambu Lab A1 0.4 nozzle", cloud: false, gcode3mf: true };
    shared.state = { ...shared.state, setup: { machine } as unknown as SlicerState["setup"] };
    render(<BrixGuide />);
    await answerAll();
    await waitFor(() => expect(screen.getByRole("button", { name: t.printer.bambuConnect })).toBeEnabled());
    await click(t.printer.bambuConnect);
    expect(setConnectGuide).toHaveBeenCalledWith(true);
    expect(actions.openInBambuConnect).not.toHaveBeenCalled();
  });

  it("stops the slice under way when closed", async () => {
    actions.guideSlice.mockImplementationOnce(() => new Promise(() => undefined));
    render(<BrixGuide />);
    await answerAll();
    await waitFor(() => expect(actions.guideSlice).toHaveBeenCalled());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(cancelSlice).toHaveBeenCalled());
    expect(actions.guideChoose).not.toHaveBeenCalled();
  });

  it("goes straight to what was asked for without the comparison", async () => {
    setHelp("compare", false);
    render(<BrixGuide />);
    await answerAll();
    await waitFor(() => expect(actions.guideChoose).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ taste: "extreme" }), expect.anything()));
    expect(actions.guideSlice).toHaveBeenCalledTimes(1);
    expect(success).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("decides from the part alone, and offers the same again to compare", async () => {
    actions.guidePlan.mockImplementation(async (a) => ({ ...planFor(a), facts: { slopedShare: 0, holeMm: 5 } }) as unknown as GuidePlan);
    render(<BrixGuide />);
    act(openGuide);
    await click(new RegExp(t.guide.alone.label));
    await waitFor(() => expect(actions.guideChoose).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ taste: "balanced" }), resultOf(recipe("balanced"))));
    expect(actions.guidePlan).toHaveBeenLastCalledWith({ purpose: "use", taste: "balanced", wishes: [] });
    expect(success).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ description: t.guide.alone.signs.holes }));
    expect(screen.queryByRole("dialog")).toBeNull();
    act(openGuide);
    expect(screen.getByRole("button", { name: t.guide.again(t.guide.purposes.use.label, t.guide.tastes.balanced.label) })).toBeTruthy();
    actions.guidePlan.mockImplementation(async (a) => planFor(a));
  });

  it("gives the quick one the layers of the next when taller ones took longer", async () => {
    const swifter = vi.fn(() => ({ ...recipe("fast"), process: "balanced" }));
    actions.guidePlan.mockImplementation(async (a) => ({ ...planFor(a), recipes: (["fast", "balanced", "beautiful"] as const).map(recipe), swifter }) as unknown as GuidePlan);
    const minutes: Record<string, number> = { "fast/fast": 120, "balanced/balanced": 100, "beautiful/beautiful": 130, "fast/balanced": 95 };
    actions.guideSlice.mockImplementation(async (_, r) => ({ ...resultOf(r), summary: { ...resultOf(r).summary, printSeconds: minutes[`${r.taste}/${r.process}`]! * 60 } }) as SliceResult);
    render(<BrixGuide />);
    act(openGuide);
    await click(new RegExp(t.guide.purposes.use.label));
    await click(new RegExp(t.guide.tastes.fast.label));
    await waitFor(() => expect(actions.guideSlice).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(screen.getByRole("button", { name: t.guide.print })).toBeEnabled());
    await waitFor(() => expect(screen.getByRole("radio", { name: new RegExp(t.guide.tastes.fast.label) }).textContent).toContain(formatDuration(95 * 60)));
    await click(t.guide.print);
    expect(actions.guideChoose).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ taste: "fast", process: "balanced" }), expect.anything());
    actions.guidePlan.mockImplementation(async (a) => planFor(a));
    actions.guideSlice.mockImplementation(async (_, r) => resultOf(r));
  });

  it("offers to shrink a part that does not fit", async () => {
    actions.guidePlan.mockImplementation(async (a) => ({ ...planFor(a), recipes: [], misfits: [1] }));
    render(<BrixGuide />);
    await answerAll();
    await userEvent.click(await screen.findByRole("button", { name: t.guide.shrink }));
    expect(actions.scaleObjectToFit).toHaveBeenCalledWith(1);
    await waitFor(() => expect(actions.guidePlan).toHaveBeenCalledTimes(2));
    actions.guidePlan.mockImplementation(async (a) => planFor(a));
  });

  it("remembers the last answers and leaves when the plate changes", async () => {
    const { rerender } = render(<BrixGuide />);
    await answerAll();
    act(openGuide);
    expect(screen.getByRole("button", { name: t.guide.again(t.guide.purposes.display.label, t.guide.tastes.extreme.label) })).toBeTruthy();
    shared.state = { ...shared.state, plate: 1 };
    rerender(<BrixGuide />);
    await waitFor(() => expect(screen.queryByRole("region")).toBeNull());
  });
});
