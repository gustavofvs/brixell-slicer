import { toast } from "sonner";
import { t } from "@/i18n/pt-BR";
import { asAppError } from "../api";
import { errorMessage } from "../errors";
import { useSlicer } from "../SlicerContext";
import { useShell, type PrintWindow } from "./ShellContext";

/** How a sliced plate leaves the app for the printer chosen: most have no way in from here but a file. */
export function usePrintOut() {
  const { state, actions } = useSlicer();
  const { setPrinting } = useShell();
  const machine = state.setup?.machine;
  const way = !machine || machine.cloud ? "cloud" : machine.gcode3mf ? "bambu" : "file";
  const failed = (e: unknown) => void toast.error(errorMessage(asAppError(e)));

  const save = () =>
    void actions.saveGcode().then((ok) => {
      if (!ok) return;
      const stops = state.slice.status === "done" ? (state.slice.result.summary.swaps?.length ?? 0) : 0;
      toast.success(t.slice.exported, stops > 0 ? { description: t.manualSwap.exported(stops) } : undefined);
    }, failed);

  // The system says nothing when Bambu Connect is not installed, so the message covers that too.
  const openBambuConnect = () =>
    void actions.openInBambuConnect().then(() => void toast.success(t.printer.bambuOpened, { description: t.printer.bambuOpenedHint }), failed);

  const print = (how: PrintWindow) => {
    if (way === "cloud") setPrinting(how);
    else if (way === "bambu") openBambuConnect();
    else save();
  };

  /** For the button that ends a guided setup. */
  const label = way === "cloud" ? t.guide.print : way === "bambu" ? t.printer.bambuConnect : t.slice.export;

  return { way, label, save, print } as const;
}
