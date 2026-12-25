import { ArrowLeft, ArrowRight, Loader2 } from "@/components/icons";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useRef, useState, type ReactNode } from "react";
import { LanguageMenu } from "@/components/LanguageMenu";
import { RevealWords } from "@/components/glass/Reveal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RadioCard, RadioDot, RadioGroup } from "@/components/ui/radio-group";
import { t } from "@/i18n";
import { BRIXELL_EASE } from "@/lib/motion";
import { useBrixellAccount } from "../accounts/BrixellAccount";
import type { BrixGesture } from "../slicer/brixMotion";
import { signalBrix } from "../slicer/brixSignals";
import { errorMessage } from "../slicer/errors";
import { useSlicer } from "../slicer/SlicerContext";
import type { Level } from "../slicer/state";
import { LayerProgress } from "./LayerProgress";
import { LookOptions } from "./LookOptions";
import { LookPreview } from "./LookPreview";
import { cleanName, endLesson, lessonName, saveLessonName, STAGE_STEPS, startTour, type StageStep } from "./lesson";
import { PlateStage } from "./PlateStage";
import { PrinterPicker } from "./PrinterPicker";
import { shortModel } from "./printerModels";
import { LESSON_LAYERS } from "./tourSteps";

const L = () => t.lesson;
const DEFAULT_BED: [number, number] = [250, 250];
const GESTURE: Record<StageStep, BrixGesture> = { hello: "wave", account: "smile", printer: "look", level: "smile", look: "look" };

