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

const key = "glass size-14 rounded-2xl text-foreground hover:bg-accent [&_svg]:size-6!";

export function AxisControlCard({ online, busy, onMove, onHomeAll, onDisengage }: AxisControlCardProps) {
  const [step, setStep] = useState<number>(10);
  const [working, setWorking] = useState(false);
  const tx = t.printer.workbench.axis;

  const locked = !online || busy;
  const lockMessage = !online ? tx.lockedOffline : busy ? tx.lockedBusy : null;

  const run = async (fn: () => Promise<void>) => {
    setWorking(true);
    try {
      await fn();
    } finally {
      setWorking(false);
    }
  };

  const jog = (axis: MoveAxis, direction: MoveDirection, label: string, Icon: typeof ArrowUp, className?: string) => (
    <Button
      variant="ghost"
      className={cn(key, className)}
      disabled={locked || working}
      aria-label={label}
      onClick={() => void run(() => onMove(axis, direction, step))}
    >
      <Icon />
    </Button>
  );

  return (
    <section className="flex flex-col gap-4">
      {lockMessage && (
        <p className="rounded-lg bg-muted px-4 py-2.5 text-sm" role="status">
          {lockMessage}
        </p>
      )}

      {/* Seen from above, like the plate in the slicer: X left and right, Y front and back, Z beside it. */}
      <div className="stage flex flex-wrap items-stretch justify-center gap-x-16 gap-y-8 rounded-2xl border border-border px-6 py-10">
        <div className="flex flex-col items-center gap-3">
          <div
            role="group"
            aria-label={tx.xyLabel}
            className="relative grid size-72 grid-cols-3 place-items-center rounded-2xl border border-foreground/20 bg-foreground/[0.04] p-4"
            style={{
              backgroundImage:
                "linear-gradient(to right, color-mix(in oklab, var(--foreground) 10%, transparent) 1px, transparent 1px), linear-gradient(to bottom, color-mix(in oklab, var(--foreground) 10%, transparent) 1px, transparent 1px)",
              backgroundSize: "36px 36px",
            }}
          >
            {jog("y", "positive", "+Y", ArrowUp, "col-start-2")}
            {jog("x", "negative", "-X", ArrowLeft, "col-start-1 row-start-2")}
            <Button
              variant="ghost"
              className={cn(key, "col-start-2 row-start-2")}
              disabled={locked || working}
              aria-label={tx.homeXy}
              title={tx.homeXy}
              onClick={() => void run(() => onMove("xy", "home", 0))}
            >
              <Home />
            </Button>
            {jog("x", "positive", "+X", ArrowRight, "col-start-3 row-start-2")}
            {jog("y", "negative", "-Y", ArrowDown, "col-start-2 row-start-3")}
          </div>
          <p className="text-sm text-foreground/80">{tx.xyCaption}</p>
        </div>

        <div className="flex flex-col items-center gap-3">
          <div
            role="group"
            aria-label={tx.zLabel}
            className="flex h-72 flex-col items-center justify-between rounded-2xl border border-foreground/20 bg-foreground/[0.04] p-4"
          >
            {jog("z", "positive", "+Z", ArrowUp)}
            <Button
              variant="ghost"
              className={key}
              disabled={locked || working}
              aria-label={tx.homeZ}
              title={tx.homeZ}
              onClick={() => void run(() => onMove("z", "home", 0))}
            >
              <Home />
            </Button>
            {jog("z", "negative", "-Z", ArrowDown)}
          </div>
          <p className="text-sm text-foreground/80">{tx.zCaption}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2" role="group" aria-label={tx.step}>
          <span className="text-sm text-muted-foreground">{tx.step}</span>
          {STEPS.map((s) => (
            <Button
              key={s}
              size="sm"
              variant="ghost"
              aria-pressed={step === s}
              disabled={locked || working}
              className={cn("tabular-nums", pillBtn(step === s ? "active" : "default"))}
              onClick={() => setStep(s)}
            >
              {s} mm
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" className={pillBtn()} disabled={locked || working} title={tx.disengageHint} onClick={() => void run(onDisengage)}>
            <Unplug />
            {tx.disengage}
          </Button>
          <Button size="sm" variant="ghost" className={pillBtn()} disabled={locked || working} onClick={() => void run(onHomeAll)}>
            <Home />
            {tx.homeAll}
          </Button>
        </div>
      </div>
    </section>
  );
}
