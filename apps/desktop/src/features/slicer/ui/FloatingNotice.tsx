import type { ReactNode } from "react";
import { Info, TriangleAlert } from "@/components/icons";
import { t } from "@/i18n";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FAR_REACH } from "../supportNeed";
import type { InAir } from "../types";

interface Props {
  slice: InAir | undefined;
  /** Shows the layer at that height. */
  onShow?: (z: number) => void;
  className?: string;
}

/** Printing without supports: parts that would fall, where thin pillars go and waves that reach too far. */
export function FloatingNotice({ slice, onShow, className }: Props) {
  const tx = t.supportless;
  const falls = slice?.floatingStarts ?? [];
  const pillars = slice?.pillars ?? [];
  const reach = slice?.waveReach ?? 0;
  const show = (z: number) =>
    onShow && (
      <button
        type="button"
        onClick={() => onShow(z)}
        className="rounded-sm font-medium underline underline-offset-2 outline-none focus-visible:outline-2 focus-visible:outline-ring"
      >
        {tx.show}
      </button>
    );
  return (
    <>
      {falls[0] !== undefined && (
        <Note warns className={className}>
          {tx.floating(falls.length, formatNumber(falls[0], 1))} {show(falls[0])}
        </Note>
      )}
      {reach > FAR_REACH && (
        <Note warns className={className}>
          {tx.farReach(formatNumber(reach, 0))}
        </Note>
      )}
      {pillars[0] !== undefined && (
        <Note className={className}>
          {tx.pillars(pillars.length, formatNumber(pillars[0], 1))} {show(pillars[0])}
        </Note>
      )}
    </>
  );
}

function Note({ warns, className, children }: { warns?: boolean; className?: string; children: ReactNode }) {
  const Icon = warns ? TriangleAlert : Info;
  return (
    <div role="status" className={cn("flex items-start gap-2 rounded-xl px-3 py-2 text-sm text-pretty", warns ? "bg-warning/10" : "bg-foreground/[0.045]", className)}>
      <Icon aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", warns ? "text-warning" : "text-muted-foreground")} />
      <p>{children}</p>
    </div>
  );
}
