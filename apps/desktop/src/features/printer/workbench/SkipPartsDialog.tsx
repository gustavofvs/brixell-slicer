import { useId, useState } from "react";
import { Check, CircleSlash, Info, Loader2 } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { middle, plateView, type PrintedPart } from "../skipParts";

interface SkipPartsDialogProps {
  parts: PrintedPart[];
  /** Numbers of the parts already left out. */
  skipped: number[];
  /** Width and depth of the plate, mm. */
  bed: [number, number];
  /** False when only the printer's own screen can do it: the map says which part to touch there. */
  fromHere: boolean;
  /** A Bambu Lab, whose phone app can do it as well as the screen. */
  bambu?: boolean;
  /** Says whether the printer took it. */
  onSkip: (ids: number[]) => Promise<boolean>;
  onClose: () => void;
}

/** The plate from above: the person touches what failed and the printer goes on without it. */
export function SkipPartsDialog({ parts, skipped, bed, fromHere, bambu = false, onSkip, onClose }: SkipPartsDialogProps) {
  const [chosen, setChosen] = useState<number[]>([]);
  const [sending, setSending] = useState(false);
  const stripes = useId();
  const tx = t.printer.skip;
  const view = plateView(parts, bed);
  const going = parts.filter((p) => !skipped.includes(p.id));
  const picked = going.filter((p) => chosen.includes(p.id));
  const lastOne = going.length <= 1;
  const all = going.length > 1 && picked.length === going.length;

  const toggle = (id: number) => {
    if (sending || skipped.includes(id) || lastOne) return;
    // The printer's screen takes one at a time, and here the map only shows which.
    setChosen((now) => (now.includes(id) ? now.filter((n) => n !== id) : fromHere ? [...now, id] : [id]));
  };
  const send = async () => {
    setSending(true);
    try {
      if (await onSkip(picked.map((p) => p.id))) onClose();
    } finally {
      setSending(false);
    }
  };

  // The number keeps its size on screen whatever part of the plate shows.
  const unit = Math.max(view.w, view.h) / 100;
  const flip = (y: number) => 2 * view.y + view.h - y;

  return (
    <Dialog open onOpenChange={(open) => !open && !sending && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{tx.title}</DialogTitle>
          <DialogDescription>{fromHere ? tx.body : bambu ? tx.bambuBody : tx.screenBody}</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-5 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <figure className="flex min-w-0 flex-col gap-2">
            {/* The list beside it does the same for the keyboard and screen readers. */}
            <svg
              aria-hidden="true"
              viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
              className="max-h-[36dvh] sm:max-h-[46dvh] w-full rounded-2xl border border-border bg-muted/50"
            >
              <defs>
                <pattern id={stripes} width={unit * 2.4} height={unit * 2.4} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <rect width={unit * 0.8} height={unit * 2.4} className="fill-muted-foreground/45" />
                </pattern>
              </defs>
              {parts.map((p, i) => {
                const gone = skipped.includes(p.id);
                const on = !gone && chosen.includes(p.id);
                const [cx, cy] = middle(p.outline);
                return (
                  <g key={p.id} onClick={() => toggle(p.id)} className={cn(!gone && !lastOne && "group cursor-pointer")}>
                    <polygon
                      points={p.outline.map(([x, y]) => `${x},${flip(y)}`).join(" ")}
                      strokeWidth={unit * 0.6}
                      strokeLinejoin="round"
                      fill={gone ? `url(#${stripes})` : undefined}
                      className={cn(
                        "transition-[fill,stroke] duration-150",
                        gone
                          ? "stroke-muted-foreground/50"
                          : on
                            ? "fill-destructive/70 stroke-destructive"
                            : "fill-primary/25 stroke-primary/80 group-hover:fill-primary/45",
                      )}
                    />
                    <circle cx={cx} cy={flip(cy)} r={unit * 3.4} className={cn(on ? "fill-destructive" : "fill-background")} />
                    <text
                      x={cx}
                      y={flip(cy)}
                      fontSize={unit * 4}
                      textAnchor="middle"
                      dominantBaseline="central"
                      className={cn("font-semibold select-none", on ? "fill-white" : gone ? "fill-muted-foreground" : "fill-foreground")}
                    >
                      {i + 1}
                    </text>
                  </g>
                );
              })}
            </svg>
            <figcaption className="text-center text-xs text-muted-foreground">{tx.front}</figcaption>
          </figure>

          <div className="flex min-w-0 flex-col gap-4">
            <ul className="flex flex-col gap-1.5">
              {parts.map((p, i) => {
                const gone = skipped.includes(p.id);
                const on = !gone && chosen.includes(p.id);
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      aria-pressed={on}
                      disabled={gone || lastOne || sending}
                      onClick={() => toggle(p.id)}
                      className={cn(
                        "flex min-h-11 w-full items-center gap-3 rounded-xl border px-3 py-2 text-left text-sm transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default",
                        on ? "border-destructive/50 bg-destructive/12" : "border-border bg-muted/60 enabled:hover:bg-accent",
                        gone && "text-muted-foreground",
                      )}
                    >
                      <span className="w-5 shrink-0 text-center font-num text-muted-foreground">{i + 1}</span>
                      <span className="min-w-0 flex-1 truncate" title={p.name}>
                        {p.name}
                      </span>
                      {gone ? <span className="shrink-0 text-xs">{tx.skipped}</span> : on && <Check className="size-4 shrink-0 text-destructive" />}
                    </button>
                  </li>
                );
              })}
            </ul>
            {!fromHere && (
              <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm text-pretty">
                {tx.screenSteps(picked[0] ? parts.indexOf(picked[0]) + 1 : null).map((step, i) => (
                  <li key={step}>{bambu && i === 0 ? tx.bambuStep : step}</li>
                ))}
              </ol>
            )}
            <p className="flex gap-2 text-xs text-pretty text-muted-foreground">
              <Info className="mt-px size-4 shrink-0" />
              {tx.loose}
            </p>
          </div>
        </DialogBody>
        <DialogFooter>
          <p role="status" className="mr-auto min-w-0 flex-1 text-sm text-pretty text-muted-foreground">
            {lastOne || all ? tx.lastOne : fromHere && picked.length > 0 ? tx.noUndo : null}
          </p>
          <Button variant="ghost" disabled={sending} onClick={onClose}>
            {fromHere ? tx.cancel : t.common.close}
          </Button>
          {fromHere && (
            <Button variant="destructive" disabled={sending || picked.length === 0 || all} onClick={() => void send()}>
              {sending ? <Loader2 className="animate-spin" /> : <CircleSlash />}
              {tx.confirm(Math.max(1, picked.length))}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
