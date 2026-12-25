import { TriangleAlert } from "@/components/icons";
import { t } from "@/i18n";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

interface Props {
  /** Heights (mm) where a part starts in mid air, from the slice. */
  starts: readonly number[] | undefined;
  /** Shows the layer at that height. */
  onShow?: (z: number) => void;
  className?: string;
}

/** Printing without supports cannot start a part in mid air: says so before the filament falls. */
export function FloatingNotice({ starts, onShow, className }: Props) {
  const first = starts?.[0];
  if (!starts || first === undefined) return null;
  const tx = t.supportless;
  return (
    <div role="status" className={cn("flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2 text-sm text-pretty", className)}>
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
      <p>
        {tx.floating(starts.length, formatNumber(first, 1))}{" "}
        {onShow && (
          <button
            type="button"
            onClick={() => onShow(first)}
            className="rounded-sm font-medium underline underline-offset-2 outline-none focus-visible:outline-2 focus-visible:outline-ring"
          >
            {tx.show}
          </button>
        )}
      </p>
    </div>
  );
}
