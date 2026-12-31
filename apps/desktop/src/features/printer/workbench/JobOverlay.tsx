import { motion } from "motion/react";
import { useState } from "react";
import { ChevronDown, CircleSlash, Pause, Play, Square } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { getLocale } from "@/lib/locale";
import { BRIXELL_EASE } from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { CloudJob, JobControl } from "../cloudApi";
import type { ColorProgress } from "../colorPlan";
import { wasPausedHere } from "../printerApi";
import { PREP_STAGES, type PrepView } from "../prepStages";
import { AnimatedNumber } from "./LiveVisuals";
import { prepTimeLeft } from "./PrepSteps";

interface JobOverlayProps {
  job: CloudJob;
  prep: PrepView | null;
  colors: ColorProgress | null;
  stage?: string;
  /** Color of the filament printing now. */
  color: string;
  canControl: boolean;
  onControl: (control: JobControl) => Promise<void>;
  onSpeedMode: (mode: number) => Promise<void>;
  /** Set when the print has parts to leave out one of. */
  onSkipPart?: () => void;
}

const speedName = (title: string) => t.printer.workbench.task.speedNames[title.trim().toLowerCase()] ?? title;

function endsAt(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toLocaleTimeString(getLocale(), { hour: "2-digit", minute: "2-digit" });
}

const rise = (order: number) => ({
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
  transition: { delay: 0.25 + order * 0.08, duration: 0.5, ease: BRIXELL_EASE },
});

/**
 * The running job laid over the part itself: what it is, how far it got, when it ends
 * and the controls, in glass around the drawing instead of a box of loose numbers.
 * The camera shows through here, so only short lines along the edges: lists and explanations
 * (steps before the print, color changes) have their own place beside the stage.
 */
