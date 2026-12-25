import { Amphora, ArrowLeft, History, ShoppingBag, Wrench, X } from "@/components/icons";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { t } from "@/i18n";
import { useHelp } from "@/lib/helpPrefs";
import { tabPanelTransition } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { closeGuide, lastAnswers, rememberAnswers, useGuideRequest } from "../../guide/ask";
import { PURPOSES, TASTES, type Answers, type Purpose, type Taste } from "../../guide/recipe";
import { WISHES, type Wish } from "../../guide/wishes";
import { useSlicer } from "../../SlicerContext";
import { GuideDirect } from "./GuideDirect";
import { GuideOptions } from "./GuideOptions";
import { LayerDome } from "./LayerDome";
import { GUIDE_TOAST } from "./toast";
import { Wishes } from "./Wishes";

const PURPOSE_ICONS = { display: Amphora, use: Wrench, sell: ShoppingBag } as const;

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

  const shown = request !== null && state.view === "prepare" && state.objects.length > 0 && !slicing;
  return <AnimatePresence>{shown && <Guide key={request.n} focus={request.byPerson} />}</AnimatePresence>;
}

function Guide({ focus }: { focus: boolean }) {
  const compare = useHelp("compare");
  const [purpose, setPurpose] = useState<Purpose | null>(null);
  const [answers, setAnswers] = useState<Answers | null>(null);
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
      {answers ? (
        <GuideDirect answers={answers} onClose={closeGuide} />
      ) : (
        <Questions focus={focus} withWishes={!compare} purpose={purpose} onPurpose={setPurpose} onAnswer={answer} />
      )}
    </GuideCard>
  );
}

function GuideCard({ children }: { children: React.ReactNode }) {
  const mascot = useHelp("mascot");
  return (
    <motion.section
      aria-label={t.guide.region}
      initial={{ opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 6, transition: { duration: 0.12 } }}
      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        closeGuide();
      }}
      className={cn(
        "glass-dense pointer-events-auto absolute bottom-[4.75rem] z-30 w-[min(480px,calc(100%-2rem))] origin-bottom-left rounded-3xl p-4",
        mascot ? "left-[min(388px,calc(100%-496px))]" : "left-[min(300px,calc(100%-496px))]",
      )}
    >
      {children}
      <button
        type="button"
        aria-label={t.guide.dismiss}
        onClick={closeGuide}
        className="absolute top-3 right-3 flex size-7 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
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
}

function Questions({ focus, withWishes, purpose, onPurpose, onAnswer }: QuestionsProps) {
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
      <div className="flex min-h-7 items-center gap-1.5 pr-8">
        {purpose && (
          <button
            type="button"
            aria-label={t.guide.back}
            onClick={() => onPurpose(null)}
            className="-ml-1 flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ArrowLeft className="size-4" />
          </button>
        )}
        <h2 className="text-base font-semibold">{question}</h2>
      </div>
      {purpose && withWishes && <Wishes offered={WISHES} chosen={wishes} onChange={setWishes} className="mt-3" />}
      <div role="group" aria-label={question} className={cn("mt-3 grid gap-2", purpose ? "grid-cols-4" : "grid-cols-3")}>
        {purpose
          ? TASTES.map((taste, i) => (
              <Tile key={taste} ref={i === 0 ? first : undefined} text={t.guide.tastes[taste]} onClick={() => onAnswer({ purpose, taste, wishes })}>
                <LayerDome taste={taste} />
              </Tile>
            ))
          : PURPOSES.map((p, i) => {
              const Icon = PURPOSE_ICONS[p];
              return (
                <Tile key={p} ref={i === 0 ? first : undefined} text={t.guide.purposes[p]} onClick={() => onPurpose(p)}>
                  <Icon className="size-6" strokeWidth={1.6} />
                </Tile>
              );
            })}
      </div>
      {!purpose && last && (
        <button
          type="button"
          onClick={() => onAnswer(last)}
          className="mt-3 flex items-center gap-1.5 rounded-full px-1 text-xs text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          <History className="size-3.5" />
          {t.guide.again(t.guide.purposes[last.purpose].label, [t.guide.tastes[last.taste].label, ...(last.wishes ?? []).map((w) => t.guide.wishes[w])].join(", "))}
        </button>
      )}
    </motion.div>
  );
}

function Tile({
  text,
  onClick,
  children,
  ref,
}: {
  text: { label: string; detail: string };
  onClick: () => void;
  children: React.ReactNode;
  ref?: React.Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      className="flex min-w-0 flex-col items-start gap-0.5 rounded-2xl bg-foreground/[0.05] px-3 py-2.5 text-left outline-none transition-[background-color,transform] duration-150 hover:bg-foreground/[0.1] focus-visible:outline-2 focus-visible:outline-ring active:scale-[0.98]"
    >
      <span className="mb-1.5 flex h-7 items-end text-foreground/75">{children}</span>
      <span className="text-sm leading-tight font-medium">{text.label}</span>
      <span className="text-xs leading-snug text-muted-foreground">{text.detail}</span>
    </button>
  );
}
