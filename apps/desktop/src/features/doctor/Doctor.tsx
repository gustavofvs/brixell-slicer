import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight, ChevronRight } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { DialogBody, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { perLocale } from "@/lib/locale";
import { loadPhoto, shrinkPhoto } from "../learn/photos";
import { openCalibration } from "../slicer/calibrationRuns";
import { decisionLabel, decisionValue } from "../slicer/guide/texts";
import { useSlicer } from "../slicer/SlicerContext";
import { hasOwnSetup } from "../slicer/state";
import { closeDoctor, DEFECTS, isMachineFault, nextStep, noteTried, patientOf, startOver, stepsFor, treatment, triedFor, type Change, type Defect, type Step, type Visit } from "./doctor";
import { Drawing } from "./Drawing";

const day = perLocale("doctor day", (l) => new Intl.DateTimeFormat(l, { day: "numeric", month: "short" }));
const WELL = "bg-foreground/[0.04] dark:bg-foreground/[0.07]";
const FOCUS = "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export default function Doctor({ visit }: { visit: Visit }) {
  const [defect, setDefect] = useState<Defect | null>(visit.defect ?? null);
  const photo = usePhoto(visit.print);
  // Going back lands on the picture that was open.
  const [last, setLast] = useState<Defect | null>(null);

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,300px)_minmax(0,1fr)]">
      <aside className={`flex min-h-0 flex-col gap-3 overflow-y-auto p-5 ${WELL}`}>
        <Photo photo={photo} />
        {defect && (
          <figure className={photo.url ? undefined : "order-first"}>
            <Drawing defect={defect} className={photo.url ? "mx-auto w-44" : "w-full"} />
            <figcaption className="text-sm text-pretty">{t.doctor.defects[defect].look}</figcaption>
          </figure>
        )}
      </aside>
      <section className="flex min-h-0 flex-col">
        {defect ? (
          <Treatment
            key={defect}
            defect={defect}
            onBack={() => {
              setLast(defect);
              setDefect(null);
            }}
          />
        ) : (
          <Pick last={last} onPick={setDefect} />
        )}
      </section>
    </div>
  );
}

function Pick({ last, onPick }: { last: Defect | null; onPick: (d: Defect) => void }) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus(), []);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t.doctor.title}</DialogTitle>
        <DialogDescription>{t.doctor.question}</DialogDescription>
      </DialogHeader>
      <DialogBody className="pb-6">
        <ul className="grid grid-cols-3 gap-2.5">
          {DEFECTS.map((d) => (
            <li key={d}>
              <button
                ref={d === last ? back : undefined}
                type="button"
                onClick={() => onPick(d)}
                className={`flex size-full flex-col items-center gap-1 rounded-2xl px-3 pt-2 pb-3 text-center transition-[background-color,transform] duration-150 hover:bg-foreground/[0.09] active:scale-[0.98] ${WELL} ${FOCUS}`}
              >
                <Drawing defect={d} className="h-26 max-w-full" />
                <span className="text-sm leading-snug font-medium text-balance">{t.doctor.defects[d].name}</span>
              </button>
            </li>
          ))}
        </ul>
      </DialogBody>
    </>
  );
}

