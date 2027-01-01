import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { t } from "@/i18n";
import { formatDuration, formatNumber } from "@/lib/format";
import { perLocale } from "@/lib/locale";
import { BRIXELL_EASE } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { rememberPrinter } from "../printer/cloudApi";
import { asAppError } from "../slicer/api";
import { errorMessage } from "../slicer/errors";
import { Notice } from "../hub/ui/Notice";
import { useSlicer } from "../slicer/SlicerContext";
import { useShell } from "../slicer/ui/ShellContext";
import { erpApi, isOver, loadJobs, printJob, useErp, type ErpChange, type ErpJob, type ErpReason, type ErpView } from "./api";
import { LinkStatus } from "./LinkStatus";
import { needsPerson } from "./rules";
import { useMinute } from "./useMinute";

/** Finished ones shown; the ERP keeps the whole history. */
const OVER_SHOWN = 20;

const when = perLocale("erp due", (l) => new Intl.DateTimeFormat(l, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }));
const ended = perLocale("erp ended", (l) => new Intl.DateTimeFormat(l, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }));

/** What the ERP asked this computer to print. */
export function JobsScreen() {
  const { view, jobs } = useErp();
  const shell = useShell();
  const now = useMinute();
  const settings = () => shell.openSettings("erp");

  const open = jobs.filter((j) => !isOver(j.state));
  const waiting = open.filter((j) => needsPerson(j, view, now)).sort(byDue);
  const going = open.filter((j) => !waiting.includes(j));
  const over = jobs.filter((j) => isOver(j.state)).sort((a, b) => b.changedAt - a.changedAt);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-end justify-between gap-x-6 gap-y-4 px-8 pt-6 pb-6">
        <div className="min-w-0">
          <h1 className="text-[clamp(2rem,3.2vw,2.75rem)] leading-none font-medium tracking-[-0.05em]">{t.erp.title}</h1>
          <p className="mt-3 text-sm text-muted-foreground">{t.erp.subtitle}</p>
        </div>
        {view && (
          <div className="flex min-w-0 items-center gap-3">
            <LinkStatus status={view.status} />
            <Button variant="outline" onClick={settings}>
              {t.erp.settings}
            </Button>
          </div>
        )}
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto max-w-5xl px-8 pt-2 pb-16">
          {view === null ? (
            <InlineLoader size="md" label={t.erp.loading} />
          ) : jobs.length === 0 ? (
            view.on ? (
              <Notice title={t.erp.empty.title} body={view.printers.length === 0 ? t.erp.empty.noPrinters : t.erp.empty.text} {...(view.printers.length === 0 ? { action: t.erp.settings, onAction: settings } : {})} />
            ) : (
              <Notice title={t.erp.empty.offTitle} body={t.erp.empty.offText} action={t.erp.connect.connect} onAction={settings} />
            )
          ) : (
            <div className="flex flex-col gap-10">
              {open.length === 0 && <p className="text-sm text-muted-foreground">{view.on && view.printers.length === 0 ? t.erp.empty.noPrinters : t.erp.empty.text}</p>}
              <Group title={t.erp.groups.waiting} jobs={waiting} view={view} now={now} />
              <Group title={t.erp.groups.going} jobs={going} view={view} now={now} />
              {over.length > 0 && (
                <section>
                  <h2 className="mb-3 text-xl font-medium tracking-tight">{t.erp.groups.over}</h2>
                  <ul className="divide-y divide-border">
                    {over.slice(0, OVER_SHOWN).map((job) => (
                      <OverRow key={job.dispatch.job_id} job={job} />
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}

const byDue = (a: ErpJob, b: ErpJob) => due(a) - due(b) || a.receivedAt - b.receivedAt;
const due = (j: ErpJob) => Date.parse(j.dispatch.due_at ?? "") || Infinity;

function Group({ title, jobs, view, now }: { title: string; jobs: ErpJob[]; view: ErpView; now: number }) {
  if (jobs.length === 0) return null;
  return (
    <section>
      <h2 className="mb-3 text-xl font-medium tracking-tight">{title}</h2>
      <ul className="flex flex-col gap-3">
        <AnimatePresence initial={false}>
          {jobs.map((job) => (
            <motion.li
              key={job.dispatch.job_id}
              layout="position"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.12 } }}
              transition={{ duration: 0.22, ease: BRIXELL_EASE }}
            >
              <JobRow job={job} view={view} now={now} />
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    </section>
  );
}

function JobRow({ job, view, now }: { job: ErpJob; view: ErpView; now: number }) {
  const { busy, progress } = useErp();
  const { dispatch } = useSlicer();
  const [saving, setSaving] = useState(false);
  const d = job.dispatch;
  const printer = view.printers.find((p) => p.key === d.printer_id);
  const waits = needsPerson(job, view, now);
  const unsure = job.state === "unsure";
  const doing = busy[d.job_id];
  const onPrinter = job.state === "printing" || job.state === "paused";
  const pct = onPrinter ? progress[d.job_id] : undefined;

  const say = async (change: ErpChange) => {
    setSaving(true);
    try {
      await erpApi.advance(d.job_id, change);
      await loadJobs();
    } catch (e) {
      toast.error(errorMessage(asAppError(e)));
    } finally {
      setSaving(false);
    }
  };
  const refuse = (reason: ErpReason) => void say({ state: "refused", reason });

  return (
    <article aria-label={d.title} className={cn("rounded-3xl p-5", unsure ? "bg-warning/10" : "bg-foreground/[0.04]")}>
      <div className="flex items-start justify-between gap-6">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-pretty break-words">{d.title}</h3>
          {d.label && <p className="text-sm text-pretty break-words text-muted-foreground">{d.label}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {unsure ? (
            <>
              <Button variant="outline" disabled={saving} onClick={() => void say({ state: "failed", reason: "other", used_pct: 0 })}>
                {t.erp.job.notPrinted}
              </Button>
              <Button disabled={saving} onClick={() => void say({ state: "done", filaments: job.plan?.filaments, seconds: job.plan?.seconds })}>
                {t.erp.job.printed}
              </Button>
            </>
          ) : waits ? (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" disabled={saving}>
                    {t.erp.job.refuse}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>{t.erp.job.refuseWhy}</DropdownMenuLabel>
                  <DropdownMenuItem onSelect={() => refuse("no_filament")}>{t.erp.job.whyFilament}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => refuse("printer_error")}>{t.erp.job.whyPrinter}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => refuse("file_broken")}>{t.erp.job.whyFile}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => refuse("person")}>{t.erp.job.whyOther}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button disabled={saving || !printer} onClick={() => printJob(d.job_id)}>
                {t.erp.job.print}
              </Button>
            </>
          ) : (
            onPrinter &&
            printer && (
              <Button
                variant="outline"
                onClick={() => {
                  rememberPrinter(printer.id);
                  dispatch({ type: "setView", view: "printer" });
                }}
              >
                {t.erp.job.follow}
              </Button>
            )
          )}
        </div>
      </div>

      {(d.details?.length ?? 0) > 0 && (
        <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1.5">
          {d.details!.map(({ label, value }, i) => (
            <div key={i} className="flex min-w-0 items-baseline gap-1.5 text-sm">
              <dt className="shrink-0 text-muted-foreground">{label}</dt>
              <dd className="min-w-0 font-medium break-words">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        {d.filaments.map((f) => (
          <span key={f.filament_id} className="inline-flex min-w-0 items-center gap-2">
            <span aria-hidden className="size-4 shrink-0 rounded-full ring-1 ring-foreground/35" style={{ background: f.color_hex }} />
            <span className="min-w-0 truncate">{[f.material, f.color_name].filter(Boolean).join(" ")}</span>
            <span className="shrink-0 text-muted-foreground tabular-nums">{formatNumber(f.grams)} g</span>
          </span>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-foreground/[0.06] pt-3 text-xs text-muted-foreground">
        <span role="status" className={cn("font-medium", unsure || !printer ? "text-warning" : "text-foreground")}>
          {unsure
            ? t.erp.state.unsure
            : !printer
              ? t.erp.notes.notShared
              : waits
                ? t.erp.state.accepted
                : job.starting || doing === "sending"
                  ? t.erp.state.starting
                  : job.state === "accepted"
                    ? t.erp.job.alone
                    : t.erp.state[job.state]}
          {pct !== undefined && <span className="tabular-nums"> {formatNumber(pct)}%</span>}
        </span>
        {printer && <span className="min-w-0 truncate">{printer.name}</span>}
        {d.seconds !== undefined && <span className="tabular-nums">{formatDuration(d.seconds)}</span>}
        <Due at={d.due_at} now={now} />
        {d.order && <span className="min-w-0 truncate">{t.erp.job.order(d.order)}</span>}
      </div>
      {pct !== undefined && (
        <div role="progressbar" aria-label={d.title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="mt-3 h-1.5 overflow-hidden rounded-full bg-foreground/10">
          <div className="h-full origin-left rounded-full bg-primary transition-transform duration-500 ease-out" style={{ transform: `scaleX(${pct / 100})` }} />
        </div>
      )}
      {unsure && <p className="mt-2 text-sm text-pretty">{t.erp.job.unsureText}</p>}
    </article>
  );
}

function Due({ at, now }: { at?: string; now: number }) {
  const time = Date.parse(at ?? "");
  if (Number.isNaN(time)) return null;
  const late = time < now;
  return <span className={late ? "font-medium text-destructive" : undefined}>{(late ? t.erp.job.late : t.erp.job.due)(when().format(time))}</span>;
}

function OverRow({ job }: { job: ErpJob }) {
  const { title, label } = job.dispatch;
  const why = job.state === "done" ? null : job.note || (job.reason && (job.state === "failed" && job.reason === "person" ? t.erp.reason.stopped : t.erp.reason[job.reason]));
  return (
    <li className="flex items-baseline justify-between gap-6 py-3">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{label ? `${title} · ${label}` : title}</p>
        {why && <p className="text-xs text-pretty break-words text-muted-foreground">{why}</p>}
      </div>
      <p className="shrink-0 text-xs text-muted-foreground">
        <span className={cn("font-medium", job.state === "done" ? "text-success" : job.state === "failed" ? "text-destructive" : "text-foreground")}>{t.erp.state[job.state]}</span>{" "}
        <span className="tabular-nums">{ended().format(job.changedAt)}</span>
      </p>
    </li>
  );
}
