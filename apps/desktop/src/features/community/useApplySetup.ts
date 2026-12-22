import { useCallback } from "react";
import { toast } from "sonner";
import { t } from "@/i18n/pt-BR";
import { api } from "../slicer/api";
import { useSlicer } from "../slicer/SlicerContext";
import { communityApi, type SharedSetup } from "./api";

/** Saves a shared setup among the person's profiles and, with `use`, puts it on the plate. */
export function useApplySetup() {
  const { state, dispatch, actions } = useSlicer();
  const machine = state.setup?.machine.name;
  return useCallback(
    async (id: string | null, setup: SharedSetup, use: boolean) => {
      const saved = await communityApi.install(id, setup);
      if (!use) {
        await actions.profilesChanged();
        toast.success(t.community.didInstall(saved.process));
        return;
      }
      // Made for another printer: the plate changes to that one.
      const here = await api.printerSetup(machine);
      const fits = here.processes.some((p) => p.name === saved.process);
      await actions.profilesChanged(fits ? undefined : setup.printer);
      dispatch({ type: "useSetup", process: saved.process, filament: saved.filament ?? undefined });
      dispatch({ type: "setView", view: "prepare" });
      toast.success(t.community.using(saved.process));
    },
    [machine, actions, dispatch],
  );
}
