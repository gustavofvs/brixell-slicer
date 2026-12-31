import { motion } from "motion/react";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, ChevronDown, CircleCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { useHelp } from "@/lib/helpPrefs";
import { tabPanelTransition } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { asAppError } from "../../api";
import { calibrationHeight, calibrationLevels, CALIBRATIONS, calibratedValue, currentValue, levelAt, sweepFor, sweepValues, type CalibrationKind, type Sweep } from "../../calibration";
import { closeCalibration, forgetRun, keepRun, lastAnswer, newRun, useCalibrationRequest, useRuns, waitingRuns, type CalibrationRequest, type CalibrationRun } from "../../calibrationRuns";
import { CALIBRATION_DIGITS, calibrationValueText, profileValueText } from "../../calibrationText";
import { errorMessage } from "../../errors";
import { useSlicer } from "../../SlicerContext";
import { severalFilaments } from "../../state";
import { BrixFace } from "../Brix";
import { NumberField } from "../NumberField";
import { GOOD_SKETCH, Sketch } from "./Sketch";
import { TestPicture } from "./TestPicture";
import { useCalibrate, type Calibrated } from "./useCalibrate";

const LIMITS: Record<CalibrationKind, [number, number]> = {
  temperature: [150, 350],
  flow: [-40, 40],
  pressureAdvance: [0, 2],
  retraction: [0, 10],
  maxSpeed: [0.5, 60],
};

const plainName = (filament: string) => filament.replace(/ @.*$/, "");

type Step =
  | { at: "choose" }
  | { at: "test"; kind: CalibrationKind }
  | { at: "read"; run: CalibrationRun }
  | { at: "none"; run: CalibrationRun }
  | { at: "done"; run: CalibrationRun; level: number; result: Calibrated };

/** The calibration window: what is wrong, a test for it, and pointing at the level that came out best. */
export function CalibrationHost() {
  const request = useCalibrationRequest();
  return (
    <Dialog open={request !== null} onOpenChange={(o) => !o && closeCalibration()}>
      <DialogContent className="w-[min(720px,94vw)]">{request && <Calibration request={request} />}</DialogContent>
    </Dialog>
  );
}

function Calibration({ request }: { request: CalibrationRequest }) {
  const { state } = useSlicer();
  const runs = useRuns();
  const [step, setStep] = useState<Step>(() => {
    const run = runs.find((r) => r.id === request.run);
    return run ? { at: "read", run } : request.kind ? { at: "test", kind: request.kind } : { at: "choose" };
  });
  const [slot, setSlot] = useState(0);
  const choose = () => setStep({ at: "choose" });
  const test = (kind: CalibrationKind) => setStep({ at: "test", kind });
  const used = Math.min(slot, state.slots.length - 1);

  switch (step.at) {
    case "choose":
      return <Choose slot={used} onSlot={setSlot} onTest={test} onRead={(run) => setStep({ at: "read", run })} />;
    case "test":
      return <Test key={`${step.kind}:${used}`} kind={step.kind} slot={used} onSlot={setSlot} onBack={choose} />;
    case "read":
      return (
        <Read
          run={step.run}
          onBack={choose}
          onNone={() => setStep({ at: "none", run: step.run })}
          onDone={(level, result) => setStep({ at: "done", run: step.run, level, result })}
        />
      );
    case "none":
      return (
        <None
          run={step.run}
          onBack={() => setStep({ at: "read", run: step.run })}
          onTest={(kind) => {
            forgetRun(step.run.id);
            setSlot(step.run.slot);
            test(kind);
          }}
        />
      );
    case "done":
      return (
        <Done
          {...step}
          onUndone={() => setStep({ at: "read", run: step.run })}
          onTest={(kind) => {
            const now = state.slots.findIndex((s) => s.filament === step.result.filament);
            if (now >= 0) setSlot(now);
            test(kind);
          }}
        />
      );
  }
}