/** The opening of the lesson, over the whole window: who you are, your account, your printer, how much you know, how the app looks. */
export function WelcomeStage() {
  const { state, dispatch, actions, printers, setupError } = useSlicer();
  const { account, signIn, cancelSignIn, refresh } = useBrixellAccount();
  const reduced = Boolean(useReducedMotion());
  const [index, setIndex] = useState(0);
  const [name, setName] = useState(lessonName);
  const title = useRef<HTMLHeadingElement>(null);
  const step = STAGE_STEPS[index]!;
  const machine = state.setup?.machine;
  const who = name.trim();

  const go = (to: number) => {
    const next = STAGE_STEPS[to];
    if (!next) {
      dispatch({ type: "setView", view: "prepare" });
      startTour();
      return;
    }
    setIndex(to);
    signalBrix(GESTURE[next]);
  };
  const forward = () => go(index + 1);

  const connect = async () => {
    if (await signIn()) signalBrix("cheer");
  };
  const waiting = account.kind === "signedOut" && account.waiting;
  const accountError = account.kind === "unreachable" ? account.error : account.kind === "signedOut" ? account.error : null;

  let heading: string;
  let body: ReactNode;
  let next: ReactNode = (
    <Button size="lg" className="h-12 px-6" onClick={forward}>
      {L().next}
      <ArrowRight />
    </Button>
  );
  if (step === "hello") {
    heading = L().hello.title;
    body = (
      <form
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          forward();
        }}
      >
        <Lead>{L().hello.text}</Lead>
        <label className="flex max-w-sm flex-col gap-2 text-sm font-medium">
          {L().hello.name}
          <Input
            value={name}
            onChange={(e) => {
              const clean = cleanName(e.target.value);
              setName(clean);
              saveLessonName(clean);
            }}
            placeholder={L().hello.namePlaceholder}
            autoComplete="given-name"
            spellCheck={false}
            className="h-12 rounded-2xl px-4 text-lg font-normal"
          />
        </label>
      </form>
    );
    next = (
      <Button size="lg" className="h-12 px-6" onClick={forward}>
        {L().hello.start}
        <ArrowRight />
      </Button>
    );
  } else if (step === "account") {
    const inside = account.kind === "signedIn";
    heading = inside ? L().account.inTitle : L().account.title(who);
    body = (
      <>
        <Lead>{inside ? L().account.inText : account.kind === "off" ? L().account.off : L().account.text}</Lead>
        <p role="status" className="mt-4 min-h-5 text-sm text-pretty text-muted-foreground">
          {waiting ? t.accounts.brixellWaiting : accountError ? <span className="text-destructive">{accountError}</span> : null}
        </p>
      </>
    );
    if (account.kind === "signedOut" || account.kind === "unreachable" || account.kind === "checking")
      next = (
        <>
          <Button variant="ghost" size="lg" className="h-12" onClick={() => {
            if (waiting) cancelSignIn();
            forward();
          }}>
            {t.accounts.later}
          </Button>
          {waiting ? (
            <Button variant="outline" size="lg" className="h-12 px-6" onClick={cancelSignIn}>
              <Loader2 className="animate-spin" />
              {t.accounts.brixellCancel}
            </Button>
          ) : account.kind === "unreachable" ? (
            <Button size="lg" className="h-12 px-6" onClick={() => void refresh()}>
              {t.accounts.brixellRetry}
            </Button>
          ) : (
            <Button size="lg" className="h-12 px-6" disabled={account.kind === "checking"} onClick={() => void connect()}>
              {account.kind === "checking" && <Loader2 className="animate-spin" />}
              {t.accounts.brixellSignIn}
            </Button>
          )}
        </>
      );
  } else if (step === "printer") {
    heading = L().printer.title;
    body = (
      <>
        <Lead>{L().printer.text}</Lead>
        {setupError && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {errorMessage(setupError)}
          </p>
        )}
        <PrinterPicker
          printers={printers}
          value={machine?.name}
          onChange={(picked) => {
            void actions.choosePrinter(picked);
            signalBrix("hop");
          }}
          className="mt-5 min-h-0 flex-1"
        />
      </>
    );
  } else if (step === "level") {
    heading = L().level.title;
    body = (
      <>
        <Lead>{L().level.text}</Lead>
        <RadioGroup
          aria-label={L().level.title}
          value={state.level}
          onValueChange={(level) => dispatch({ type: "setLevel", level: level as Level })}
          className="mt-6 max-w-lg gap-3"
        >
          {(["simple", "advanced"] as const).map((level) => (
            <RadioCard key={level} value={level} className="flex-row items-start gap-4 rounded-2xl px-5 py-4">
              <span className="flex-1">
                <span className="block text-base font-semibold">{L().level[level].label}</span>
                <span className="mt-0.5 block text-sm text-pretty text-muted-foreground">{L().level[level].detail}</span>
              </span>
              <span className="mt-1">
                <RadioDot />
              </span>
            </RadioCard>
          ))}
        </RadioGroup>
      </>
    );
  } else {
    heading = L().look.title;
    body = (
      <>
        <Lead>{L().look.text}</Lead>
        <LookOptions />
      </>
    );
    next = (
      <Button size="lg" className="h-12 px-6" onClick={forward}>
        {L().look.go}
        <ArrowRight />
      </Button>
    );
  }

  return (
    <DialogPrimitive.Root open>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          // The app's shortcuts sleep under the opening.
          onKeyDown={(e) => e.stopPropagation()}
          className="hero fixed inset-0 z-[60] grid grid-cols-[minmax(0,5fr)_minmax(0,6fr)] outline-none"
        >
          <div data-tauri-drag-region className="absolute inset-x-0 top-0 h-14" />
          <div className="absolute top-3 right-4 z-10 flex items-center gap-1">
            {/* Only on the first step: changing the language draws the lesson again from the start. */}
            {index === 0 && <LanguageMenu />}
            <Button variant="ghost" onClick={endLesson}>
              {L().skip}
            </Button>
          </div>

          <div className="flex min-w-0 items-center justify-center overflow-hidden pl-6">
            {step === "look" ? <LookPreview /> : <PlateStage bed={machine?.bedSize ?? DEFAULT_BED} label={index >= 2 && machine ? shortModel(machine) : L().plateLabel} name={who} gesture="wave" />}
          </div>

          <main className="flex min-h-0 flex-col justify-center py-16 pr-16 pl-8 [@media(max-height:760px)]:py-10">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={step}
                className="flex min-h-0 flex-col"
                initial={reduced ? { opacity: 0 } : { opacity: 0, x: 28 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: reduced ? 0 : -16, transition: { duration: 0.14 } }}
                transition={{ duration: 0.38, ease: BRIXELL_EASE }}
                onAnimationComplete={() => {
                  // A new step is read out, but never takes the field someone is typing in.
                  if (document.activeElement === document.body || document.activeElement?.tagName === "BUTTON") title.current?.focus({ preventScroll: true });
                }}
              >
                <DialogPrimitive.Title
                  ref={title}
                  tabIndex={-1}
                  className="max-w-[16ch] text-[clamp(2.25rem,3.9vw,3.5rem)] leading-[1.02] font-medium tracking-[-0.04em] text-balance outline-none"
                >
                  <RevealWords text={heading} />
                </DialogPrimitive.Title>
                {body}
              </motion.div>
            </AnimatePresence>

            <div className="mt-9 flex shrink-0 items-center gap-2 [@media(max-height:760px)]:mt-5">
              <LayerProgress done={index + 1} total={LESSON_LAYERS} className="mr-4" />
              <span className="sr-only">{L().progress(index + 1, STAGE_STEPS.length)}</span>
              {index > 0 && (
                <Button variant="ghost" size="lg" className="h-12" onClick={() => go(index - 1)}>
                  <ArrowLeft />
                  {L().back}
                </Button>
              )}
              {next}
            </div>
          </main>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Lead({ children }: { children: ReactNode }) {
  return <p className="mt-4 max-w-[52ch] text-lg leading-relaxed text-pretty text-foreground/75">{children}</p>;
}
