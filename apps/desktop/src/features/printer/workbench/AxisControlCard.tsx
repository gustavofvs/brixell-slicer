import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Home, Unplug } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n/pt-BR";
import { cn } from "@/lib/utils";
import type { MoveAxis, MoveDirection } from "../cloudApi";
import { pillBtn } from "./pillStyles";

interface AxisControlCardProps {
  online: boolean;
  busy: boolean;
  onMove: (axis: MoveAxis, direction: MoveDirection, distanceMm: number) => Promise<void>;
  onHomeAll: () => Promise<void>;
  onDisengage: () => Promise<void>;
}

const STEPS = [1, 10, 50] as const;

export function AxisControlCard({ online, busy, onMove, onHomeAll, onDisengage }: AxisControlCardProps) {
  const [step, setStep] = useState<number>(10);
  const [working, setWorking] = useState(false);

  const locked = !online || busy;
  const lockMessage = !online ? t.printer.workbench.axis.lockedOffline : busy ? t.printer.workbench.axis.lockedBusy : null;

  const run = async (fn: () => Promise<void>) => {
    setWorking(true);
    try {
      await fn();
    } finally {
      setWorking(false);
    }
  };

  return (
    <section className="flex flex-col gap-3.5 rounded-2xl border border-border bg-card p-5 shadow-card">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{t.printer.workbench.axis.title}</h2>
        <div className="flex items-center gap-1.5" role="group" aria-label={t.printer.workbench.axis.step}>
          {STEPS.map((s) => (
            <Button
              key={s}
              size="xs"
              variant="ghost"
              disabled={locked || working}
              className={cn("tabular-nums", pillBtn(step === s ? "active" : "default"))}
              onClick={() => setStep(s)}
            >
              {s} mm
            </Button>
          ))}
        </div>
      </div>

      {lockMessage && (
        <p className="rounded-xl border border-border px-3 py-2 text-xs text-muted-foreground" role="status">
          {lockMessage}
        </p>
      )}

      <div className="grid grid-cols-[1fr_auto] items-center gap-4 py-2">
        {/* XY D-pad */}
        <div className="grid grid-cols-3 justify-items-center gap-2" role="group" aria-label={t.printer.workbench.axis.xyLabel}>
          <span />
          <Button
            variant="ghost"
            size="icon-sm"
            className={pillBtn()}
            disabled={locked || working}
            aria-label="+Y"
            onClick={() => void run(() => onMove("y", "positive", step))}
          >
            <ArrowUp />
          </Button>
          <span />
          <Button
            variant="ghost"
            size="icon-sm"
            className={pillBtn()}
            disabled={locked || working}
            aria-label="-X"
            onClick={() => void run(() => onMove("x", "negative", step))}
          >
            <ArrowLeft />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className={pillBtn("active")}
            disabled={locked || working}
            aria-label={t.printer.workbench.axis.homeXy}
            onClick={() => void run(() => onMove("xy", "home", 0))}
          >
            <Home />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className={pillBtn()}
            disabled={locked || working}
            aria-label="+X"
            onClick={() => void run(() => onMove("x", "positive", step))}
          >
            <ArrowRight />
          </Button>
          <span />
          <Button
            variant="ghost"
            size="icon-sm"
            className={pillBtn()}
            disabled={locked || working}
            aria-label="-Y"
            onClick={() => void run(() => onMove("y", "negative", step))}
          >
            <ArrowDown />
          </Button>
          <span />
        </div>

        {/* Z column */}
        <div className="flex flex-col items-center gap-2 border-l border-border pl-5" role="group" aria-label={t.printer.workbench.axis.zLabel}>
          <Button
            variant="ghost"
            size="icon-sm"
            className={pillBtn()}
            disabled={locked || working}
            aria-label="+Z"
            onClick={() => void run(() => onMove("z", "positive", step))}
          >
            <ArrowUp />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className={pillBtn("active")}
            disabled={locked || working}
            aria-label={t.printer.workbench.axis.homeZ}
            onClick={() => void run(() => onMove("z", "home", 0))}
          >
            <span className="text-2xs font-semibold">Z</span>
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className={pillBtn()}
            disabled={locked || working}
            aria-label="-Z"
            onClick={() => void run(() => onMove("z", "negative", step))}
          >
            <ArrowDown />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <Button size="sm" variant="ghost" className={pillBtn("active")} disabled={locked || working} onClick={() => void run(onHomeAll)}>
          <Home />
          {t.printer.workbench.axis.homeAll}
        </Button>
        <Button size="sm" variant="ghost" className={pillBtn()} disabled={locked || working} onClick={() => void run(onDisengage)}>
          <Unplug />
          {t.printer.workbench.axis.disengage}
        </Button>
      </div>
    </section>
  );
}
