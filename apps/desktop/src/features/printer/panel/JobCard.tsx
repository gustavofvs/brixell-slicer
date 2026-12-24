import { AlertTriangle, Box, Check, Loader2, Pause, Play, Square, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n/pt-BR";
import { cn } from "@/lib/utils";
import { cloudApi, type LiveJob, type Stage } from "../cloudApi";
import { Card, Stat } from "./Card";
import { clock, duration, finishAt, isRunning, rgbCss, timeline, type Step } from "./live";

/** Job thumbnails come through the app (the window loads only its own images). */
function useThumb(url: string | null): string | null {
  const [got, setGot] = useState<{ url: string; data: string } | null>(null);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    void cloudApi.image(url).then(
      (data) => alive && setGot({ url, data }),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [url]);
  return got && got.url === url ? got.data : null;
}

export function JobThumb({ url, className }: { url: string | null; className?: string }) {
  const src = useThumb(url);
  return (
    <div className={cn("flex items-center justify-center overflow-hidden rounded-xl bg-muted", className)}>
      {src ? <img src={src} alt="" className="size-full object-contain" draggable={false} /> : <Box className="size-8 text-muted-foreground/60" aria-hidden="true" />}
    </div>
  );
}

const TONE: Record<Stage, string> = {
  downloading: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  checking: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  preheating: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
  slicing: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  printing: "bg-primary/15 text-primary",
  paused: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  finished: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  cancelled: "bg-muted text-muted-foreground",
  unknown: "bg-muted text-muted-foreground",
};

export function StagePill({ stage }: { stage: Stage }) {
  return <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium", TONE[stage])}>{t.panel.stage[stage]}</span>;
}

function Ring({ value, paused }: { value: number; paused: boolean }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative size-36 shrink-0">
      <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden="true">
        <circle cx="60" cy="60" r={r} fill="none" stroke="currentColor" strokeOpacity="0.08" strokeWidth="10" />
        <motion.circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          stroke={paused ? "var(--warning)" : "var(--primary)"}
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={c}
          initial={false}
          animate={{ strokeDashoffset: c * (1 - value / 100) }}
          transition={{ duration: 0.8, ease: [0.2, 0.8, 0.2, 1] }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
        <span className="text-3xl font-semibold tabular-nums tracking-tight">{value}%</span>
      </div>
    </div>
  );
}

/** The part growing layer by layer: done layers filled, the current one glowing. */
function LayerStack({ current, total, color }: { current: number; total: number; color: string }) {
  const still = useReducedMotion();
  const bars = 18;
  const done = Math.min(bars, Math.floor((current / total) * bars));
  return (
    <div className="flex h-36 w-7 shrink-0 flex-col-reverse gap-[3px]" aria-hidden="true">
      {Array.from({ length: bars }, (_, i) => {
        const isDone = i < done;
        const isNow = i === done && current < total;
        return (
          <motion.span
            key={i}
            className={cn("block flex-1 rounded-[3px]", !isDone && !isNow && "bg-muted")}
            style={isDone || isNow ? { background: color } : undefined}
            initial={false}
            animate={isNow && !still ? { opacity: [0.35, 1, 0.35] } : { opacity: isDone ? 0.9 : 1 }}
            transition={isNow ? { duration: 1.6, repeat: Infinity } : { duration: 0.3 }}
          />
        );
      })}
    </div>
  );
}

function Timeline({ steps }: { steps: Step[] }) {
  return (
    <ol className="grid grid-cols-5 gap-1" aria-label={t.panel.job}>
      {steps.map((s, i) => (
        <li key={s.stage} className="flex min-w-0 flex-col gap-1.5">
          <div className="flex items-center gap-1">
            <span
              className={cn(
                "flex size-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-semibold",
                s.state === "done" && "border-transparent bg-primary text-primary-foreground",
                s.state === "current" && "border-primary text-primary",
                s.state === "todo" && "border-border text-muted-foreground",
                s.state === "failed" && "border-transparent bg-destructive text-destructive-foreground",
              )}
            >
              {s.state === "done" ? <Check className="size-3" /> : s.state === "failed" ? <X className="size-3" /> : s.state === "current" ? <Loader2 className="size-3 animate-spin" /> : i + 1}
            </span>
            {i < steps.length - 1 && <span className={cn("h-0.5 flex-1 rounded-full", s.state === "done" ? "bg-primary" : "bg-border")} />}
          </div>
          <span className={cn("truncate text-xs", s.state === "todo" ? "text-muted-foreground" : "font-medium")}>{t.panel.steps[s.stage as keyof typeof t.panel.steps]}</span>
          <span className="h-4 truncate text-[11px] text-muted-foreground tabular-nums">
            {s.at ? new Date(s.at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : ""}
          </span>
        </li>
      ))}
    </ol>
  );
}

interface JobCardProps {
  job: LiveJob | null;
  seen: Partial<Record<Stage, number>>;
  pending: Record<string, boolean>;
  onControl: (c: "pause" | "resume" | "stop") => void;
  now: number;
}

export function JobCard({ job, seen, pending, onControl, now }: JobCardProps) {
  const [confirm, setConfirm] = useState(false);
  const running = isRunning(job);

  if (!job) {
    return (
      <Card title={t.panel.job} icon={Box} className="xl:col-span-7">
        <p className="py-10 text-center text-sm text-muted-foreground">{t.panel.noJob}</p>
      </Card>
    );
  }

  const color = job.materials[0] ? rgbCss(job.materials[0].color) : "var(--primary)";
  const layer = job.currentLayer !== null && job.totalLayers ? { current: job.currentLayer, total: job.totalLayers } : null;
  const heightNow = layer && job.modelHeight ? (job.modelHeight * layer.current) / layer.total : null;
  const end = running ? finishAt(job.remainingMinutes, now) : job.endedAt ? new Date(job.endedAt * 1000) : null;

  return (
    <Card title={running ? t.panel.job : t.panel.lastJob} icon={Box} className="xl:col-span-7" action={<StagePill stage={job.stage} />}>
      <div className="flex flex-wrap items-center gap-5">
        <JobThumb url={job.image} className="size-36 shrink-0" />
        <Ring value={job.progress} paused={job.stage === "paused"} />
        {layer && <LayerStack current={layer.current} total={layer.total} color={color} />}
        <div className="grid min-w-48 flex-1 grid-cols-2 gap-x-4 gap-y-3">
          <p className="col-span-2 truncate text-lg font-semibold tracking-tight" title={job.name}>
            {job.name || "—"}
          </p>
          <Stat label={t.panel.layer} value={layer ? t.panel.layerOf(layer.current, layer.total) : "—"} />
          <Stat label={t.panel.remaining} value={running ? duration(job.remainingMinutes) : "—"} />
          <Stat label={t.panel.elapsed} value={duration(job.elapsedMinutes)} />
          <Stat label={t.panel.endsAt} value={clock(end, now)} />
          {heightNow !== null && job.modelHeight !== null && (
            <Stat className="col-span-2" label={t.panel.heightLabel} value={t.panel.height(heightNow.toFixed(1), job.modelHeight.toFixed(1))} />
          )}
        </div>
      </div>

      <Timeline steps={timeline(job, seen)} />

      {job.stage === "downloading" && job.downloadProgress !== null && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-sky-500 transition-[width] duration-500" style={{ width: `${job.downloadProgress}%` }} />
          </div>
          {t.panel.download(job.downloadProgress)}
        </div>
      )}

      {job.message && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>
            <span className="font-medium">{t.panel.message}:</span> {job.message}
          </span>
        </p>
      )}

      {job.materials.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label={t.panel.materials}>
          {job.materials.map((m) => (
            <span key={m.filament} className="flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs">
              <span className="size-3 rounded-full border border-border" style={{ background: rgbCss(m.color) }} />
              {m.material || "—"}
              {m.slot !== null && <span className="text-muted-foreground">· {t.panel.slot(m.slot + 1)}</span>}
              {m.grams !== null && <span className="text-muted-foreground">· {t.panel.grams(m.grams)}</span>}
            </span>
          ))}
        </div>
      )}

      {running && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {confirm ? (
            <>
              <span className="text-sm">{t.panel.stopConfirm}</span>
              <Button
                size="sm"
                variant="destructive"
                disabled={pending.stop}
                onClick={() => {
                  setConfirm(false);
                  onControl("stop");
                }}
              >
                {t.panel.stopYes}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>
                {t.panel.keep}
              </Button>
            </>
          ) : (
            <>
              {job.stage === "paused" ? (
                <Button size="sm" disabled={pending.resume} onClick={() => onControl("resume")}>
                  {pending.resume ? <Loader2 className="animate-spin" /> : <Play />}
                  {t.panel.resume}
                </Button>
              ) : (
                <Button size="sm" variant="outline" disabled={job.stage !== "printing" || pending.pause} onClick={() => onControl("pause")}>
                  {pending.pause ? <Loader2 className="animate-spin" /> : <Pause />}
                  {t.panel.pause}
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
                <Square />
                {t.panel.stop}
              </Button>
            </>
          )}
        </div>
      )}
    </Card>
  );
}
