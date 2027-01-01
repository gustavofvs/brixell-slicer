import { ArrowLeft, RotateCcw, Sparkles, X } from "@/components/icons";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { t } from "@/i18n";
import { useHelp } from "@/lib/helpPrefs";
import { tabPanelTransition } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { useAskedColors } from "../../colorSlots";
import { closeGuide, lastAnswers, rememberAnswers, useGuideRequest } from "../../guide/ask";
import { PURPOSES, TASTES, type Answers, type Purpose, type Taste } from "../../guide/recipe";
import { WISHES, type Wish } from "../../guide/wishes";
import { useSlicer } from "../../SlicerContext";
import { GuideAlone } from "./GuideAlone";
import { GuideDirect } from "./GuideDirect";
import { GuideOptions } from "./GuideOptions";
import { LayerFigure, PURPOSE_COLORS } from "./LayerFigure";
import { GUIDE_TOAST } from "./toast";
import { Wishes } from "./Wishes";

const isAnswers = (value: unknown): Answers | null => {
  const a = value as Partial<Answers> | null;
  if (!a || !PURPOSES.includes(a.purpose as Purpose) || !TASTES.includes(a.taste as Taste)) return null;
  // Answers from before there were wishes have none.
  const wishes = Array.isArray(a.wishes) ? WISHES.filter((w) => a.wishes!.includes(w)) : [];
  return { purpose: a.purpose!, taste: a.taste!, wishes };
};

/** Brix's two questions and what comes of them. Shown on request or when a part arrives. */
export function BrixGuide() {
  const { state, activeProjectTabId } = useSlicer();
  const request = useGuideRequest();
  const n = request?.n ?? 0;
  const place = `${activeProjectTabId}:${state.plate}`;
  const seen = useRef({ place, n });
  const slicing = state.slice.status === "slicing";

  // Another plate, or slicing without him: the questions no longer apply.
  useEffect(() => {
    const before = seen.current;
    seen.current = { place, n };
    if (slicing || (before.place !== place && before.n === n)) closeGuide();
  }, [place, n, slicing]);

  // Which spool has each colour comes first: choosing slices the plate.
  const waiting = useAskedColors() !== null && request?.alone === true;
  const shown = request !== null && !waiting && state.view === "prepare" && state.objects.length > 0 && !slicing;
  return <AnimatePresence>{shown && <Guide key={request.n} focus={request.byPerson} startAlone={request.alone} />}</AnimatePresence>;
}

function Guide({ focus, startAlone = false }: { focus: boolean; startAlone?: boolean }) {
  const compare = useHelp("compare");
  const [purpose, setPurpose] = useState<Purpose | null>(null);
  const [answers, setAnswers] = useState<Answers | null>(null);
  const [alone, setAlone] = useState(startAlone);
  useEffect(() => void toast.dismiss(GUIDE_TOAST), []);
  const answer = (a: Answers) => {
    rememberAnswers(a);
    setPurpose(a.purpose);
    setAnswers(a);
  };
  const change = () => {
    setAnswers(null);
    setPurpose(null);
  };

  if (answers && compare) return <GuideOptions answers={answers} onChange={change} onWishes={(wishes) => answer({ ...answers, wishes })} onClose={closeGuide} />;
  return (
    <GuideCard>
      {alone ? (
        <GuideAlone onClose={closeGuide} />
      ) : answers ? (
        <GuideDirect answers={answers} onClose={closeGuide} />
      ) : (
        <Questions focus={focus} withWishes={!compare} purpose={purpose} onPurpose={setPurpose} onAnswer={answer} onAlone={() => setAlone(true)} />
      )}
    </GuideCard>
  );
}

function GuideCard({ children }: { children: React.ReactNode }) {
  const mascot = useHelp("mascot");
  return (
    <motion.section
      aria-label={t.guide.region}
      initial={{ opacity: 0, y: 24, scale: 0.92 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 6, transition: { duration: 0.12 } }}
      transition={{ type: "spring", stiffness: 340, damping: 28 }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        closeGuide();
      }}
      className={cn(
        "glass-dense pointer-events-auto absolute z-30 w-[min(620px,calc(100%-2rem))] origin-bottom-left rounded-[32px] p-5",
        "left-[max(1rem,min(334px,calc(100%-636px)))]",
        // Brix stands under it, as the one asking.
        mascot ? "bottom-[6.25rem]" : "bottom-[4.75rem]",
      )}
    >
      {children}
      <button
        type="button"
        aria-label={t.guide.dismiss}
        onClick={closeGuide}
        className="absolute top-4 right-4 flex size-8 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <X className="size-4" />
      </button>
    </motion.section>
  );
}

interface QuestionsProps {
  /** The person opened this: their keyboard goes to the first answer. */
  focus: boolean;
  /** Without the comparison there is no later place to say what else matters. */
  withWishes: boolean;
  purpose: Purpose | null;
  onPurpose: (p: Purpose | null) => void;
  onAnswer: (a: Answers) => void;
  /** No questions: the part is enough. */
  onAlone: () => void;
}

