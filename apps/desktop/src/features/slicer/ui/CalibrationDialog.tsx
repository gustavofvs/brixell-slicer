import { FlaskConical } from "@/components/icons";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/i18n";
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
      <DialogContent className="w-[min(640px,94vw)]">
        <DialogHeader>
          <DialogTitle>{c.title}</DialogTitle>
          <DialogDescription>{c.description}</DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-4">
          <div role="radiogroup" aria-label={c.title} className="grid grid-cols-5 gap-2 max-[640px]:grid-cols-3">
            {CALIBRATIONS.map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                onClick={() => setKind(k)}
                className={cn(
                  "flex flex-col items-center gap-2 rounded-2xl border border-transparent bg-foreground/[0.04] px-2 pt-4 pb-3 text-center text-xs font-medium text-muted-foreground transition-[background-color,border-color,color,transform] duration-150 hover:bg-foreground/[0.07] hover:text-foreground active:scale-[0.97]",
                  kind === k && "border-primary bg-primary/10 text-foreground hover:bg-primary/12",
                )}
              >
                <CalibrationArt kind={k} />
                {c.kinds[k]}
              </button>
            ))}
          </div>

          <p className="text-sm text-muted-foreground">{c.explain[kind]}</p>

          <div className="grid grid-cols-3 gap-3">
            <NumberField label={c.start} unit={c.units[kind]} digits={DIGITS[kind]} value={sweep.start} onCommit={(start) => put({ start })} />
            <NumberField label={c.end} unit={c.units[kind]} digits={DIGITS[kind]} value={sweep.end} onCommit={(end) => put({ end })} />
            <NumberField
              label={c.step}
              unit={c.units[kind]}
              digits={DIGITS[kind]}
              min={0}
              value={sweep.step}
              onCommit={(step) => put({ step: Math.abs(step) })}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            {c.steps(count)} {c.read[kind]}
          </p>
          <p className="text-xs text-muted-foreground">{c.plateNote}</p>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {c.cancel}
          </Button>
          <Button className="px-5" onClick={() => void run()} disabled={busy || count < 2}>
            <FlaskConical />
            {c.add}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What each test looks like once printed. */
function CalibrationArt({ kind }: { kind: CalibrationKind }) {
  const line = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <svg viewBox="0 0 48 40" className="h-10 w-12" aria-hidden="true">
      {kind === "temperature" &&
        [0, 1, 2, 3].map((i) => (
          <rect key={i} x={16 - i} y={3 + i * 9} width={16 + i * 2} height={7.5} rx={1.5} fill="currentColor" opacity={0.35 + i * 0.2} />
        ))}
      {kind === "flow" &&
        [0, 1, 2].map((i) => <rect key={i} x={3 + i * 15} y={14} width={12} height={12} rx={2} fill="currentColor" opacity={0.35 + i * 0.3} />)}
      {kind === "pressureAdvance" && [0, 1, 2, 3].map((i) => <path key={i} d={`M${6 + i * 8} 32 V${8 + i} l12 -0 `} {...line} opacity={0.4 + i * 0.2} />)}
      {kind === "retraction" && (
        <>
          <rect x={8} y={8} width={8} height={27} rx={2} fill="currentColor" />
          <rect x={32} y={8} width={8} height={27} rx={2} fill="currentColor" />
          <path d="M16 13 Q24 18 32 13 M16 21 Q24 25 32 21" {...line} strokeWidth={1} opacity={0.6} />
        </>
      )}
      {kind === "maxSpeed" &&
        [0, 1, 2, 3, 4].map((i) => (
          <path key={i} d={`M${5 + i * 3} ${33 - i * 6.5} h${36 - i * 3}`} {...line} strokeWidth={3.5 - i * 0.5} opacity={0.95 - i * 0.12} />
        ))}
    </svg>
  );
}
