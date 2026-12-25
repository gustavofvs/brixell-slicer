import { Droplets, ExternalLink } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/i18n";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { getLocale } from "@/lib/locale";
import { LUBRICATION_INTERVALS, lubricationGuide, lubricationSteps, type LubricationStatus } from "./lubrication";
import { panel, pillBtn, pillSelectTrigger, primaryBtn } from "./pillStyles";

const wholeHours = (hours: number) => formatNumber(Math.floor(hours));

/** On the overview, only while the printer is due: what to do and the two ways out. */
export function LubricationNotice({
  status,
  printing,
  onOpen,
  onSnooze,
}: {
  status: LubricationStatus;
  printing: boolean;
  onOpen: () => void;
  onSnooze: () => void;
}) {
  const tx = t.printer.workbench.lubrication;
  return (
    <section role="status" className={cn(panel, "flex flex-wrap items-center gap-x-4 gap-y-3 py-3.5 pr-3.5 pl-5")}>
      <Droplets aria-hidden="true" className="size-5 shrink-0 text-primary" />
      <div className="min-w-[15rem] flex-1">
        <p className="text-sm font-medium">{tx.noticeTitle}</p>
        <p className="mt-0.5 text-sm text-pretty text-muted-foreground">
          {status.due === "months" ? tx.dueMonths : status.doneAt === null ? tx.dueNever(wholeHours(status.totalHours)) : tx.dueHours(wholeHours(status.sinceHours))}
          {printing && ` ${tx.afterPrint}`}
        </p>
      </div>
      <div className="flex gap-1.5">
        <Button size="sm" variant="ghost" className={pillBtn()} onClick={onSnooze}>
          {tx.later}
        </Button>
        <Button size="sm" className={primaryBtn} onClick={onOpen}>
          {tx.howTo}
        </Button>
      </div>
    </section>
  );
}

/** On the device tab, always: the count, the steps and the interval. */
export function LubricationCard({
  model,
  status,
  busy,
  onDone,
  onIntervalChange,
}: {
  model: string;
  /** Null when the printer did not send its hours. */
  status: LubricationStatus | null;
  busy: boolean;
  onDone: () => void;
  onIntervalChange: (hours: number) => void;
}) {
  const tx = t.printer.workbench.lubrication;
  if (!status) {
    return (
      <section className={cn(panel, "px-6 py-5")}>
        <h3 className="text-base font-semibold">{tx.title}</h3>
        <p className="mt-1 text-sm text-pretty text-muted-foreground">{tx.noHours}</p>
      </section>
    );
  }

  const percent = Math.min(100, Math.round((status.sinceHours / status.everyHours) * 100));
  const headline = status.due === "months" ? tx.dueMonths : status.due ? tx.dueNow : tx.remaining(formatNumber(Math.ceil(status.remainingHours)));
  const intervals = [...new Set<number>([...LUBRICATION_INTERVALS, status.everyHours])].sort((a, b) => a - b);

  return (
    <section aria-label={tx.title} className={cn(panel, "grid grid-cols-2 gap-x-10 gap-y-6 px-6 py-5 max-[720px]:grid-cols-1")}>
      <div className="flex min-w-0 flex-col">
        <h3 className="text-base font-semibold">{tx.title}</h3>
        <p className={cn("mt-1 text-sm", status.due ? "font-medium text-amber-700 dark:text-amber-300" : "text-muted-foreground")}>{headline}</p>
        <div
          role="progressbar"
          aria-label={tx.progress}
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="mt-4 h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <div className={cn("h-full rounded-full", status.due ? "bg-warning" : "bg-primary")} style={{ width: `${percent}%` }} />
        </div>
        <p className="mt-2 text-xs text-muted-foreground tabular-nums">
          {tx.since(wholeHours(status.sinceHours), formatNumber(status.everyHours))}
          {" · "}
          {status.doneAt === null ? tx.neverRecorded : tx.lastDone(new Date(status.doneAt).toLocaleDateString(getLocale()))}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm">{tx.every}</span>
          <Select value={String(status.everyHours)} onValueChange={(v) => onIntervalChange(Number(v))}>
            <SelectTrigger size="sm" aria-label={tx.every} className={cn("w-32", pillSelectTrigger)}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {intervals.map((h) => (
                <SelectItem key={h} value={String(h)}>
                  {tx.hours(formatNumber(h))}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="mt-2 text-xs text-pretty text-muted-foreground">{tx.everyHint}</p>
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        <ol className="list-decimal space-y-1.5 pl-4 text-sm text-pretty marker:text-muted-foreground">
          {tx.steps[lubricationSteps(model)].map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <div className="mt-auto flex flex-wrap items-center gap-1.5">
          <Button size="sm" className={primaryBtn} disabled={busy} onClick={onDone}>
            {tx.done}
          </Button>
          <Button asChild size="sm" variant="ghost" className={pillBtn()}>
            <a href={lubricationGuide(model)} target="_blank" rel="noopener noreferrer">
              {tx.guide}
              <ExternalLink />
            </a>
          </Button>
        </div>
        {busy && <p className="text-xs text-muted-foreground">{tx.afterPrint}</p>}
      </div>
    </section>
  );
}