function Questions({ focus, withWishes, purpose, onPurpose, onAnswer, onAlone }: QuestionsProps) {
  const { state } = useSlicer();
  const last = useMemo(() => lastAnswers(isAnswers), []);
  const [wishes, setWishes] = useState<Wish[]>([]);
  const first = useRef<HTMLButtonElement>(null);
  const answered = useRef(purpose);
  // New parts must not take the keyboard from what the person is doing; an answer moves it to the next question.
  useEffect(() => {
    if (focus || answered.current !== purpose) first.current?.focus();
    answered.current = purpose;
  }, [focus, purpose]);

  const question = purpose ? t.guide.tasteQuestion : state.objects.length > 1 ? t.guide.purposeQuestionMany : t.guide.purposeQuestion;
  return (
    <motion.div key={purpose ? "taste" : "purpose"} {...tabPanelTransition}>
      <div className="flex min-h-8 items-center gap-2.5 pr-11">
        {purpose && (
          <button
            type="button"
            aria-label={t.guide.back}
            onClick={() => onPurpose(null)}
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground/[0.06] text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.12] hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ArrowLeft className="size-4" />
          </button>
        )}
        <h2 className="min-w-0 flex-1 font-display text-2xl leading-[1.1] font-semibold tracking-[-0.03em] text-balance">{question}</h2>
        {/* Two questions, so two bricks: the second one fills when it is asked. */}
        <span className="flex shrink-0 gap-1" aria-hidden="true">
          {[true, purpose !== null].map((on, i) => (
            <span key={i} className={cn("h-1.5 w-6 rounded-full transition-colors duration-300", on ? "bg-primary" : "bg-foreground/12")} />
          ))}
        </span>
      </div>
      {purpose && withWishes && <Wishes offered={WISHES} chosen={wishes} onChange={setWishes} className="mt-4" />}
      <div role="group" aria-label={question} className={cn("mt-4 grid gap-2.5", purpose ? "grid-cols-4 max-[1100px]:grid-cols-2" : "grid-cols-3")}>
        {purpose
          ? TASTES.map((taste, i) => (
              <Tile
                key={taste}
                ref={i === 0 ? first : undefined}
                text={t.guide.tastes[taste]}
                color={PURPOSE_COLORS[purpose]}
                order={i}
                onClick={() => onAnswer({ purpose, taste, wishes })}
              >
                <LayerFigure purpose={purpose} taste={taste} className="h-14" />
              </Tile>
            ))
          : PURPOSES.map((p, i) => (
              <Tile key={p} ref={i === 0 ? first : undefined} text={t.guide.purposes[p]} color={PURPOSE_COLORS[p]} order={i} onClick={() => onPurpose(p)}>
                <LayerFigure purpose={p} className="h-[4.5rem]" />
              </Tile>
            ))}
      </div>
      {!purpose && (
        <button
          type="button"
          onClick={onAlone}
          className="mt-2.5 flex w-full items-center gap-3 rounded-2xl bg-primary/12 px-4 py-3 text-left outline-none transition-[background-color,transform] duration-150 hover:bg-primary/20 focus-visible:outline-2 focus-visible:outline-ring active:scale-[0.99]"
        >
          <Sparkles className="size-5 shrink-0 text-primary" />
          <span className="min-w-0">
            <span className="block text-base leading-tight font-semibold">{t.guide.alone.label}</span>
            <span className="mt-0.5 block text-sm leading-snug text-foreground/70">{t.guide.alone.detail}</span>
          </span>
        </button>
      )}
      {!purpose && last && (
        <button
          type="button"
          onClick={() => onAnswer(last)}
          className="mt-2.5 flex w-full items-center gap-2.5 rounded-2xl bg-foreground/[0.05] px-4 py-2.5 text-left text-sm outline-none transition-[background-color,transform] duration-150 hover:bg-foreground/[0.1] focus-visible:outline-2 focus-visible:outline-ring active:scale-[0.99]"
        >
          <RotateCcw className="size-4 shrink-0 text-muted-foreground" />
          {t.guide.again(t.guide.purposes[last.purpose].label, [t.guide.tastes[last.taste].label, ...(last.wishes ?? []).map((w) => t.guide.wishes[w])].join(", "))}
        </button>
      )}
    </motion.div>
  );
}

function Tile({
  text,
  color,
  order,
  onClick,
  children,
  ref,
}: {
  text: { label: string; detail: string };
  /** The filament the picture is printed in, which also tints the tile. */
  color: string;
  order: number;
  onClick: () => void;
  children: React.ReactNode;
  ref?: React.Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      style={{ "--tint": color, "--tile": order } as React.CSSProperties}
      className="guide-tile flex min-w-0 flex-col items-start rounded-3xl p-3.5 text-left outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <span className="guide-tile-figure mb-2.5 flex w-full justify-center pt-1">{children}</span>
      <span className="text-base leading-tight font-semibold">{text.label}</span>
      <span className="mt-0.5 text-sm leading-snug text-foreground/70">{text.detail}</span>
    </button>
  );
}
