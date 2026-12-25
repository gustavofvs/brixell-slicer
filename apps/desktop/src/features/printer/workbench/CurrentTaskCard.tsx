import { Pause, Play, Square } from "@/components/icons";
import { motion } from "motion/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { t } from "@/i18n";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { getLocale } from "@/lib/locale";
import type { CloudJob, JobControl } from "../cloudApi";
import type { ColorProgress } from "../colorPlan";
import type { PrepView } from "../prepStages";
import { ColorChanges } from "./ColorChanges";
import { primaryBtn } from "./pillStyles";
import { AnimatedNumber } from "./LiveVisuals";
import { PrepSteps } from "./PrepSteps";

interface CurrentTaskCardProps {
  job: CloudJob | null;
  /** Steps before the first layer, while the job is preparing. */
  prep: PrepView | null;
  /** Filament changes of the job, when it was sent from here and has any. */
  colors?: ColorProgress | null;
  online: boolean;
  busy: boolean;
  /** False while the printer refuses orders from this app. */
  canControl?: boolean;
  /** What it is doing right now, or why it stopped, when it says. */
  stage?: string;
  onControl: (control: JobControl) => Promise<void>;
  onSpeedMode: (mode: number) => Promise<void>;
  onGoPrepare: () => void;
}

/** The cloud names the speeds in English. */
const speedName = (title: string) => t.printer.workbench.task.speedNames[title.trim().toLowerCase()] ?? title;

function formatEta(remainingMinutes: number): string {
  const eta = new Date(Date.now() + remainingMinutes * 60_000);
  return eta.toLocaleTimeString(getLocale(), { hour: "2-digit", minute: "2-digit" });
}

function formatFilamentLength(mm: number): string {
  const meters = mm / 1000;
  return `${formatNumber(meters, meters >= 10 ? 1 : 2)} m`;
}

