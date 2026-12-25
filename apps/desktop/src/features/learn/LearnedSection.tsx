import { Trash2 } from "@/components/icons";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { t } from "@/i18n";
import { useHelp } from "@/lib/helpPrefs";
import { perLocale } from "@/lib/locale";
import { AnswerPrint } from "./AnswerPrint";
import { lessonsOf, problemsOf, type Lesson } from "./adjust";
import { loadPhoto } from "./photos";
import { forgetAll, forgetPrint, usePrints, withdraw, type PrintRecord } from "./prints";

const FIRST = 5;
const GROUP = "divide-y divide-border overflow-hidden rounded-3xl bg-foreground/[0.04]";

/** What Brix learned and from which prints; all of it can be taken back. */
export function LearnedSection() {
  const every = usePrints();
  // Calibration tests are answered in their own window.
  const prints = useMemo(() => every.filter((r) => !r.calibration), [every]);
  const learn = useHelp("learn");
  const [all, setAll] = useState(false);
  const lessons = lessonsOf(prints);
  const newest = [...prints].reverse();

  const erase = async () => {
    const choice = await confirm({
      title: t.learn.eraseTitle,
      description: t.learn.eraseText,
      tone: "danger",
      choices: [
        { id: "keep", label: t.learn.keep, variant: "outline" },
        { id: "erase", label: t.learn.eraseAll, variant: "destructive" },
      ],
    });
    if (choice === "erase") forgetAll();
  };

  return (
    <div className="flex flex-col gap-4">
      {lessons.length > 0 && (
        <ul className={GROUP}>
          {lessons.map((lesson) => {
            const what = t.learn.lessons[lesson.axis](lesson.level);
            return (
              <li key={lesson.key} className={`flex items-center justify-between gap-4 px-4 py-2.5 ${learn ? "" : "opacity-50"}`}>
                <div className="min-w-0">
                  <p className="text-sm font-medium">{what}</p>
                  <p className="text-xs break-words text-muted-foreground">{scopeOf(lesson)}</p>
                </div>
                <Button variant="ghost" size="sm" aria-label={t.learn.forgetLesson(what)} onClick={() => withdraw(lesson.prints, problemsOf(lesson.axis))}>
                  {t.learn.forget}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-pretty text-muted-foreground">
        {prints.length === 0 && `${t.learn.nothing} `}
        {t.learn.limits}
      </p>
      {prints.length > 0 && (
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h4 className="text-sm font-semibold">{t.learn.history}</h4>
            <Button variant="ghost" size="sm" onClick={() => void erase()}>
              {t.learn.eraseAll}
            </Button>
          </div>
          <ul className={GROUP}>
            {(all ? newest : newest.slice(0, FIRST)).map((r) => (
              <Print key={r.id} record={r} />
            ))}
          </ul>
          {!all && newest.length > FIRST && (
            <Button variant="ghost" size="sm" className="mt-2" onClick={() => setAll(true)}>
              {t.learn.all(newest.length)}
            </Button>
          )}
        </section>
      )}
    </div>
  );
}

function scopeOf(l: Lesson): string {
  const what = l.material ?? (l.taste ? t.learn.fromTaste(t.guide.tastes[l.taste].label) : l.purpose ? t.guide.purposes[l.purpose].label : null);
  return [what, l.machine, l.lowOnly ? t.learn.lowOnly : null].filter(Boolean).join(" · ");
}

function resultOf(r: PrintRecord): string {
  if (r.answer?.ok) return r.state === "cancelled" ? t.learn.stopped : t.learn.good;
  // Every complaint was taken back: there is still an answer, with nothing left in it.
  if (r.answer) return r.answer.problems.map((p) => t.learn.problems[p]).join(", ") || t.learn.bad;
  return r.state === "printing" && r.printerId !== null ? t.learn.waiting : t.learn.unanswered;
}

const day = perLocale("day", (l) => new Intl.DateTimeFormat(l, { day: "numeric", month: "short" }));

function Print({ record }: { record: PrintRecord }) {
  const [answering, setAnswering] = useState(false);
  const [held, setHeld] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [large, setLarge] = useState(false);
  const canAnswer = !record.answer && !(record.state === "printing" && record.printerId !== null);

  useEffect(() => {
    if (!record.photo) return;
    let url: string | null = null;
    let live = true;
    void loadPhoto(record.id).then(
      (file) => {
        if (!live || !file) return;
        url = URL.createObjectURL(file);
        setPhoto(url);
      },
      () => undefined,
    );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
      setPhoto(null);
    };
  }, [record.id, record.photo]);

  if (answering && (canAnswer || held)) {
    return (
      <li className="p-4">
        <AnswerPrint
          record={record}
          focus
          onHold={() => setHeld(true)}
          onDone={() => {
            setHeld(false);
            setAnswering(false);
          }}
        />
      </li>
    );
  }
  return (
    <li className="px-4 py-2.5">
      <div className="flex items-center gap-3">
        {photo && (
          <button
            type="button"
            aria-label={t.learn.openPhoto(record.name)}
            aria-expanded={large}
            onClick={() => setLarge((v) => !v)}
            className="size-10 shrink-0 overflow-hidden rounded-xl outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <img src={photo} alt="" className="size-full object-cover" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{record.name}</p>
          <p className="text-xs text-pretty text-muted-foreground">
            {day().format(record.sentAt)} · {resultOf(record)}
          </p>
        </div>
        {canAnswer && (
          <Button variant="outline" size="sm" onClick={() => setAnswering(true)}>
            {t.learn.answerNow}
          </Button>
        )}
        <Button variant="ghost" size="icon-sm" aria-label={t.learn.forgetPrint(record.name)} onClick={() => forgetPrint(record.id)}>
          <Trash2 />
        </Button>
      </div>
      {photo && large && <img src={photo} alt={t.learn.photoOf(record.name)} className="mt-3 max-h-80 w-full rounded-2xl object-contain" />}
    </li>
  );
}
