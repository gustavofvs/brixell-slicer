import { toast } from "sonner";
import { t } from "@/i18n";
import { useBambuPrinters } from "../../printer/bambuApi";
import { hasBambuConnect, setBambuConnect } from "../../printer/bambu/ConnectGuide";
import { modelKey } from "../../printer/mapping";
import { useSendTo } from "../../plugins/sendTo";
import { asAppError } from "../api";
import { errorMessage } from "../errors";
import { useSlicer } from "../SlicerContext";
import { useShell, type PrintWindow } from "./ShellContext";

/** How a sliced plate leaves the app for the printer chosen: a plugin the person picked, or the printer's own way (for most, only a file). */
export function usePrintOut() {
  const { state, actions } = useSlicer();
  const { setPrinting, setConnectGuide } = useShell();
  const machine = state.setup?.machine;
  const { choices, plugin } = useSendTo(machine);
  // A linked Bambu Lab of this model takes the plate directly; without one, Bambu Lab's own program does.
  const linked = !!useBambuPrinters()?.some((p) => machine && modelKey(p.model) === modelKey(machine.model));
  const own = !machine || machine.cloud ? "cloud" : machine.gcode3mf ? (linked ? "local" : "bambu") : "file";
  const way = plugin ? "plugin" : own;
  const failed = (e: unknown) => void toast.error(errorMessage(asAppError(e)));

  const save = () =>
    void actions.saveGcode().then((ok) => {
      if (!ok) return;
      const stops = state.slice.status === "done" ? (state.slice.result.summary.swaps?.length ?? 0) : 0;
      toast.success(t.slice.exported, stops > 0 ? { description: t.manualSwap.exported(stops) } : undefined);
    }, failed);

  const handToConnect = () => {
    setConnectGuide(false);
    setBambuConnect(true);
    // The system says nothing when Bambu Connect is not there, so the way back to the steps stays at hand.
    void actions.openInBambuConnect().then(
      () =>
        void toast.success(t.printer.bambuOpened, {
          description: t.printer.bambuOpenedHint,
          duration: 10_000,
          action: { label: t.bambu.connect.how, onClick: () => setConnectGuide(true) },
          // Beside this much text the button would leave it a word a line.
          classNames: { toast: "flex-wrap", content: "!basis-[80%]", actionButton: "!ml-6" },
        }),
      (e: unknown) => {
        failed(e);
        if (asAppError(e).code !== "bambuConnectMissing") return;
        setBambuConnect(false);
        setConnectGuide(true);
      },
    );
  };
  // The first time, what to install comes first.
  const openBambuConnect = () => (hasBambuConnect() ? handToConnect() : setConnectGuide(true));

  const print = (how: PrintWindow) => {
    if (way === "cloud" || way === "local" || way === "plugin") setPrinting(how);
    else if (way === "bambu") openBambuConnect();
    else save();
  };

  /** For the button that ends a guided setup. */
  const label = way === "cloud" || way === "local" || way === "plugin" ? t.guide.print : way === "bambu" ? t.printer.bambuConnect : t.slice.export;

  return { way, own, plugin, choices, label, save, print, openBambuConnect, handToConnect } as const;
}