export function JobOverlay({ job, prep, colors, stage, color, canControl, onControl, onSpeedMode, onSkipPart }: JobOverlayProps) {
  const [pending, setPending] = useState(false);
  const paused = job.state === "paused";
  const preparing = job.state === "preparing";
  const task = t.printer.workbench.task;

  const run = async (c: JobControl) => {
    setPending(true);
    try {
      await onControl(c);
    } finally {
      setPending(false);
    }
  };
  const askStop = async () => {
    const choice = await confirm({
      tone: "danger",
      title: t.warnings.stopPrintTitle,
      description: t.warnings.stopPrintDesc(job.name || task.title),
      choices: [
        { id: "cancel", label: t.printer.keep, variant: "ghost" },
        { id: "stop", label: t.warnings.stopPrintConfirm, variant: "destructive" },
      ],
    });
    if (choice === "stop") await run("stop");
  };

  const layerText = job.currentLayer !== null && job.totalLayers !== null ? task.layerValue(job.currentLayer, job.totalLayers) : null;
  const accent = paused ? "#f59e0b" : color;

  const title = (
    <motion.div {...rise(0)} className="glass flex max-w-full min-w-0 items-center gap-2.5 rounded-full py-1.5 pr-4 pl-3">
      <span className={cn("size-2 shrink-0 rounded-full", paused ? "bg-amber-500" : "bg-success motion-safe:animate-pulse")} />
      <span className="truncate text-sm font-semibold" title={job.name}>
        {job.name || task.title}
      </span>
      <span className="hidden shrink-0 text-xs text-muted-foreground @xl:inline">{t.printer.jobState[job.state]}</span>
    </motion.div>
  );

  const percent = (
    <span className="font-num text-[clamp(3.5rem,6vw,5.5rem)] leading-[0.85] font-medium tracking-[-0.06em] [text-shadow:0_2px_24px_rgb(0_0_0/0.35)]">
      <AnimatedNumber value={job.progress} />
      <span className="text-[0.45em] text-muted-foreground">%</span>
    </span>
  );

  const time =
    job.remainingMinutes !== null ? (
      <span className="block text-sm">
        {task.left(task.minutesShort(job.remainingMinutes))}
        <span className="text-muted-foreground"> · {task.endsAt(endsAt(job.remainingMinutes))}</span>
      </span>
    ) : null;

  const controls = (
    <div className="flex items-center gap-1.5">
      {paused ? (
        <Hint label={t.printer.resume}>
          <Button size="icon" className="rounded-full" aria-label={t.printer.resume} disabled={pending || !canControl} onClick={() => void run("resume")}>
            <Play />
          </Button>
        </Hint>
      ) : (
        <Hint label={t.printer.pause}>
          <Button
            size="icon"
            variant="secondary"
            className="rounded-full"
            aria-label={t.printer.pause}
            disabled={pending || !canControl || job.state !== "printing"}
            onClick={() => void run("pause")}
          >
            <Pause />
          </Button>
        </Hint>
      )}
      {onSkipPart && !preparing && (
        <Hint label={t.printer.skip.open}>
          <Button
            size="icon"
            variant="secondary"
            className="rounded-full"
            aria-label={t.printer.skip.open}
            // Also on a printer that only lets itself be watched: there it teaches where to do it.
            disabled={pending}
            onClick={onSkipPart}
          >
            <CircleSlash />
          </Button>
        </Hint>
      )}
      <Hint label={t.printer.stop}>
        <Button
          size="icon"
          variant="secondary"
          className="rounded-full text-destructive hover:bg-destructive/15"
          aria-label={t.printer.stop}
          disabled={pending || !canControl}
          onClick={() => void askStop()}
        >
          <Square />
        </Button>
      </Hint>
    </div>
  );

  const speeds =
    job.speedModes.length > 0 ? (
      <div role="group" aria-label={task.speedMode} className="hidden gap-0.5 rounded-full bg-foreground/[0.06] p-0.5 @3xl:flex">
        {job.speedModes.map((m) => {
          const on = job.speedMode === m.mode;
          return (
            <button
              key={m.mode}
              type="button"
              aria-pressed={on}
              disabled={!canControl}
              onClick={() => !on && void onSpeedMode(m.mode)}
              className={cn(
                "h-8 rounded-full px-3 text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ring",
                on ? "bg-card text-foreground shadow-xs dark:bg-white/[0.14]" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {speedName(m.title)}
            </button>
          );
        })}
      </div>
    ) : null;

  const speedNow = job.speedModes.find((m) => m.mode === job.speedMode);
  /** On a narrow stage the row of speeds would run over the numbers and out of the picture: one button with the current one. */
  const speedMenu =
    job.speedModes.length > 0 ? (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="secondary" size="sm" className="rounded-full @3xl:hidden" disabled={!canControl} aria-label={task.speedMode}>
            {speedNow ? speedName(speedNow.title) : task.speedMode}
            <ChevronDown className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end">
          <DropdownMenuRadioGroup value={String(job.speedMode)} onValueChange={(v) => Number(v) !== job.speedMode && void onSpeedMode(Number(v))}>
            {job.speedModes.map((m) => (
              <DropdownMenuRadioItem key={m.mode} value={String(m.mode)}>
                {speedName(m.title)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null;

  const extras = (
    <>
      {paused && !stage && !job.reason && !wasPausedHere(job.projectId) && (
        <p className="glass rounded-2xl px-3 py-2 text-sm text-pretty">{task.pausedElsewhere}</p>
      )}
      {stage && !preparing && <p className={cn("glass rounded-2xl px-3 py-2 text-sm text-pretty", paused && "text-amber-700 dark:text-amber-300")}>{stage}</p>}
      {job.reason && <p className="glass rounded-2xl px-3 py-2 text-sm text-destructive">{task.failureReason(job.reason)}</p>}
      {colors?.now && colors.next && <p className="glass rounded-2xl px-3 py-2 text-sm text-pretty">{t.colorChanges[colors.now](colors.next.filament)}</p>}
    </>
  );

  const step = prep?.stage ? PREP_STAGES.indexOf(prep.stage) : -1;
  const prepLeft = prepTimeLeft(prep);

  return (
    <div className="@container pointer-events-none absolute inset-0 text-left">
      {/* The camera's own buttons have the right end of this line. */}
      <div className="absolute top-4 left-4 flex max-w-[calc(100%-18rem)] flex-col items-start gap-2">
        {title}
        <div className="pointer-events-auto flex max-w-xs flex-col gap-2">{extras}</div>
      </div>
      <motion.div {...rise(1)} className={cn("absolute bottom-6 left-6 flex flex-col gap-1.5", preparing ? "max-w-[60%]" : "max-w-[calc(100%-18rem)] @3xl:max-w-[calc(100%-34rem)]")}>
        {preparing ? (
          <>
            <span className="text-2xl leading-tight font-medium tracking-[-0.04em] text-balance [text-shadow:0_2px_24px_rgb(0_0_0/0.35)]">
              {prep?.stage ? t.printer.prep.now[prep.stage] : t.printer.prep.unknown}
            </span>
            {prepLeft && <span className="text-sm tabular-nums">{prepLeft}</span>}
          </>
        ) : (
          <>
            {percent}
            {time}
          </>
        )}
        {!preparing && layerText && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {task.layers} <span>{layerText}</span>
          </span>
        )}
      </motion.div>
      <motion.div {...rise(2)} className="glass pointer-events-auto absolute right-4 bottom-5 flex items-center gap-2 rounded-full p-1.5">
        {!preparing && speeds}
        {!preparing && speedMenu}
        {controls}
      </motion.div>
      {/* Progress along the bottom edge of the stage: one piece for each step until the print starts */}
      {preparing ? (
        <div aria-hidden="true" className="absolute inset-x-0 bottom-0 flex h-[3px] gap-1">
          {PREP_STAGES.map((s, i) => (
            <span
              key={s}
              className={cn(
                "flex-1",
                i < step || (!!prep && s in prep.done) ? "bg-success" : i === step ? "bg-primary motion-safe:animate-pulse" : "bg-foreground/20",
              )}
            />
          ))}
        </div>
      ) : (
        <div
          className="absolute inset-x-0 bottom-0 h-[3px] bg-foreground/10"
          role="progressbar"
          aria-label={job.name || task.title}
          aria-valuenow={job.progress}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <motion.div
            className="relative h-full origin-left overflow-hidden"
            style={{ backgroundColor: accent, boxShadow: `0 0 14px ${accent}` }}
            initial={{ scaleX: 0 }}
            animate={{ scaleX: job.progress / 100 }}
            transition={{ duration: 1.2, ease: BRIXELL_EASE }}
          >
            {!paused && <span className="progress-sheen absolute inset-0" />}
          </motion.div>
        </div>
      )}
    </div>
  );
}
