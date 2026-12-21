import { FlaskConical } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/i18n/pt-BR";
import { cn } from "@/lib/utils";
import { asAppError } from "../api";
import { CALIBRATIONS, DEFAULT_SWEEPS, sweepValues, type CalibrationKind, type Sweep } from "../calibration";
import { errorMessage } from "../errors";
import { useSlicer } from "../SlicerContext";
import { NumberField } from "./NumberField";

const DIGITS: Record<CalibrationKind, number> = { temperature: 0, flow: 0, pressureAdvance: 3, retraction: 2, maxSpeed: 1 };

/** Orca's Calibration menu: pick a test, its range, and put it on the plate. */
export function CalibrationDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { actions } = useSlicer();
  const [kind, setKind] = useState<CalibrationKind>("temperature");
  const [sweeps, setSweeps] = useState(DEFAULT_SWEEPS);
  const [busy, setBusy] = useState(false);
  const sweep = sweeps[kind];
  const c = t.calibration;
  const put = (patch: Partial<Sweep>) => setSweeps((all) => ({ ...all, [kind]: { ...all[kind], ...patch } }));
  const count = sweepValues(sweep).length;

  const run = async () => {
    setBusy(true);
    try {
      await actions.addCalibration(kind, sweep);
      toast.success(c.added, { description: c.read[kind] });
      onClose();
    } catch (err) {
      toast.error(errorMessage(asAppError(err)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex w-[min(560px,94vw)] flex-col gap-4 overflow-y-auto p-6">
        <div className="flex flex-col gap-1 pr-8">
          <div className="flex items-center gap-2">
            <FlaskConical className="size-5 text-muted-foreground" />
            <DialogTitle>{c.title}</DialogTitle>
          </div>
          <DialogDescription>{c.description}</DialogDescription>
        </div>

        <div role="radiogroup" aria-label={c.title} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {CALIBRATIONS.map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              onClick={() => setKind(k)}
              className={cn(
                "rounded-lg border border-border/80 bg-transparent px-3 py-2 text-left text-sm transition-colors hover:border-border-strong hover:bg-accent/55 dark:bg-white/[0.015] dark:hover:bg-white/[0.04]",
                kind === k && "border-foreground/22 bg-accent/85 font-medium text-foreground dark:border-white/[0.16] dark:bg-white/[0.08]",
              )}
            >
              {c.kinds[k]}
            </button>
          ))}
        </div>

        <p className="text-sm text-muted-foreground">{c.explain[kind]}</p>

        <div className="grid grid-cols-3 gap-3">
          <NumberField label={c.start} unit={c.units[kind]} digits={DIGITS[kind]} value={sweep.start} onCommit={(start) => put({ start })} />
          <NumberField label={c.end} unit={c.units[kind]} digits={DIGITS[kind]} value={sweep.end} onCommit={(end) => put({ end })} />
          <NumberField label={c.step} unit={c.units[kind]} digits={DIGITS[kind]} min={0} value={sweep.step} onCommit={(step) => put({ step: Math.abs(step) })} />
        </div>
        <p className="text-xs text-muted-foreground">
          {c.steps(count)} {c.read[kind]}
        </p>
        <p className="text-xs text-muted-foreground">{c.plateNote}</p>

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button variant="ghost" className="rounded-full" onClick={onClose}>
            {c.cancel}
          </Button>
          <Button className="rounded-full px-5" onClick={() => void run()} disabled={busy || count < 2}>
            <FlaskConical />
            {c.add}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
