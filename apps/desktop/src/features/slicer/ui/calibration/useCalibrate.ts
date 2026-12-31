import { useSlicer } from "../../SlicerContext";
import { allSetups, sharedSetup } from "../../state";
import { api } from "../../api";
import { CALIBRATED_FIELD, calibratedValue } from "../../calibration";
import { answerRun, reopenRun, type CalibrationRun } from "../../calibrationRuns";
import { t } from "@/i18n";
import { saveProfile } from "../profiles";

export interface Calibrated {
  value: number;
  before: number | undefined;
  /** The profile it went into. */
  filament: string;
  undo: () => Promise<void>;
}

/** Keeps the level the person chose in the filament, on a copy of their own when the profile came with the app. */
export function useCalibrate() {
  const { state, actions, dispatch } = useSlicer();

  return async (run: CalibrationRun, level: number): Promise<Calibrated | null> => {
    const field = CALIBRATED_FIELD[run.kind];
    const value = calibratedValue(run.kind, run.levels[level]!.value, run.before);
    const profile = await api.profile("filament", run.filament);
    const mine = (state.setup?.filaments ?? []).filter((f) => f.user).map((f) => f.name);
    const name = profile.user ? profile.name : t.profiles.defaultName(profile.name, mine);
    const saved = await saveProfile("filament", profile.name, name, { [field]: value });
    if (!saved) return null;
    await actions.profilesChanged(undefined, saved.name);

    const here = state.setup?.machine.name === run.machine;
    const uses = (slot: number) => state.slots[slot]?.filament === run.filament;
    const slot = !here ? -1 : uses(run.slot) ? run.slot : state.slots.findIndex((_, i) => uses(i));
    const copied = saved.name !== profile.name;
    if (copied && slot >= 0) dispatch({ type: "setSlot", slot, patch: { filament: saved.name } });
    // What Brix changed for this project was a guess; this was measured.
    if ([sharedSetup(state), ...allSetups(state)].some((own) => own?.tuning[saved.name])) dispatch({ type: "clearTuning", filament: saved.name, everywhere: true });
    answerRun(run.id, value, saved.name);

    const old = profile.values[field];
    const before = typeof old === "number" ? old : run.before;
    return {
      value,
      before,
      filament: saved.name,
      undo: async () => {
        if (copied) {
          if (slot >= 0) dispatch({ type: "setSlot", slot, patch: { filament: run.filament } });
          await api.deleteUserProfile("filament", saved.name);
        } else if (before !== undefined) {
          await api.saveUserProfile("filament", saved.name, saved.name, { [field]: before }, true);
        }
        await actions.profilesChanged(undefined, copied ? run.filament : saved.name);
        reopenRun(run.id);
      },
    };
  };
}
