import { ArrowLeft, ArrowRight, Loader2, Plus, UserRound } from "@/components/icons";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useLens } from "@/components/glass/useLens";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { t } from "@/i18n";
import { BRIXELL_EASE } from "@/lib/motion";
import { modKeyLabel } from "@/lib/platform";
import { useAccounts } from "../accounts/AccountsContext";
import { asAppError } from "../slicer/api";
import { signalBrix } from "../slicer/brixSignals";
import { errorMessage } from "../slicer/errors";
import { defaultFont, loadFonts } from "../slicer/fonts";
import { useSlicer } from "../slicer/SlicerContext";
import { BrixFace } from "../slicer/ui/Brix";
import { LayerProgress } from "./LayerProgress";
import { cleanName, endLesson, goToTourStep, lessonName, resumeTour, saveLessonName, STAGE_STEPS, useTourIndex } from "./lesson";
import { placeCard, type Box } from "./placement";
import { vendorOf } from "./printerModels";
import { LESSON_LAYERS, stepFrom, TOUR, type LessonTarget } from "./tourSteps";

const L = () => t.lesson.tour;
const CARD_WIDTH = 348;
const BRIX = 104;
/** Brix stands on the card's top edge; this much of him is above it. */
const HEAD = 88;
/** Targets move when panels open and lists grow; looking this often is cheap and enough. */
const LOOK_MS = 150;
const RING_PAD = 6;
/** The name tag: capital letters 12 mm high, 1.6 mm over a 2 mm plate. */
const TAG = { size: 12, depth: 1.8, bold: true, italic: false, tag: 2 };

const find = (target: LessonTarget) => document.querySelector<HTMLElement>(`[data-lesson="${target}"]`);
const same = (a: Box | null, b: Box | null) =>
  a === b || (a !== null && b !== null && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height);

/** Follows an element on screen; null while it is not there. */
function useTargetBox(target: LessonTarget | undefined, reveal?: LessonTarget): Box | null {
  const [seen, setSeen] = useState<{ target: LessonTarget | undefined; box: Box | null }>({ target, box: null });
  useEffect(() => {
    let scrolled = false;
    const look = () => {
      const el = target ? find(target) : null;
      if (el && !scrolled) {
        scrolled = true;
        el.scrollIntoView({ block: "nearest" });
        if (reveal) find(reveal)?.scrollIntoView({ block: "nearest" });
      }
      const r = el?.getBoundingClientRect();
      const box = r && r.width > 0 ? clip({ left: r.left, top: r.top, width: r.width, height: r.height }) : null;
      setSeen((s) => (s.target === target && same(s.box, box) ? s : { target, box }));
    };
    const first = requestAnimationFrame(look);
    const timer = window.setInterval(look, LOOK_MS);
    window.addEventListener("resize", look);
    return () => {
      cancelAnimationFrame(first);
      window.clearInterval(timer);
      window.removeEventListener("resize", look);
    };
  }, [target, reveal]);
  return seen.target === target ? seen.box : null;
}

/** The part of a long panel that is inside the window. */
function clip(b: Box): Box {
  const top = Math.max(b.top, 0);
  return { ...b, top, height: Math.min(b.top + b.height, window.innerHeight - 10) - top };
}