function Treatment({ defect, onBack }: { defect: Defect; onBack: () => void }) {
  const { state, dispatch, actions } = useSlicer();
  const machine = state.setup?.machine.name ?? "";
  const d = t.doctor;
  const [tried, setTried] = useState(() => triedFor(machine, defect));
  const [picked, setPicked] = useState<Step["id"] | null>(null);
  /** Just done. Kept as it was, because the plate already has the new values. */
  const [done, setDone] = useState<{ step: Step; overrides: typeof state.overrides | null; tuning: typeof state.tuning | null } | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => back.current?.focus(), []);
  // The button that had the focus is gone.
  useEffect(() => void (done && result.current?.focus()), [done]);

  const steps = stepsFor(defect, patientOf(state));
  const main = done?.step ?? steps.find((s) => s.id === picked) ?? nextStep(steps, tried);
  const others = steps.filter((s) => s.id !== main?.id);
  const many = new Set(state.slots.map((s) => s.filament)).size > 1;
  // What changed the settings after the fix would be undone in its place.
  const undoable = done?.overrides && done.overrides === state.overrides && done.tuning === state.tuning;

  const mark = (step: Step, at: number | null) => {
    noteTried(machine, defect, step.id, at);
    setTried(triedFor(machine, defect));
  };
  const apply = (step: Step) => {
    if (step.kind === "test") {
      mark(step, Date.now());
      closeDoctor();
      openCalibration({ kind: step.test });
      return;
    }
    if (step.kind === "setting") dispatch({ type: "treat", ...treatment(step.changes) });
    mark(step, Date.now());
    setDone({ step, overrides: null, tuning: null });
  };
  // The new settings exist only after the dispatch.
  if (done && done.step.kind === "setting" && !done.overrides) setDone({ ...done, overrides: state.overrides, tuning: state.tuning });

  const undo = () => {
    actions.undo();
    mark(done!.step, null);
    setPicked(done!.step.id);
    setDone(null);
    back.current?.focus();
  };

  return (
    <>
      <DialogHeader>
        <div className="flex items-center gap-2">
          <button
            ref={back}
            type="button"
            aria-label={t.learn.back}
            onClick={onBack}
            className={`-ml-1.5 flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground ${FOCUS}`}
          >
            <ArrowLeft className="size-4" />
          </button>
          <DialogTitle>{d.defects[defect].name}</DialogTitle>
        </div>
        <DialogDescription>{isMachineFault(defect) ? d.machineFault : d.oneAtATime}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-6 pb-6">
        {main ? (
          <div className={`rounded-3xl p-5 ${WELL}`}>
            <h3 className="text-lg leading-snug font-semibold text-balance">{d.steps[main.id].title}</h3>
            <p className="mt-1 max-w-[60ch] text-sm text-pretty text-muted-foreground">{d.steps[main.id].why}</p>
            {main.kind === "setting" && <Changes changes={main.changes} many={many} />}
            {done ? (
              <div ref={result} tabIndex={-1} className="mt-4 outline-none" role="status">
                <p className="text-sm font-medium">{main.kind === "setting" ? d.changed : d.noted}</p>
                <p className="text-sm text-pretty text-muted-foreground">{d.comeBack}</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {state.objects.length > 0 && main.kind === "setting" && (
                    <Button
                      disabled={state.slice.status === "slicing"}
                      onClick={() => {
                        closeDoctor();
                        if (state.view === "home") dispatch({ type: "setView", view: "prepare" });
                        void actions.slice();
                      }}
                    >
                      {t.slice.button}
                    </Button>
                  )}
                  {undoable && (
                    <Button variant="secondary" onClick={undo}>
                      {t.toolbar.undo}
                    </Button>
                  )}
                  {(state.objects.length === 0 || main.kind !== "setting") && (
                    <Button variant="secondary" onClick={closeDoctor}>
                      {t.common.close}
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
                <Button onClick={() => apply(main)}>{main.kind === "setting" ? d.apply : main.kind === "test" ? t.learn.runTest : d.did}</Button>
                {main.kind === "setting" && <span className="text-xs text-muted-foreground">{hasOwnSetup(state) ? d.onlyPlate : d.onlyProject}</span>}
              </div>
            )}
          </div>
        ) : (
          <div className={`rounded-3xl p-5 ${WELL}`}>
            <p className="max-w-[60ch] text-sm text-pretty">{d.allTried}</p>
            <Button
              className="mt-4"
              variant="secondary"
              onClick={() => {
                startOver(machine, defect);
                setTried({});
                back.current?.focus();
              }}
            >
              {d.startOver}
            </Button>
          </div>
        )}

        {/* One at a time: with two changes at once nobody knows which one worked. */}
        {!done && others.length > 0 && (
          <div>
            <h3 className="text-sm font-medium">{main ? d.otherwise : d.again}</h3>
            <ul className="mt-2 divide-y divide-border/60">
              {others.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setPicked(s.id);
                      back.current?.focus({ preventScroll: true });
                    }}
                    className={`-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-2.5 text-left text-sm transition-colors hover:bg-foreground/[0.05] ${FOCUS}`}
                  >
                    <span className="min-w-0 flex-1">{d.steps[s.id].title}</span>
                    {tried[s.id] !== undefined && <span className="shrink-0 text-xs text-muted-foreground">{d.tried(day().format(tried[s.id]))}</span>}
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </DialogBody>
    </>
  );
}

/** What the plate has now and what it will have. */
function Changes({ changes, many }: { changes: readonly Change[]; many: boolean }) {
  const { state } = useSlicer();
  const show = (c: Change, value: Change["to"] | undefined) => (value === undefined ? "–" : decisionValue(c.id, value, state.setup?.settings));
  return (
    <dl className="mt-4 flex flex-col gap-2 border-t border-border/60 pt-3.5">
      {changes.map((c) => (
        <div key={`${c.filament}-${c.id}`} className="flex items-baseline justify-between gap-4 text-sm">
          <dt className="min-w-0">
            {decisionLabel(c.id)}
            {c.filament && many && <span className="text-muted-foreground"> ({c.filament})</span>}
          </dt>
          <dd className="flex shrink-0 items-center gap-2 tabular-nums">
            {c.from !== undefined && (
              <>
                <span className="text-muted-foreground">{show(c, c.from)}</span>
                <ArrowRight className="size-3.5 text-muted-foreground" aria-label={t.doctor.becomes} />
              </>
            )}
            <span className="font-semibold">{show(c, c.to)}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

interface PhotoState {
  url: string | null;
  take: (file: File | undefined) => Promise<void>;
  remove: () => void;
}

/** The person's photo, held only while this window is open; the one of a known print is read from its record. */
function usePhoto(print: string | undefined): PhotoState {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  useEffect(() => {
    if (!print) return;
    let live = true;
    void loadPhoto(print).then(
      (file) => live && file && setUrl(URL.createObjectURL(file)),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [print]);
  return {
    url,
    take: async (file) => {
      if (!file) return;
      try {
        setUrl(URL.createObjectURL(await shrinkPhoto(file)));
      } catch {
        toast.error(t.learn.photoFailed);
      }
    },
    remove: () => setUrl(null),
  };
}

function Photo({ photo }: { photo: PhotoState }) {
  const pick = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={pick}
        type="file"
        accept="image/*"
        hidden
        aria-label={t.doctor.addPhoto}
        onChange={(e) => {
          void photo.take(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {photo.url ? (
        <>
          <img src={photo.url} alt={t.doctor.photo} className="max-h-72 min-h-0 w-full rounded-2xl object-cover" />
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => pick.current?.click()}>
              {t.doctor.changePhoto}
            </Button>
            <Button variant="ghost" size="sm" onClick={photo.remove}>
              {t.learn.removePhoto}
            </Button>
          </div>
        </>
      ) : (
        <button
          type="button"
          onClick={() => pick.current?.click()}
          className={`flex min-h-36 flex-1 flex-col justify-center gap-1.5 rounded-2xl border border-dashed border-foreground/25 px-5 py-6 text-left transition-colors hover:bg-foreground/[0.05] ${FOCUS}`}
        >
          <span className="text-sm font-medium">{t.doctor.addPhoto}</span>
          <span className="text-xs text-pretty text-muted-foreground">{t.doctor.photoHint}</span>
        </button>
      )}
    </>
  );
}
