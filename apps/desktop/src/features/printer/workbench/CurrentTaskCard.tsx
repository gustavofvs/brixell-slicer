import { ArrowRight, Clock, Layers, Pause, Play, Square } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/i18n/pt-BR";
import { cn } from "@/lib/utils";
import type { CloudJob, JobControl } from "../cloudApi";
import { pillBtn, pillSelectTrigger } from "./pillStyles";

interface CurrentTaskCardProps {
  job: CloudJob | null;
  online: boolean;
  busy: boolean;
  onControl: (control: JobControl) => Promise<void>;
  onSpeedMode: (mode: number) => Promise<void>;
  onGoPrepare: () => void;
}

function formatEta(remainingMinutes: number): string {
  const eta = new Date(Date.now() + remainingMinutes * 60_000);
  return eta.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

function formatFilamentLength(mm: number): string {
  const meters = mm / 1000;
  return `${meters.toFixed(meters >= 10 ? 1 : 2)} m`;
}

export function CurrentTaskCard({ job, online, busy, onControl, onSpeedMode, onGoPrepare }: CurrentTaskCardProps) {
  const [confirmStop, setConfirmStop] = useState(false);
  const [pending, setPending] = useState(false);

  const active = job && (job.state === "printing" || job.state === "paused" || job.state === "preparing");

  const runControl = async (c: JobControl) => {
    setPending(true);
    setConfirmStop(false);
    try {
      await onControl(c);
    } finally {
      setPending(false);
    }
  };

  if (!active) {
    return (
      <section className="flex flex-col gap-4 rounded-2xl border border-border bg-card/90 p-5 shadow-card">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">{t.printer.workbench.task.title}</h2>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
              !online
                ? "bg-muted text-muted-foreground"
                : busy
                  ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
            }`}
          >
            {online && !busy && <span className="size-1.5 rounded-full bg-current" />}
            {!online ? t.printer.offline : busy ? t.printer.busy : t.printer.online}
          </span>
        </div>

        <div className="flex flex-col gap-3">
          <div>
            <p className="text-base font-semibold tracking-tight">{t.printer.workbench.task.idleTitle}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t.printer.workbench.task.idleBody}</p>
          </div>
          {job && (
            <p className="w-fit rounded-full border border-border bg-muted/45 px-2.5 py-1 text-2xs text-muted-foreground">
              {t.printer.workbench.task.lastJob(job.name || "—", t.printer.jobState[job.state])}
            </p>
          )}
          <Button
            size="sm"
            className="w-fit rounded-full bg-primary px-4 text-primary-foreground hover:bg-primary-hover"
            onClick={onGoPrepare}
          >
            {t.printer.workbench.task.goPrepare}
            <ArrowRight />
          </Button>
        </div>
      </section>
    );
  }

  const stateTone =
    job.state === "paused"
      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
      : job.state === "preparing"
        ? "bg-blue-500/15 text-blue-700 dark:text-blue-300"
        : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-border bg-card/90 p-5 shadow-card" aria-live="polite">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3.5">
          {job.imageUrl && (
            <img
              src={job.imageUrl}
              alt={job.name}
              className="size-14 shrink-0 rounded-xl border border-border bg-muted object-cover"
              draggable={false}
            />
          )}
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold">{job.name || t.printer.workbench.task.title}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${stateTone}`}>
                {job.state === "printing" && <span className="size-1.5 rounded-full bg-current" />}
                {t.printer.jobState[job.state]}
              </span>
              {job.layerHeight !== null && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {t.printer.workbench.task.layerHeight(job.layerHeight.toFixed(2))}
                </span>
              )}
            </div>
          </div>
        </div>
        <span className="shrink-0 font-num text-2xl tracking-tight">{job.progress}%</span>
      </div>

      {/* Progress bar */}
      <div
        className="h-2.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuenow={job.progress}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <motion.div
          className={`h-full rounded-full ${job.state === "paused" ? "bg-amber-500" : "bg-primary"}`}
          initial={false}
          animate={{ width: `${job.progress}%` }}
          transition={{ duration: 0.45, ease: [0.23, 1, 0.32, 1] }}
        />
      </div>

      {/* Stats row */}
      <dl className="grid grid-cols-2 gap-2.5">
        <Stat
          icon={<Layers className="size-3.5" />}
          label={t.printer.workbench.task.layers}
          value={
            job.currentLayer !== null && job.totalLayers !== null
              ? t.printer.workbench.task.layerValue(job.currentLayer, job.totalLayers)
              : "—"
          }
        />
        <Stat
          icon={<Clock className="size-3.5" />}
          label={t.printer.workbench.task.elapsed}
          value={job.elapsedMinutes !== null ? t.printer.workbench.task.minutesShort(job.elapsedMinutes) : "—"}
        />
        <Stat
          icon={<Clock className="size-3.5" />}
          label={t.printer.workbench.task.remaining}
          value={
            job.remainingMinutes !== null
              ? `${t.printer.workbench.task.minutesShort(job.remainingMinutes)}`
              : "—"
          }
          sub={job.remainingMinutes !== null ? `${t.printer.workbench.task.eta} ${formatEta(job.remainingMinutes)}` : undefined}
        />
        <Stat
          label={t.printer.workbench.task.filament}
          value={job.filamentUsedMm !== null ? formatFilamentLength(job.filamentUsedMm) : "—"}
        />
      </dl>

      {job.reason && <p className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive">{t.printer.workbench.task.failureReason(job.reason)}</p>}

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3.5">
        {job.speedModes.length > 0 ? (
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">{t.printer.workbench.task.speedMode}</span>
            <Select
              value={job.speedMode === null ? undefined : String(job.speedMode)}
              onValueChange={(v) => void onSpeedMode(Number(v))}
            >
              <SelectTrigger size="sm" className={cn("w-40", pillSelectTrigger)} aria-label={t.printer.workbench.task.speedMode}>
                <SelectValue placeholder="—" />
              </SelectTrigger>
              <SelectContent>
                {job.speedModes.map((m) => (
                  <SelectItem key={m.mode} value={String(m.mode)}>
                    {m.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : (
          <span />
        )}

        {confirmStop ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-foreground">{t.printer.stopConfirm}</span>
            <Button size="sm" variant="ghost" className={pillBtn("danger")} disabled={pending} onClick={() => void runControl("stop")}>
              {t.printer.stopYes}
            </Button>
            <Button size="sm" variant="ghost" className={pillBtn()} disabled={pending} onClick={() => setConfirmStop(false)}>
              {t.printer.keep}
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            {job.state === "paused" ? (
              <Button size="sm" variant="ghost" className={pillBtn("active")} disabled={pending} onClick={() => void runControl("resume")}>
                <Play />
                {t.printer.resume}
              </Button>
            ) : (
              <Button size="sm" variant="ghost" className={pillBtn()} disabled={pending || job.state !== "printing"} onClick={() => void runControl("pause")}>
                <Pause />
                {t.printer.pause}
              </Button>
            )}
            <Button size="sm" variant="ghost" className={pillBtn("danger")} disabled={pending} onClick={() => setConfirmStop(true)}>
              <Square />
              {t.printer.stop}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

function Stat({ icon, label, value, sub }: { icon?: React.ReactNode; label: string; value: string; sub?: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-2xl border border-border px-3.5 py-2.5">
      <dt className="flex items-center gap-1 text-2xs text-muted-foreground">
        {icon}
        {label}
      </dt>
      <dd className="font-num text-sm">{value}</dd>
      {sub && <span className="text-2xs text-muted-foreground tabular-nums">{sub}</span>}
    </div>
  );
}