/** The printer's own G-code sets pressure advance on a Bambu Lab, so a value here would do nothing. */
function useTests(): CalibrationKind[] {
  const { state } = useSlicer();
  return state.setup?.machine.gcode3mf ? CALIBRATIONS.filter((k) => k !== "pressureAdvance") : CALIBRATIONS;
}

function useNextTest() {
  const { state } = useSlicer();
  const runs = useRuns();
  const tests = useTests();
  const machine = state.setup?.machine.name ?? "";
  return (filament: string | undefined) => tests.find((k) => !filament || lastAnswer(runs, k, filament, machine) === undefined);
}

function Slots({ slot, onSlot }: { slot: number; onSlot: (slot: number) => void }) {
  const { state } = useSlicer();
  if (!severalFilaments(state) || state.slots.length < 2) return null;
  return (
    <div role="radiogroup" aria-label={t.calibration.which} className="flex flex-wrap items-center gap-1.5">
      <span className="mb-0.5 basis-full text-sm font-semibold">{t.calibration.which}</span>
      {state.slots.map((s, i) => (
        <button
          key={i}
          type="button"
          role="radio"
          aria-checked={slot === i}
          onClick={() => onSlot(i)}
          className={cn(
            "flex h-8 items-center gap-2 rounded-full bg-foreground/[0.05] pr-3 pl-2 text-sm outline-none transition-[background-color,transform] duration-150 hover:bg-foreground/[0.1] focus-visible:outline-2 focus-visible:outline-ring active:scale-[0.97]",
            slot === i && "bg-foreground text-background hover:bg-foreground/90",
          )}
        >
          <span aria-hidden="true" className="size-4 rounded-full ring-1 ring-border-strong ring-inset" style={{ background: s.color }} />
          <span className="tabular-nums">{i + 1}</span>
          <span className="max-w-40 truncate">{plainName(s.filament)}</span>
        </button>
      ))}
    </div>
  );
}

function Choose({ slot, onSlot, onTest, onRead }: { slot: number; onSlot: (slot: number) => void; onTest: (kind: CalibrationKind) => void; onRead: (run: CalibrationRun) => void }) {
  const { state } = useSlicer();
  const runs = useRuns();
  const tests = useTests();
  const nextTest = useNextTest();
  const c = t.calibration;
  const filament = state.slots[slot]?.filament;
  const machine = state.setup?.machine.name ?? "";
  const next = nextTest(filament);
  const [first, ...others] = [next, ...tests.filter((k) => k !== next)].filter((k) => k !== undefined);
  const waiting = waitingRuns(runs);

  return (
    <>
      <DialogHeader>
        <DialogTitle>{c.title}</DialogTitle>
        <DialogDescription>{c.description}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 pb-6">
        {waiting.map((run) => (
          <section key={run.id} aria-label={c.kinds[run.kind]} className="flex flex-wrap items-center gap-3 rounded-2xl bg-primary/10 p-3 pl-4">
            <span aria-hidden="true" className="size-5 shrink-0 rounded-full ring-1 ring-border-strong ring-inset" style={{ background: run.color }} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{c.waiting(c.kinds[run.kind])}</p>
              <p className="truncate text-xs text-muted-foreground">{plainName(run.filament)}</p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => forgetRun(run.id)}>
              {c.forget}
            </Button>
            <Button size="sm" onClick={() => onRead(run)}>
              {c.pick}
            </Button>
          </section>
        ))}
        <Slots slot={slot} onSlot={onSlot} />
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{c.question}</h3>
          {[first, ...others].map((k) => {
            if (!k) return null;
            const answer = filament === undefined ? undefined : lastAnswer(runs, k, filament, machine);
            const lead = k === next;
            return (
              <button
                key={k}
                type="button"
                onClick={() => onTest(k)}
                className={cn(
                  "flex items-center gap-4 rounded-2xl bg-foreground/[0.04] py-2.5 pr-4 pl-3 text-left outline-none transition-[background-color,transform] duration-150 hover:bg-foreground/[0.08] focus-visible:outline-2 focus-visible:outline-ring active:scale-[0.99]",
                  lead && "bg-foreground/[0.08] hover:bg-foreground/[0.12]",
                )}
              >
                <Sketch kind={k} which={k === "maxSpeed" ? 2 : 0} className="h-11 w-15 shrink-0 text-foreground/70" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{c.problems[k]}</span>
                  <span className="block text-xs text-muted-foreground">{c.solves[k]}</span>
                </span>
                {answer !== undefined ? (
                  <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                    <CircleCheck className="size-4 text-success" />
                    {profileValueText(k, answer)}
                  </span>
                ) : (
                  lead && <span className="shrink-0 rounded-full bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground">{k === tests[0] ? c.startHere : c.next}</span>
                )}
              </button>
            );
          })}
        </div>
      </DialogBody>
    </>
  );
}

