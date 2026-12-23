import { ArrowLeft, ArrowRight } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/i18n/pt-BR";
import { BRIXELL_EASE } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { useSlicer } from "../SlicerContext";
import { BrixFace } from "./Brix";

const STEPS = ["idea", "count", "plan", "swap", "resume"] as const;
type Step = (typeof STEPS)[number];
type Paint = "height" | "mixed";

/** Layers of the part in the drawing. */
const LAYERS = 20;
/** The color changes above this layer in the "by height" drawing. */
const CHANGE_AT = 12;

/** Lesson on printing in several colors by swapping the spool. Can be skipped at any step. */
export function SwapTutorial({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">{open && <Lesson onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

function Lesson({ onClose }: { onClose: () => void }) {
  const { state } = useSlicer();
  const reduced = Boolean(useReducedMotion());
  const [at, setAt] = useState(0);
  const [paint, setPaint] = useState<Paint>("height");
  const l = t.manualSwap.tutorial;
  const step = STEPS[at]!;
  const last = at === STEPS.length - 1;
  const colors: [string, string] = [state.slots[0]?.color ?? "#f2f2f2", state.slots[1]?.color ?? "#d9480f"];
  const bambu = /bambu/i.test(state.setup?.machine.name ?? "");
  const go = (to: number) => setAt(Math.min(STEPS.length - 1, Math.max(0, to)));

  return (
    <div
      className="contents"
      onKeyDown={(e) => {
        // The arrows inside the two-way choice pick a drawing, not a step.
        if ((e.target as HTMLElement).closest("[role=radiogroup]")) return;
        if (e.key === "ArrowRight") go(at + 1);
        else if (e.key === "ArrowLeft") go(at - 1);
      }}
    >
      <DialogBody className="grid grid-cols-[260px_1fr] gap-6 pt-6 max-[640px]:grid-cols-1">
        <Scene step={step} paint={step === "count" ? paint : "height"} colors={colors} reduced={reduced} />
        <div className="flex min-h-[19rem] flex-col pr-8">
          <p className="mb-2 flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
            <BrixFace size={28} />
            {l.step(at + 1, STEPS.length)}
          </p>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={step}
              initial={reduced ? false : { opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={reduced ? undefined : { opacity: 0, x: -8, transition: { duration: 0.1 } }}
              transition={{ duration: 0.22, ease: BRIXELL_EASE }}
              className="flex flex-col gap-3"
              aria-live="polite"
            >
              <DialogTitle className="text-balance">{l.steps[step].title}</DialogTitle>
              <DialogDescription className={cn(step === "swap" && "sr-only")}>{l.steps[step].body || l.steps[step].title}</DialogDescription>
              {step === "count" && <PaintChoice value={paint} onChange={setPaint} />}
              {step === "swap" && (
                <>
                  <ol className="flex flex-col gap-2.5 text-sm">
                    {l.swapSteps.map((text, i) => (
                      <li key={i} className="flex gap-2.5">
                        <span
                          aria-hidden="true"
                          className="font-num mt-px flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-2xs font-semibold text-primary"
                        >
                          {i + 1}
                        </span>
                        <span className="text-pretty">{text}</span>
                      </li>
                    ))}
                  </ol>
                  {bambu && <p className="text-xs text-pretty text-muted-foreground">{l.bambu}</p>}
                  <p className="text-xs text-pretty text-muted-foreground">{l.wait}</p>
                </>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </DialogBody>
      <DialogFooter className="grid grid-cols-[1fr_auto_1fr]">
        <Button variant="ghost" onClick={onClose} className={cn("justify-self-start", last && "invisible")}>
          {l.skip}
        </Button>
        <span aria-hidden="true" className="flex gap-1.5">
          {STEPS.map((s, i) => (
            <span
              key={s}
              className={cn("h-1.5 rounded-full transition-[width,background-color] duration-200", i === at ? "w-5 bg-primary" : "w-1.5 bg-foreground/20")}
            />
          ))}
        </span>
        <span className="flex justify-end gap-2">
          <Button variant="outline" disabled={at === 0} onClick={() => go(at - 1)}>
            <ArrowLeft />
            {l.back}
          </Button>
          <Button autoFocus onClick={() => (last ? onClose() : go(at + 1))}>
            {last ? l.done : l.next}
            {!last && <ArrowRight />}
          </Button>
        </span>
      </DialogFooter>
    </div>
  );
}

function PaintChoice({ value, onChange }: { value: Paint; onChange: (p: Paint) => void }) {
  const l = t.manualSwap.tutorial;
  const options: { id: Paint; label: string; swaps: number }[] = [
    { id: "height", label: l.byHeight, swaps: 1 },
    { id: "mixed", label: l.mixed, swaps: LAYERS },
  ];
  return (
    <>
      <div role="radiogroup" aria-label={l.steps.count.title} className="flex flex-col gap-2">
        {options.map((o) => (
          <label
            key={o.id}
            className={cn(
              "flex items-center gap-3 rounded-2xl border border-border px-3.5 py-2.5 text-sm transition-colors duration-150 hover:bg-accent/60 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring",
              value === o.id && "border-primary/50 bg-primary/8",
            )}
          >
            <input type="radio" name="swap-paint" className="sr-only" checked={value === o.id} onChange={() => onChange(o.id)} />
            <span className="flex-1 font-medium">{o.label}</span>
            <span className={cn("font-num text-xs tabular-nums", o.swaps > 6 ? "font-semibold text-destructive" : "text-success")}>{l.swaps(o.swaps)}</span>
          </label>
        ))}
      </div>
      <p className="min-h-10 text-xs text-pretty text-muted-foreground">{value === "height" ? l.heightHint : l.mixedHint}</p>
    </>
  );
}

/** How much of the part is printed at each step. */
const PRINTED: Record<Step, number> = { idea: LAYERS, count: LAYERS, plan: LAYERS, swap: CHANGE_AT, resume: LAYERS };
const LAYER_H = 5;
const BED_Y = 196;
const PART = { x: 86, w: 88 };

/** The printer, drawn small: spool, head and a part that grows. Decorative; the text says it all. */
function Scene({ step, paint, colors, reduced }: { step: Step; paint: Paint; colors: [string, string]; reduced: boolean }) {
  const printed = PRINTED[step];
  const parked = step === "swap";
  const top = BED_Y - printed * LAYER_H;
  const swapped = step === "swap" || step === "resume";
  const loaded = swapped ? colors[1] : colors[0];
  const move = reduced ? { duration: 0 } : { duration: 0.5, ease: BRIXELL_EASE };
  const head = parked ? { x: 206, y: 84 } : { x: PART.x + PART.w / 2, y: top - 6 };

  return (
    <div className="flex items-center justify-center rounded-3xl bg-foreground/[0.04]">
      <svg viewBox="0 0 260 240" aria-hidden="true" className="h-auto w-full text-foreground">
        {/* Frame and bed */}
        <path
          d="M30 216V44a10 10 0 0 1 10-10h180a10 10 0 0 1 10 10v172"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.22"
          strokeWidth="7"
          strokeLinecap="round"
        />
        <rect x="52" y={BED_Y} width="156" height="8" rx="3" fill="currentColor" fillOpacity="0.4" />
        <rect x="22" y="212" width="216" height="10" rx="5" fill="currentColor" fillOpacity="0.22" />

        {/* Part, layer by layer */}
        {Array.from({ length: LAYERS }, (_, i) => {
          const y = BED_Y - (i + 1) * LAYER_H;
          const second = paint === "mixed" ? PART.w / 2 : i >= CHANGE_AT ? PART.w : 0;
          return (
            <motion.g
              key={i}
              initial={false}
              animate={{ opacity: i < printed ? 1 : 0 }}
              transition={reduced ? { duration: 0 } : { duration: 0.16, delay: i < printed ? Math.max(0, i - CHANGE_AT) * 0.05 : 0 }}
            >
              <rect
                x={PART.x}
                y={y}
                width={PART.w}
                height={LAYER_H - 0.7}
                rx="1.4"
                fill={colors[0]}
                stroke="currentColor"
                strokeOpacity="0.18"
                strokeWidth="0.6"
              />
              <motion.rect
                y={y}
                height={LAYER_H - 0.7}
                rx="1.4"
                fill={colors[1]}
                initial={false}
                animate={{ x: PART.x + PART.w - second, width: second }}
                transition={reduced ? { duration: 0 } : { duration: 0.25, delay: i * 0.012, ease: BRIXELL_EASE }}
              />
            </motion.g>
          );
        })}

        {/* Where the print stops, in the plan */}
        <motion.g initial={false} animate={{ opacity: step === "plan" ? 1 : 0 }} transition={move}>
          <line
            x1="60"
            x2="200"
            y1={BED_Y - CHANGE_AT * LAYER_H}
            y2={BED_Y - CHANGE_AT * LAYER_H}
            stroke="var(--primary)"
            strokeWidth="1.8"
            strokeDasharray="5 4"
          />
          <circle cx="60" cy={BED_Y - CHANGE_AT * LAYER_H} r="6" fill="var(--primary)" />
          <path
            d={`M58 ${BED_Y - CHANGE_AT * LAYER_H - 2.6}v5.2M62 ${BED_Y - CHANGE_AT * LAYER_H - 2.6}v5.2`}
            stroke="var(--primary-foreground)"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </motion.g>

        {/* Spools: the one in use hangs on top, the other waits */}
        <Spool x={62} color={colors[0]} away={swapped} transition={move} />
        <Spool x={62} color={colors[1]} away={!swapped} transition={move} />

        {/* Head */}
        <motion.g initial={false} animate={head} transition={move}>
          <path
            d="M-15 -34h30a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4h-8l-4 9h-6l-4-9h-8a4 4 0 0 1-4-4v-14a4 4 0 0 1 4-4Z"
            fill="var(--background)"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="2"
          />
          <motion.circle cy="-23" r="4" initial={false} animate={{ fill: loaded }} transition={move} stroke="currentColor" strokeOpacity="0.35" />
          {/* What is pushed out until the new color runs clean */}
          <motion.path
            d="M0 -2c0 8 7 7 5 14s-9 5-7 13"
            fill="none"
            stroke={colors[1]}
            strokeWidth="3"
            strokeLinecap="round"
            initial={false}
            animate={{ pathLength: parked ? 1 : 0, opacity: parked ? 1 : 0 }}
            transition={reduced ? { duration: 0 } : { duration: parked ? 0.9 : 0.12, delay: parked ? 0.45 : 0 }}
          />
        </motion.g>
      </svg>
    </div>
  );
}

function Spool({ x, color, away, transition }: { x: number; color: string; away: boolean; transition: object }) {
  return (
    <motion.g initial={false} animate={{ x, y: away ? -30 : 34, opacity: away ? 0 : 1 }} transition={transition}>
      <circle r="19" fill={color} stroke="currentColor" strokeOpacity="0.4" strokeWidth="2.5" />
      <circle r="12" fill="none" stroke="currentColor" strokeOpacity="0.18" />
      <circle r="6" fill="var(--background)" stroke="currentColor" strokeOpacity="0.4" strokeWidth="2" />
    </motion.g>
  );
}
