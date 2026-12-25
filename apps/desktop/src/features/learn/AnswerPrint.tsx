import { ArrowLeft, X } from "@/components/icons";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { helps } from "@/lib/helpPrefs";
import { cn } from "@/lib/utils";
import { useBrixellAccount } from "../accounts/BrixellAccount";
import { counting, countPrint } from "../community/counting";
import { AfterAnswer, type AfterStep } from "./AfterAnswer";
import { openCalibration } from "../slicer/calibrationRuns";
import { atLimit } from "./adjust";
import { savePhoto, shrinkPhoto } from "./photos";
import { allPrints, answerPrint, canOffer, noteOffered, notePhoto, notPrintedYet, PROBLEMS, type PrintRecord, type Problem } from "./prints";

function subject(r: PrintRecord): string {
  if (r.printerId === null) return t.learn.saved(r.name);
  return r.state === "finished" || r.state === "cancelled" ? t.learn[r.state](r.name) : t.learn.ended(r.name);
}

/** What comes of an answer, said right away: also when nothing does. */
export function outcomeOf(r: PrintRecord, problems: readonly Problem[]): string {
  return problems.map((p) => (atLimit(r, p) ? t.learn.limit[p] : t.learn.next[p])).join(" ");
}

interface Props {
  record: PrintRecord;
  focus?: boolean;
  /** The answer is in, but there is one more thing to say: keep this on screen until `onDone`. */
  onHold: () => void;
  onDone: () => void;
}

/** "Did it come out well?", with what went wrong and a photo when the person wants. */
export function AnswerPrint({ record, focus = false, onHold, onDone }: Props) {
  const { account } = useBrixellAccount();
  const [after, setAfter] = useState<AfterStep | null>(null);
  const [asking, setAsking] = useState(false);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [photo, setPhoto] = useState<{ file: Blob; url: string } | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const shown = useRef(asking);
  const stopped = record.state === "cancelled";

  useEffect(() => {
    if (focus || shown.current !== asking) first.current?.focus();
    shown.current = asking;
  }, [focus, asking]);
  useEffect(() => () => void (photo && URL.revokeObjectURL(photo.url)), [photo]);

  const take = async (file: File | undefined) => {
    if (!file) return;
    try {
      const small = await shrinkPhoto(file);
      setPhoto({ file: small, url: URL.createObjectURL(small) });
    } catch {
      toast.error(t.learn.photoFailed);
    }
  };

  const answer = (ok: boolean) => {
    answerPrint(record.id, ok, problems);
    if (photo) {
      void savePhoto(record.id, photo.file).then(
        () => notePhoto(record.id, true),
        () => toast.error(t.learn.photoNotKept),
      );
    }
    // The filament is what makes strings: only a test finds the right value for the spool.
    const test = !ok && problems.includes("strings");
    if (!ok)
      toast(t.learn.noted, {
        ...(record.own ? {} : { description: outcomeOf(record, problems), duration: 12_000 }),
        ...(test ? { duration: 12_000, action: { label: t.learn.runTest, onClick: () => openCalibration({ kind: "temperature" }) } } : {}),
      });
    else if (!stopped) toast.success(record.own ? t.learn.goodNotedOwn : t.learn.goodNoted);

    const step = nextStep(ok);
    if (!step) return onDone();
    if (step.kind === "publish") noteOffered(record.id);
    setAfter(step);
    onHold();
  };

  /** Counting it for who shared the settings, or sharing the person's own. */
  const nextStep = (ok: boolean): AfterStep | null => {
    const { origin } = record;
    // Stopped halfway without a problem: it says nothing about the settings.
    if (!origin || (ok && stopped) || account.kind === "off") return null;
    if (origin.shared) {
      if (!origin.exact || counting() === false) return null;
      const use = { setting: origin.shared, print: record.id, good: ok };
      if (counting() === null) return { kind: "count", use, preset: origin.preset };
      countPrint(use);
      return null;
    }
    return ok && helps("share") && canOffer(origin, allPrints()) ? { kind: "publish", origin } : null;
  };

  if (after) return <AfterAnswer step={after} record={record} onDone={onDone} />;

  return (
    <div>
      <div className="flex min-h-7 items-center gap-1.5 pr-8">
        {asking && (
          <button
            type="button"
            aria-label={t.learn.back}
            onClick={() => setAsking(false)}
            className="-ml-1 flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ArrowLeft className="size-4" />
          </button>
        )}
        <h2 className="text-base font-semibold">{asking ? t.learn.which : stopped ? t.learn.titleStopped : t.learn.title}</h2>
      </div>
      <p className="line-clamp-2 text-sm break-words text-muted-foreground">{asking ? t.learn.whichHint : subject(record)}</p>

      {asking && (
        <div role="group" aria-label={t.learn.which} className="mt-3 flex flex-wrap gap-2">
          {PROBLEMS.map((p, i) => {
            const on = problems.includes(p);
            return (
              <button
                key={p}
                ref={i === 0 ? first : undefined}
                type="button"
                aria-pressed={on}
                onClick={() => setProblems((list) => (on ? list.filter((x) => x !== p) : [...list, p]))}
                className={cn(
                  "h-8 rounded-full px-3 text-sm outline-none transition-[background-color,transform] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-[0.97]",
                  on ? "bg-primary text-primary-foreground" : "bg-foreground/[0.06] hover:bg-foreground/[0.12]",
                )}
              >
                {t.learn.problems[p]}
              </button>
            );
          })}
        </div>
      )}

      {photo && (
        <div className="mt-3 flex items-center gap-3">
          <img src={photo.url} alt={t.learn.photoOf(record.name)} className="size-16 shrink-0 rounded-2xl object-cover" />
          <p className="text-xs text-pretty text-muted-foreground">{t.learn.photoHint}</p>
          <Button variant="ghost" size="icon-sm" className="ml-auto shrink-0" aria-label={t.learn.removePhoto} onClick={() => setPhoto(null)}>
            <X />
          </Button>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {asking ? (
          <Button size="sm" disabled={problems.length === 0} onClick={() => answer(false)}>
            {t.learn.save}
          </Button>
        ) : (
          <>
            <Button ref={first} size="sm" onClick={() => answer(true)}>
              {stopped ? t.learn.justStopped : t.learn.good}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
              {t.learn.bad}
            </Button>
            {record.printerId === null && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  notPrintedYet(record.id);
                  onDone();
                }}
              >
                {t.learn.notYet}
              </Button>
            )}
          </>
        )}
        {!photo && (
          <Button size="sm" variant="ghost" className="ml-auto" title={t.learn.photoHint} onClick={() => pick.current?.click()}>
            {t.learn.photo}
          </Button>
        )}
        <input
          ref={pick}
          type="file"
          accept="image/*"
          hidden
          aria-label={t.learn.photo}
          onChange={(e) => {
            void take(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
    </div>
  );
}