/** Title with the way back. */
function StepHeader({ title, text, onBack }: { title: string; text: string; onBack: () => void }) {
  return (
    <DialogHeader>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-label={t.calibration.back}
          onClick={onBack}
          className="-ml-1.5 flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ArrowLeft className="size-4" />
        </button>
        <DialogTitle>{title}</DialogTitle>
      </div>
      <DialogDescription>{text}</DialogDescription>
    </DialogHeader>
  );
}

/** The three drawings of what to look for, the good one marked. */
function Signs({ kind }: { kind: CalibrationKind }) {
  return (
    <ul className="grid grid-cols-3 gap-2">
      {([0, 1, 2] as const).map((i) => {
        const good = GOOD_SKETCH[kind] === i;
        return (
          <li key={i} className={cn("flex flex-col items-center gap-1.5 rounded-2xl bg-foreground/[0.04] px-2 py-3 text-center text-xs text-muted-foreground", good && "bg-success/12 font-medium text-foreground")}>
            <Sketch kind={kind} which={i} className="h-13 w-18" />
            <span className="flex items-start gap-1 text-balance">
              {good && <CircleCheck className="mt-px size-3.5 shrink-0 text-success" />}
              {t.calibration.signs[kind][i]}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Test({ kind, slot, onSlot, onBack }: { kind: CalibrationKind; slot: number; onSlot: (slot: number) => void; onBack: () => void }) {
  const { state, actions } = useSlicer();
  const c = t.calibration;
  const spool = state.slots[slot];
  const filament = state.setup?.filaments.find((f) => f.name === spool?.filament);
  const [sweep, setSweep] = useState<Sweep>(() => sweepFor(kind, filament, state.setup?.machine));
  const [busy, setBusy] = useState(false);
  const levels = calibrationLevels(kind, sweep);
  const [min, max] = LIMITS[kind];
  const digits = CALIBRATION_DIGITS[kind];
  const now = filament && currentValue(kind, filament);

  const prepare = async () => {
    if (!state.setup || !filament || !spool) return;
    setBusy(true);
    try {
      const run = newRun(kind, sweep, state.setup.machine.name, filament, slot, spool.color);
      if (!(await actions.addCalibration(kind, sweep, slot, run.id))) return;
      keepRun(run);
      closeCalibration();
      toast.success(c.prepared, { description: c.preparedHint, duration: 10_000 });
      await actions.slice();
    } catch (err) {
      toast.error(errorMessage(asAppError(err)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <StepHeader title={c.kinds[kind]} text={c.prints[kind]} onBack={onBack} />
      <DialogBody className="flex flex-col gap-4">
        <Slots slot={slot} onSlot={onSlot} />
        <motion.div {...tabPanelTransition} className="grid grid-cols-[13rem_minmax(0,1fr)] items-center gap-6 max-[620px]:grid-cols-1">
          <div className="flex justify-center py-2">
            <TestPicture kind={kind} levels={levels} color={spool?.color ?? "#cccccc"} height={calibrationHeight(kind, levels.length)} />
          </div>
          <div className="flex flex-col gap-3">
            <h3 className="text-sm font-semibold">{c.lookFor}</h3>
            <Signs kind={kind} />
            <p className="text-sm text-pretty text-muted-foreground">
              {c.range(levels.length, calibrationValueText(kind, levels[0]!.value), calibrationValueText(kind, levels.at(-1)!.value))}
              {now !== undefined && ` ${c.today(profileValueText(kind, now))}`}
            </p>
            <Collapsible>
              <CollapsibleTrigger className="group flex items-center gap-1 rounded-full text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
                {c.adjust}
                <ChevronDown className="size-3.5 transition-transform duration-200 group-data-[state=open]:rotate-180" />
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="grid grid-cols-3 gap-3 px-1 pt-3 pb-1">
                  {(["start", "end", "step"] as const).map((id) => (
                    <NumberField
                      key={id}
                      label={c[id]}
                      unit={c.units[kind]}
                      digits={digits}
                      step={id === "step" ? undefined : sweep.step}
                      min={id === "step" ? 10 ** -digits : min}
                      max={max}
                      value={sweep[id]}
                      onCommit={(v) => setSweep((s) => ({ ...s, [id]: v }))}
                    />
                  ))}
                </div>
              </CollapsibleContent>
            </Collapsible>
          </div>
        </motion.div>
      </DialogBody>
      <DialogFooter>
        <span className="mr-auto max-w-[44ch] text-xs text-pretty text-muted-foreground">{c.ownPlate}</span>
        <Button className="px-5" onClick={() => void prepare()} disabled={busy || !filament || sweepValues(sweep).length < 2}>
          {c.prepare}
        </Button>
      </DialogFooter>
    </>
  );
}

function Read({ run, onBack, onNone, onDone }: { run: CalibrationRun; onBack: () => void; onNone: () => void; onDone: (level: number, result: Calibrated) => void }) {
  const c = t.calibration;
  const calibrate = useCalibrate();
  const [level, setLevel] = useState<number | null>(null);
  const [height, setHeight] = useState(0);
  const [busy, setBusy] = useState(false);
  const { kind, levels } = run;
  const numbered = levels.every((l) => l.label !== "");

  const use = async () => {
    if (level === null) return;
    setBusy(true);
    try {
      const result = await calibrate(run, level);
      if (result) onDone(level, result);
    } catch (err) {
      toast.error(errorMessage(asAppError(err)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <StepHeader title={c.pickTitle[kind]} text={numbered ? c.pickHint : c.pickHeight} onBack={onBack} />
      <DialogBody>
        <motion.div {...tabPanelTransition} className="grid grid-cols-[13rem_minmax(0,1fr)] items-center gap-6 max-[620px]:grid-cols-1">
          <div className="flex justify-center py-3">
            <TestPicture kind={kind} levels={levels} color={run.color} height={run.height} chosen={level} onChoose={setLevel} />
          </div>
          <div className="flex flex-col gap-3">
            <Signs kind={kind} />
            {!numbered && (
              <NumberField
                label={c.height}
                unit="mm"
                digits={1}
                min={0}
                max={run.height}
                value={height}
                className="w-40"
                onCommit={(z) => {
                  setHeight(z);
                  setLevel(levelAt(levels, z));
                }}
              />
            )}
            <p aria-live="polite" className="min-h-10 text-sm text-pretty text-muted-foreground">
              {level !== null && (
                <span className="font-medium text-foreground">{c.willUse(profileValueText(kind, calibratedValue(kind, levels[level]!.value, run.before)))} </span>
              )}
              {run.before !== undefined && c.today(profileValueText(kind, run.before))}
              {level !== null && kind === "maxSpeed" && ` ${c.margin}`}
            </p>
          </div>
        </motion.div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" className="mr-auto" onClick={closeCalibration}>
          {c.notYet}
        </Button>
        <Button variant="ghost" onClick={onNone}>
          {c.none}
        </Button>
        <Button className="px-5" onClick={() => void use()} disabled={busy || level === null}>
          {c.use}
        </Button>
      </DialogFooter>
    </>
  );
}

/** No level was good: what usually helps, and the test to do after it. */
function None({ run, onBack, onTest }: { run: CalibrationRun; onBack: () => void; onTest: (kind: CalibrationKind) => void }) {
  const c = t.calibration;
  // Strings at every length are a matter of heat or damp, not of retraction.
  const other: CalibrationKind | null = run.kind === "retraction" ? "temperature" : run.kind === "temperature" ? "retraction" : null;
  return (
    <>
      <StepHeader title={c.none} text={c.noneText[run.kind]} onBack={onBack} />
      <DialogFooter>
        {other && (
          <Button variant="outline" onClick={() => onTest(other)}>
            {c.tryTest(c.kinds[other])}
          </Button>
        )}
        <Button onClick={() => onTest(run.kind)}>{c.repeat}</Button>
      </DialogFooter>
    </>
  );
}

function Done({ run, level, result, onUndone, onTest }: { run: CalibrationRun; level: number; result: Calibrated; onUndone: () => void; onTest: (kind: CalibrationKind) => void }) {
  const { state } = useSlicer();
  const mascot = useHelp("mascot");
  const nextTest = useNextTest();
  const [busy, setBusy] = useState(false);
  const c = t.calibration;
  const { kind } = run;
  const next = nextTest(result.filament);
  const saved = state.setup?.filaments.find((f) => f.name === result.filament);
  // The best level was the first or the last: the next range has to go past it to be worth printing.
  const again = saved && sweepValues(sweepFor(kind, saved, state.setup?.machine));
  const reach = again?.map((v) => (kind === "flow" ? calibratedValue(kind, v, result.value) : v)) ?? [];
  const tried = run.levels.map((l) => (kind === "flow" ? calibratedValue(kind, l.value, run.before) : l.value));
  const edge = tried[level] === Math.min(...tried) ? Math.min(...reach) < Math.min(...tried) : tried[level] === Math.max(...tried) && Math.max(...reach) > Math.max(...tried);

  const undo = async () => {
    setBusy(true);
    try {
      await result.undo();
      toast(c.undone);
      onUndone();
    } catch (err) {
      toast.error(errorMessage(asAppError(err)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <DialogHeader className="flex-row items-center gap-4">
        {mascot && <BrixFace size={72} mood="proud" live />}
        <div className="flex min-w-0 flex-col gap-1">
          <DialogTitle>{c.savedTitle[kind](profileValueText(kind, result.value))}</DialogTitle>
          <DialogDescription>
            {result.before !== undefined && `${c.before(profileValueText(kind, result.before))} `}
            {c.savedIn(plainName(result.filament))}
          </DialogDescription>
        </div>
      </DialogHeader>
      {(edge || next) && (
        <DialogBody className="flex flex-col gap-2">
          {edge ? (
            <Offer text={c.edge} action={c.repeat} onClick={() => onTest(kind)} />
          ) : (
            next && <Offer text={c.offerNext(c.problems[next])} action={c.tryTest(c.kinds[next])} onClick={() => onTest(next)} />
          )}
        </DialogBody>
      )}
      <DialogFooter>
        <Button variant="ghost" onClick={() => void undo()} disabled={busy}>
          {c.undo}
        </Button>
        <Button className="px-5" onClick={closeCalibration}>
          {c.finish}
        </Button>
      </DialogFooter>
    </>
  );
}

function Offer({ text, action, onClick }: { text: string; action: string; onClick: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-foreground/[0.05] p-3 pl-4">
      <p className="min-w-0 flex-1 text-sm text-pretty">{text}</p>
      <Button variant="secondary" size="sm" onClick={onClick}>
        {action}
      </Button>
    </div>
  );
}
