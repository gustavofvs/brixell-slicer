import { ChevronDown } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { getLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";
import type { CloudJob } from "../cloudApi";
import type { ColorProgress } from "../colorPlan";
import { minutesChange } from "../speedSaving";
import { speedName } from "./speedName";

export function endsAt(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toLocaleTimeString(getLocale(), { hour: "2-digit", minute: "2-digit" });
}

interface SpeedPickerProps {
  job: CloudJob;
  colors: ColorProgress | null;
  disabled: boolean;
  onPick: (mode: number) => Promise<void>;
}

/** The printer's speeds, each with what it would do to the time still left. */
export function SpeedPicker({ job, colors, disabled, onPick }: SpeedPickerProps) {
  if (job.speedModes.length === 0) return null;
  const task = t.printer.workbench.task;
  const text = task.speedTime;
  const speeds = job.speedModes.map((m) => {
    const on = job.speedMode === m.mode;
    const change = on ? null : minutesChange(job, m.mode);
    const time = change === null ? "" : task.minutesShort(Math.abs(change));
    const short = on ? text.now : change === null ? "—" : change === 0 ? "≈" : `${change < 0 ? "−" : "+"}${time}`;
    let hint: string | null = null;
    if (!on && job.remainingMinutes) {
      if (change === null) hint = text.unknown;
      else if (change === 0) hint = text.same;
      else hint = (change < 0 ? text.sooner : text.later)(time, endsAt(job.remainingMinutes + change));
      // The filament swaps still to come take the same time at any speed.
      if (change && colors && colors.done < colors.total) hint += ` ${text.colors}`;
    }
    return { mode: m.mode, name: speedName(m.title), on, change, short, hint };
  });
  const known = speeds.some((s) => s.change !== null);
  const current = speeds.find((s) => s.on);
  const tone = (change: number | null) => (change !== null && change < 0 ? "text-success" : "text-muted-foreground");

  return (
    <>
      <div role="group" aria-label={task.speedMode} className="hidden gap-0.5 rounded-full bg-foreground/[0.06] p-0.5 @3xl:flex">
        {speeds.map((s) => (
          <Hint key={s.mode} label={s.hint} off={!s.hint} side="top">
            <button
              type="button"
              aria-pressed={s.on}
              disabled={disabled}
              onClick={() => !s.on && void onPick(s.mode)}
              className={cn(
                "flex flex-col items-center justify-center rounded-full px-3.5 text-xs leading-tight font-medium whitespace-nowrap transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ring",
                known ? "h-10" : "h-8",
                s.on ? "bg-card text-foreground shadow-xs dark:bg-white/[0.14]" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {s.name}
              {known && <span className={cn("text-[0.6875rem] font-normal tabular-nums", tone(s.change))}>{s.short}</span>}
            </button>
          </Hint>
        ))}
      </div>
      {/* On a narrow stage the row of speeds would run over the numbers and out of the picture: one button with the current one. */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="secondary" size="sm" className="rounded-full @3xl:hidden" disabled={disabled} aria-label={task.speedMode}>
            {current?.name ?? task.speedMode}
            <ChevronDown className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end">
          <DropdownMenuRadioGroup value={String(job.speedMode)} onValueChange={(v) => Number(v) !== job.speedMode && void onPick(Number(v))}>
            {speeds.map((s) => (
              <DropdownMenuRadioItem key={s.mode} value={String(s.mode)}>
                {s.name}
                {known && <span className={cn("ml-auto pl-4 text-xs tabular-nums", tone(s.change))}>{s.short}</span>}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
