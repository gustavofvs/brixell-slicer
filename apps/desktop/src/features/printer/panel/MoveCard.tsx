import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, ChevronUp, Home, Move, Unlock } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { cn } from "@/lib/utils";
import type { PrinterAction } from "../cloudApi";
import { Card } from "./Card";

type Act = (key: string, action: PrinterAction, done?: string) => Promise<boolean>;

const STEPS = [1, 10, 50] as const;

function PadButton({ label, onClick, disabled, className, children }: { label: string; onClick: () => void; disabled: boolean; className?: string; children: React.ReactNode }) {
  return (
    <Hint label={label}>
      <button
        type="button"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        className={cn(
          "flex items-center justify-center rounded-xl text-muted-foreground transition-[background-color,color,transform] duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring active:scale-95 disabled:pointer-events-none disabled:opacity-40",
          className,
        )}
      >
        {children}
      </button>
    </Hint>
  );
}

/** Jog the head like on the printer screen, in small fixed steps only. */
export function MoveCard({ printing, online, pending, act }: { printing: boolean; online: boolean; pending: Record<string, boolean>; act: Act }) {
  const [step, setStep] = useState<(typeof STEPS)[number]>(10);
  const locked = printing || !online || !!pending.move;
  const move = (axis: "x" | "y" | "z", sign: 1 | -1) => void act("move", { kind: "move", axis, mm: sign * step });

  return (
    <Card title={t.panel.move} icon={Move} className="xl:col-span-5">
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground">{t.panel.step}</span>
        <div className="flex gap-1 rounded-lg bg-muted p-0.5" role="radiogroup" aria-label={t.panel.step}>
          {STEPS.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={step === s}
              onClick={() => setStep(s)}
              className={cn(
                "rounded-md px-3 py-1 text-xs font-medium tabular-nums transition-colors",
                step === s ? "bg-card text-foreground shadow-card" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {s} mm
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-center gap-6">
        {/* X/Y pad: Y away from you is up, like looking at the bed from the front. */}
        <div className="relative grid size-40 grid-cols-3 grid-rows-3 rounded-full border border-border bg-muted/40 p-1.5">
          <span />
          <PadButton label="Y +" disabled={locked} onClick={() => move("y", 1)}>
            <ArrowUp className="size-4" />
          </PadButton>
          <span />
          <PadButton label="X −" disabled={locked} onClick={() => move("x", -1)}>
            <ArrowLeft className="size-4" />
          </PadButton>
          <PadButton label={t.panel.homeXy} disabled={locked} className="rounded-full bg-card shadow-card" onClick={() => void act("move", { kind: "home", axis: "xy" })}>
            <Home className="size-4" />
          </PadButton>
          <PadButton label="X +" disabled={locked} onClick={() => move("x", 1)}>
            <ArrowRight className="size-4" />
          </PadButton>
          <span />
          <PadButton label="Y −" disabled={locked} onClick={() => move("y", -1)}>
            <ArrowDown className="size-4" />
          </PadButton>
          <span />
        </div>

        <div className="flex h-40 w-12 flex-col items-stretch gap-1 rounded-full border border-border bg-muted/40 p-1.5">
          <PadButton label={t.panel.zUp} disabled={locked} className="flex-1" onClick={() => move("z", 1)}>
            <ChevronUp className="size-4" />
          </PadButton>
          <PadButton label={t.panel.homeZ} disabled={locked} className="flex-1 rounded-full bg-card shadow-card" onClick={() => void act("move", { kind: "home", axis: "z" })}>
            <span className="text-[11px] font-semibold">Z</span>
          </PadButton>
          <PadButton label={t.panel.zDown} disabled={locked} className="flex-1" onClick={() => move("z", -1)}>
            <ChevronDown className="size-4" />
          </PadButton>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{printing ? t.panel.moveBusy : t.panel.moveHint}</p>
        <Button size="xs" variant="ghost" disabled={locked} onClick={() => void act("move", { kind: "motorsOff" }, t.panel.motorsOffSent)}>
          <Unlock />
          {t.panel.motorsOff}
        </Button>
      </div>
    </Card>
  );
}
