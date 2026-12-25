import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { allPrints, forgetAll, noteCalibration, noteJob, notePrint } from "../../../learn/prints";
import { api } from "../../api";
import { allRuns, closeCalibration, keepRun, newRun, openCalibration, waitingRuns } from "../../calibrationRuns";
import { sweepFor } from "../../calibration";
import { SlicerProvider, useSlicer } from "../../SlicerContext";
import type { PrinterSetup, ProfileDetail } from "../../types";
import { testSetup } from "../fixtures";
import { CalibrationHost } from "./CalibrationDialog";

const c = t.calibration;
const NAME = "PLA Basic";
const setup: PrinterSetup = {
  ...testSetup,
  filaments: testSetup.filaments.map((f) => (f.name === NAME ? { ...f, nozzleTemp: 220, nozzleRange: [190, 230] } : f)),
};
const pla = setup.filaments.find((f) => f.name === NAME)!;
const profile = (over: Partial<ProfileDetail>): ProfileDetail => ({ name: NAME, kind: "filament", user: false, base: null, values: { nozzle_temperature: 220 }, fields: [], ...over });

function Slot() {
  const { state } = useSlicer();
  return <output>{state.slots[0]?.filament}</output>;
}

function show() {
  return render(
    <TooltipProvider>
      <SlicerProvider setup={setup}>
        <Slot />
        <CalibrationHost />
      </SlicerProvider>
    </TooltipProvider>,
  );
}

const temperature = () => newRun("temperature", sweepFor("temperature", pla), setup.machine.name, pla, 0, "#22aa44");
const click = async (name: string | RegExp) => userEvent.click(await screen.findByRole("button", { name }));

describe("calibrating a filament", () => {
  beforeEach(() => {
    localStorage.clear();
    forgetAll();
    act(closeCalibration);
    vi.restoreAllMocks();
    vi.spyOn(api, "listPrinters").mockResolvedValue([setup.machine]);
    vi.spyOn(api, "printerSetup").mockImplementation(async () => ({ ...setup, filaments: [...setup.filaments, { ...pla, name: saved, user: true, nozzleTemp: 205 }] }));
  });
  const saved = t.profiles.defaultName(NAME, []);

  it("starts from what is wrong with the print and shows what to look for", async () => {
    show();
    act(() => openCalibration());
    await click(new RegExp(c.problems.temperature));
    expect(await screen.findByText(new RegExp(c.range(8, "230 °C", "195 °C").replace(/[.]/g, "\\.")))).toBeTruthy();
    for (const sign of c.signs.temperature) expect(screen.getByText(sign)).toBeTruthy();
    expect(screen.getByRole("button", { name: c.prepare })).toBeEnabled();
  });

  it("keeps the level pointed at in a copy of the filament, and takes it back", async () => {
    vi.spyOn(api, "profile").mockResolvedValue(profile({}));
    const save = vi.spyOn(api, "saveUserProfile").mockResolvedValue(profile({ name: saved, user: true }));
    const remove = vi.spyOn(api, "deleteUserProfile").mockResolvedValue(undefined);
    keepRun(temperature());
    show();
    const id = allRuns()[0]!.id;
    act(() => openCalibration({ run: id }));
    expect(await screen.findByRole("button", { name: c.use })).toBeDisabled();
    await userEvent.click(screen.getByRole("radio", { name: "205 °C" }));
    await click(c.use);
    expect(await screen.findByText(c.savedTitle.temperature("205 °C"))).toBeTruthy();
    expect(save).toHaveBeenCalledWith("filament", NAME, saved, { nozzle_temperature: 205 });
    await waitFor(() => expect(document.querySelector("output")).toHaveTextContent(saved));
    expect(waitingRuns(allRuns())).toEqual([]);

    await click(c.undo);
    await waitFor(() => expect(remove).toHaveBeenCalledWith("filament", saved));
    expect(document.querySelector("output")).toHaveTextContent(NAME);
    expect(waitingRuns(allRuns())).toHaveLength(1);
  });

  it("changes the person's own profile in place, and puts the old value back", async () => {
    vi.spyOn(api, "profile").mockResolvedValue(profile({ user: true, values: { nozzle_temperature: 215 } }));
    const save = vi.spyOn(api, "saveUserProfile").mockResolvedValue(profile({ user: true }));
    keepRun(temperature());
    show();
    act(() => openCalibration({ run: allRuns()[0]!.id }));
    await userEvent.click(await screen.findByRole("radio", { name: "210 °C" }));
    await click(c.use);
    await click(c.undo);
    expect(save.mock.calls.map((call) => call.slice(1, 4))).toEqual([
      [NAME, NAME, { nozzle_temperature: 210 }],
      [NAME, NAME, { nozzle_temperature: 215 }],
    ]);
  });

  it("keeps the answer waiting when saving fails", async () => {
    vi.spyOn(api, "profile").mockRejectedValue({ code: "profileSave", detail: "" });
    keepRun(temperature());
    show();
    act(() => openCalibration({ run: allRuns()[0]!.id }));
    await userEvent.click(await screen.findByRole("radio", { name: "210 °C" }));
    await click(c.use);
    await waitFor(() => expect(screen.getByRole("button", { name: c.use })).toBeEnabled());
    expect(waitingRuns(allRuns())).toHaveLength(1);
  });

  it("follows the print of the test and stops asking once it is read or given up", async () => {
    const run = temperature();
    keepRun(run);
    noteCalibration("/t.gcode", run.id, { name: "torre", machine: setup.machine.name, printSeconds: 60 });
    notePrint("/t.gcode", 7);
    noteJob(7, { projectId: 3, name: "torre", state: "finished" });
    expect(allPrints()[0]).toMatchObject({ calibration: run.id, state: "finished", answer: null });
    show();
    act(() => openCalibration());
    await click(c.forget);
    expect(allRuns()).toEqual([]);
    expect(allPrints()[0]?.answer).not.toBeNull();
  });

  it("has the newest test of a kind take the place of the one before", () => {
    keepRun(temperature());
    keepRun(temperature());
    expect(allRuns()).toHaveLength(1);
  });

  it("reads a test without numbers by its height", async () => {
    vi.spyOn(api, "profile").mockResolvedValue(profile({}));
    const save = vi.spyOn(api, "saveUserProfile").mockResolvedValue(profile({ name: saved, user: true }));
    keepRun(newRun("pressureAdvance", { start: 0, end: 0.1, step: 0.002 }, setup.machine.name, pla, 0, "#22aa44"));
    show();
    act(() => openCalibration({ run: allRuns()[0]!.id }));
    await userEvent.type(await screen.findByRole("textbox"), "{Backspace}20.4{Enter}");
    await click(c.use);
    await waitFor(() => expect(save).toHaveBeenCalledWith("filament", NAME, saved, { pressure_advance: 0.04 }));
  });
});
