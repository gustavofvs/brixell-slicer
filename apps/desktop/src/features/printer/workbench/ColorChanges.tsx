import { Hand, LoaderCircle } from "lucide-react";
import { t } from "@/i18n/pt-BR";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ColorProgress } from "../colorPlan";

/** The filament changes of the running print: how many are done, which comes next, and when it stops for one. */
export function ColorChanges({ progress }: { progress: ColorProgress }) {
  const { done, total, now, next, approximate } = progress;
  const tx = t.colorChanges;
  return (
    <section aria-label={tx.label} className={cn("flex flex-col gap-3 rounded-2xl p-4", now === "waiting" ? "bg-warning/12" : "bg-foreground/[0.045]")}>
      {now && next && (
        <div role="status" className="flex items-start gap-3">
          <span className="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-foreground/[0.06]">
            {now === "waiting" ? (
              <Hand aria-hidden="true" className="size-4.5" />
            ) : (
              <LoaderCircle aria-hidden="true" className="size-4.5 animate-spin motion-reduce:animate-none" />
            )}
            <Dot color={next.color} className="absolute -right-0.5 -bottom-0.5 size-3.5" />
          </span>
          <p className="min-w-0 text-sm font-semibold text-pretty">
            {tx[now](next.filament)}
            {now === "waiting" && <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{tx.waitingHint}</span>}
          </p>
        </div>
      )}
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-sm font-medium">{tx.label}</p>
          <p className="font-num text-sm">
            {approximate && "~"}
            {tx.of(done, total)}
          </p>
        </div>
        <div
          className="mt-2 h-1.5 overflow-hidden rounded-full bg-foreground/10"
          role="progressbar"
          aria-label={tx.label}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
          aria-valuetext={tx.of(done, total)}
        >
          <div className="h-full origin-left rounded-full bg-foreground transition-transform duration-500 ease-out" style={{ transform: `scaleX(${done / total})` }} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {next && !now && (
          <span className="flex min-w-0 items-center gap-1.5">
            <Dot color={next.color} className="size-3" />
            {tx.next(next.filament, formatNumber(next.layer))}
            {next.inSeconds !== null && `, ${tx.soon(t.printer.workbench.task.minutesShort(Math.max(1, Math.round(next.inSeconds / 60))))}`}
          </span>
        )}
        <span className="ml-auto tabular-nums">{tx.left(total - done)}</span>
      </div>
      {approximate && <p className="text-xs text-pretty text-muted-foreground">{tx.approximate}</p>}
    </section>
  );
}

function Dot({ color, className }: { color: string; className?: string }) {
  return <span aria-hidden="true" className={cn("shrink-0 rounded-full ring-1 ring-border-strong", className)} style={{ background: color }} />;
}