export function CurrentTaskCard({
  job,
  prep,
  colors = null,
  online,
  busy,
  canControl = true,
  stage,
  onControl,
  onSpeedMode,
  onGoPrepare,
}: CurrentTaskCardProps) {
  const [pending, setPending] = useState(false);

  const active = job && (job.state === "printing" || job.state === "paused" || job.state === "preparing");

  const runControl = async (c: JobControl) => {
    setPending(true);
    try {
      await onControl(c);
    } finally {
      setPending(false);
    }
  };

  const askStop = async () => {
    if (!job) return;
    const choice = await confirm({
      tone: "danger",
      title: t.warnings.stopPrintTitle,
      description: t.warnings.stopPrintDesc(job.name || t.printer.workbench.task.title),
      choices: [
        { id: "cancel", label: t.printer.keep, variant: "ghost" },
        { id: "stop", label: t.warnings.stopPrintConfirm, variant: "destructive" },
      ],
    });
    if (choice !== "stop") return;
    await runControl("stop");
  };

  if (!active) {
    return (
      <section className="flex flex-col items-start gap-4 p-5">
        <div>
          <h3 className="flex items-center gap-2 text-xl font-medium tracking-[-0.03em]">
            <StatusDot tone={!online ? "off" : busy ? "warn" : "ok"} />
            {!online ? t.printer.offline : busy ? t.printer.busy : t.printer.workbench.task.idleTitle}
          </h3>
          <p className="mt-1.5 text-sm text-pretty text-muted-foreground">
            {online && busy ? t.printer.workbench.task.busyBody : job ? t.printer.workbench.task.clearBed : t.printer.workbench.task.idleBody}
          </p>
        </div>
        {!(online && busy) && (
          <Button className={primaryBtn} onClick={onGoPrepare}>
            {t.printer.workbench.task.goPrepare}
          </Button>
        )}
        {job && <p className="text-xs text-pretty text-muted-foreground">{t.printer.workbench.task.lastJob(job.name || "—", t.printer.jobState[job.state])}</p>}
      </section>
    );
  }

  const paused = job.state === "paused";

  return (
    <section className="@container p-5">
      <div className="grid gap-x-7 gap-y-4 @3xl:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-base font-semibold" title={job.name}>
                {job.name || t.printer.workbench.task.title}
              </h3>
              <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                <StatusDot tone={paused ? "warn" : "ok"} />
                {t.printer.jobState[job.state]}
              </p>
            </div>
          </div>

          {stage && job.state !== "preparing" && (
            <p role="status" className={cn("rounded-xl px-3 py-2 text-sm text-pretty", paused ? "bg-warning/12" : "bg-muted")}>
              {stage}
            </p>
          )}

          {job.state === "preparing" ? (
            <PrepSteps prep={prep} printMinutes={job.remainingMinutes} />
          ) : (
            <>
              <div>
                <div className="flex items-end justify-between gap-3">
                  <span className="font-num text-6xl leading-[0.9] font-medium tracking-[-0.06em]">
                    <AnimatedNumber value={job.progress} />
                    <span className="text-3xl text-muted-foreground">%</span>
                  </span>
                  {job.remainingMinutes !== null && (
                    <p className="text-right text-sm leading-snug">
                      {t.printer.workbench.task.left(t.printer.workbench.task.minutesShort(job.remainingMinutes))}
                      <span className="block text-xs text-muted-foreground tabular-nums">
                        {t.printer.workbench.task.endsAt(formatEta(job.remainingMinutes))}
                      </span>
                    </p>
                  )}
                </div>
                <div
                  className="mt-4 h-2.5 overflow-hidden rounded-full bg-muted shadow-[inset_0_1px_2px_rgb(0_0_0/0.25)]"
                  role="progressbar"
                  aria-label={job.name || t.printer.workbench.task.title}
                  aria-valuenow={job.progress}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <motion.div
                    className={cn(
                      "h-full origin-left rounded-full",
                      paused
                        ? "bg-amber-500"
                        : "bg-[linear-gradient(90deg,var(--primary),color-mix(in_oklab,var(--primary)_55%,white))] shadow-[0_0_14px_var(--primary)]",
                    )}
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: job.progress / 100 }}
                    transition={{ duration: 1.2, ease: [0.23, 1, 0.32, 1] }}
                  >
                    {!paused && <span className="progress-sheen block size-full rounded-full" />}
                  </motion.div>
                </div>
              </div>

              <dl className="grid grid-cols-3 gap-3">
                <Stat
                  label={t.printer.workbench.task.layers}
                  value={job.currentLayer !== null && job.totalLayers !== null ? t.printer.workbench.task.layerValue(job.currentLayer, job.totalLayers) : "—"}
                />
                <Stat
                  label={t.printer.workbench.task.elapsed}
                  value={job.elapsedMinutes !== null ? t.printer.workbench.task.minutesShort(job.elapsedMinutes) : "—"}
                />
                <Stat label={t.printer.workbench.task.filament} value={job.filamentUsedMm !== null ? formatFilamentLength(job.filamentUsedMm) : "—"} />
              </dl>
            </>
          )}

          {colors && <ColorChanges progress={colors} />}

          {job.reason && (
            <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{t.printer.workbench.task.failureReason(job.reason)}</p>
          )}
        </div>

        <div className="flex flex-col gap-4 @3xl:justify-center">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            {paused ? (
              <Button className={primaryBtn} disabled={pending || !canControl} onClick={() => void runControl("resume")}>
                <Play />
                {t.printer.resume}
              </Button>
            ) : (
              <Button variant="outline" disabled={pending || !canControl || job.state !== "printing"} onClick={() => void runControl("pause")}>
                <Pause />
                {t.printer.pause}
              </Button>
            )}
            <Button variant="destructive" disabled={pending || !canControl} onClick={() => void askStop()}>
              <Square />
              {t.printer.stop}
            </Button>
            {job.state === "preparing" && <p className="col-span-2 text-xs text-muted-foreground">{t.printer.workbench.task.pauseLater}</p>}
          </div>

          {job.speedModes.length > 0 && (
            <div>
              <p className="mb-1.5 text-xs text-muted-foreground">{t.printer.workbench.task.speedMode}</p>
              <div role="group" aria-label={t.printer.workbench.task.speedMode} className="flex flex-wrap gap-0.5 rounded-[1.125rem] bg-muted p-0.5">
                {job.speedModes.map((m) => {
                  const on = job.speedMode === m.mode;
                  return (
                    <button
                      key={m.mode}
                      type="button"
                      aria-pressed={on}
                      title={speedName(m.title)}
                      disabled={!canControl}
                      onClick={() => !on && void onSpeedMode(m.mode)}
                      className={cn(
                        "h-8 flex-auto rounded-full px-2 text-xs whitespace-nowrap font-medium transition-colors duration-150 outline-none focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default",
                        on ? "bg-card text-foreground shadow-xs dark:bg-white/[0.12]" : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {speedName(m.title)}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export function StatusDot({ tone }: { tone: "ok" | "warn" | "off" }) {
  return (
    <span
      aria-hidden="true"
      className={cn("size-2 shrink-0 rounded-full", tone === "ok" ? "bg-success" : tone === "warn" ? "bg-amber-500" : "bg-muted-foreground/60")}
    />
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-num text-sm">{value}</dd>
    </div>
  );
}