/** Brix walks the person through the real app: they put a part on the plate, slice it and look around. */
export function GuidedTour() {
  const { state, dispatch, actions } = useSlicer();
  const accounts = useAccounts();
  const reduced = Boolean(useReducedMotion());
  const lens = useLens({ bezel: 18, strength: 34, blur: 12 });
  const index = useTourIndex();
  const [name, setName] = useState(lessonName);
  const [busy, setBusy] = useState(false);
  const [size, setSize] = useState({ width: CARD_WIDTH, height: 210 });
  const card = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const step = TOUR[index]!;

  const has = { part: state.objects.length > 0, slice: state.slice.status === "done" };
  const slicing = state.slice.status === "slicing";
  const failed = state.slice.status === "error" && step.id === "slice";
  const away = state.view !== step.view && !slicing;
  const box = useTargetBox(away || slicing ? undefined : step.target, step.reveal);
  const last = index === TOUR.length - 1;

  const show = (to: number) => {
    const next = TOUR[to]!;
    goToTourStep(to);
    if (state.view !== next.view) dispatch({ type: "setView", view: next.view });
  };
  const forward = () => (last ? finish() : show(stepFrom(index, 1, has)));
  // The card moves between steps, so this can be where "next" was: one tap undoes it.
  const skip = () => {
    endLesson();
    toast(t.lesson.skipped, { action: { label: t.lesson.resume, onClick: () => resumeTour(index) } });
  };
  const finish = () => {
    endLesson();
    // The Brix of the corner is on screen again by then.
    window.setTimeout(() => signalBrix("cheer"), 300);
  };

  // The person did what the step asked for: go on by itself.
  const before = useRef({ part: has.part, slice: state.slice });
  useEffect(() => {
    const was = before.current;
    before.current = { part: has.part, slice: state.slice };
    if (step.id === "name" && !was.part && has.part) {
      signalBrix("cheer");
      goToTourStep(TOUR.findIndex((s) => s.id === "plate"));
    } else if (was.slice.status === "slicing" && state.slice.status === "done" && index <= TOUR.findIndex((s) => s.id === "slice")) {
      goToTourStep(TOUR.findIndex((s) => s.id === "layers"));
      signalBrix("cheer");
    }
  }, [has.part, state.slice, step.id, index]);

  useLayoutEffect(() => {
    const el = card.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => setSize({ width: el.offsetWidth, height: el.offsetHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Read each step out, without taking the focus from a field or from the plate's keys.
  useEffect(() => {
    if (document.activeElement === document.body || card.current?.contains(document.activeElement)) title.current?.focus({ preventScroll: true });
  }, [index]);

  const printName = async () => {
    const text = name.trim();
    if (!text) return;
    setBusy(true);
    try {
      await actions.addText({ ...TAG, text, font: defaultFont(await loadFonts()) });
    } catch (err) {
      toast.error(errorMessage(asAppError(err)));
    } finally {
      setBusy(false);
    }
  };

  const screen = { width: window.innerWidth, height: window.innerHeight };
  // The corner Brix is small and at the bottom: the last card has no Brix of its own.
  const ownBrix = !last && !slicing;
  const side = state.view === "prepare" || state.view === "preview" ? Math.min(Math.max(296, screen.width * 0.24), 368) : 0;
  const at = placeCard(box, size, screen, ownBrix ? HEAD : 0, { left: side, top: 0, width: screen.width - side, height: screen.height }, step.align);
  const spring = reduced ? { duration: 0 } : ({ type: "spring", duration: 0.55, bounce: 0.12 } as const);

  const vendor = state.setup ? vendorOf(state.setup.machine) : "";
  const anycubic = accounts.providers.find((p) => p.id === "anycubic")?.connection;
  const offerLink = step.id === "printer" && vendor === "Bambu Lab" && accounts.providers.find((p) => p.id === "bambu")?.connection.kind === "signedOut";
  const offerLogin = step.id === "printer" && vendor === "Anycubic" && anycubic?.kind === "signedOut";

  const copy = away
    ? { title: L().away.title, text: L().away.text }
    : slicing
      ? L().slicing
      : failed
        ? { title: L().failed.title, text: state.slice.status === "error" ? errorMessage(state.slice.error) : "" }
        : textOf(step.id, { advanced: state.level === "advanced", vendor, part: has.part, sends: state.setup?.machine.cloud ? "cloud" : state.setup?.machine.gcode3mf ? "bambu" : "file", multi: state.setup?.machine.multiMaterial ?? false });

  return (
    <div className="pointer-events-none fixed inset-0 z-[45]">
      <AnimatePresence>
        {box && !failed && (
          <motion.div
            key="ring"
            aria-hidden="true"
            initial={{ opacity: 0, x: box.left - RING_PAD, y: box.top - RING_PAD, width: box.width + RING_PAD * 2, height: box.height + RING_PAD * 2 }}
            animate={{ opacity: 1, x: box.left - RING_PAD, y: box.top - RING_PAD, width: box.width + RING_PAD * 2, height: box.height + RING_PAD * 2 }}
            exit={{ opacity: 0, transition: { duration: 0.15 } }}
            transition={spring}
            className="absolute top-0 left-0 rounded-[22px] border-2 border-primary shadow-[0_0_0_200vmax_rgb(0_0_0/0.34)] dark:border-[#7aa7ff] dark:shadow-[0_0_0_200vmax_rgb(0_0_0/0.5)]"
          />
        )}
      </AnimatePresence>

      <motion.section
        aria-label={t.lesson.label}
        initial={{ opacity: 0, x: at.x, y: at.y + (reduced ? 0 : 24) }}
        animate={{ opacity: 1, x: at.x, y: at.y }}
        transition={spring}
        className="pointer-events-auto absolute top-0 left-0"
        style={{ width: CARD_WIDTH }}
        // Typing a name is not a shortcut for the plate.
        onKeyDown={(e) => {
          if ((e.target as HTMLElement).tagName === "INPUT") e.stopPropagation();
        }}
      >
        <motion.div
          // Slicing sends him from here to the plate (PrintingBrix).
          data-brix-home={last ? undefined : ""}
          className="pointer-events-none absolute left-3"
          style={{ top: -HEAD }}
          initial={false}
          animate={{ opacity: ownBrix ? 1 : 0, scale: ownBrix ? 1 : 0.5 }}
          transition={{ duration: 0.22, ease: BRIXELL_EASE }}
        >
          <span className="pointer-events-auto block">
            <BrixFace size={BRIX} live interactive gesture="wave" />
          </span>
        </motion.div>

        <div
          ref={(el) => {
            card.current = el;
            lens(el);
          }}
          className="glass-dense rounded-3xl p-5"
        >
          <motion.div
            key={away ? "away" : slicing ? "slicing" : step.id}
            initial={reduced ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24, ease: BRIXELL_EASE }}
          >
            <h2 ref={title} tabIndex={-1} className="text-lg leading-snug font-semibold tracking-[-0.02em] text-balance outline-none">
              {copy.title}
            </h2>
            <p className="mt-1.5 text-base text-pretty text-foreground/75">{copy.text}</p>

            {step.id === "name" && !has.part && !away && (
              <form
                className="mt-4 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void printName();
                }}
              >
                <Input
                  value={name}
                  aria-label={t.lesson.hello.name}
                  placeholder={t.lesson.hello.namePlaceholder}
                  spellCheck={false}
                  onChange={(e) => {
                    const clean = cleanName(e.target.value);
                    setName(clean);
                    saveLessonName(clean);
                  }}
                />
                <Button type="submit" disabled={busy || !name.trim() || !state.setup}>
                  {busy ? <Loader2 className="animate-spin" /> : <Plus />}
                  {L().name.add}
                </Button>
              </form>
            )}
            {offerLink && !away && (
              <Button variant="outline" className="mt-4" onClick={() => accounts.setLinking(true)}>
                {L().printer.linkBambu}
              </Button>
            )}
            {offerLogin && !away && (
              <Button variant="outline" className="mt-4" onClick={() => void accounts.connect("anycubic")}>
                {anycubic.waiting ? <Loader2 className="animate-spin" /> : <UserRound />}
                {anycubic.waiting ? L().printer.waiting : L().printer.connect}
              </Button>
            )}
          </motion.div>

          <div className="mt-5 flex items-end gap-1.5">
            <LayerProgress done={STAGE_STEPS.length + index + (last ? 1 : 0)} total={LESSON_LAYERS} />
            <span className="sr-only">{t.lesson.progress(index + 1, TOUR.length)}</span>
            <div className="ml-auto flex items-center gap-1.5">
              {!last && (
                <Button variant="ghost" size="sm" onClick={skip}>
                  {t.lesson.skip}
                </Button>
              )}
              {slicing ? null : away ? (
                <Button onClick={() => show(index)}>{L().away.back}</Button>
              ) : (
                <>
                  {index > 0 && (
                    <Button variant="ghost" size="icon" aria-label={t.lesson.back} onClick={() => show(stepFrom(index, -1, has))}>
                      <ArrowLeft />
                    </Button>
                  )}
                  {step.id === "slice" && !failed ? (
                    <Button onClick={() => void actions.slice()}>
                      {t.slice.button}
                    </Button>
                  ) : step.id === "name" && !has.part ? null : (
                    <Button onClick={forward}>
                      {last ? L().home.done : t.lesson.next}
                      {!last && <ArrowRight />}
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </motion.section>
    </div>
  );
}

function textOf(id: (typeof TOUR)[number]["id"], on: { advanced: boolean; vendor: string; part: boolean; sends: "cloud" | "bambu" | "file"; multi: boolean }): { title: string; text: string } {
  switch (id) {
    case "name":
      return { title: L().name.title, text: on.part ? L().name.already : L().name.text };
    case "filaments":
      return { title: L().filaments.title, text: on.multi ? L().filaments.many : L().filaments.one };
    case "process":
      return { title: L().process.title, text: on.advanced ? L().process.advanced : L().process.simple };
    case "send":
      return { title: L().send.title, text: L().send[on.sends] };
    case "printer":
      return { title: L().printer.title, text: on.vendor === "Anycubic" ? L().printer.live : on.vendor === "Bambu Lab" ? L().printer.liveBambu : L().printer.notYet(on.vendor) };
    case "search":
      return { title: L().search.title, text: L().search.text(`${modKeyLabel()}K`) };
    default:
      return L()[id];
  }
}
