import { Info } from "@/components/icons";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import type { GcodeSummary } from "../types";

/** Says why the Brix asked for in place of the prime tower is not on the plate. */
export function PrimeNotice({ figure, className }: { figure: GcodeSummary["primeFigure"]; className?: string }) {
  if (!figure || figure === "printed") return null;
  return (
    <div role="status" className={cn("flex items-start gap-2 rounded-xl bg-muted px-3 py-2 text-sm text-pretty", className)}>
      <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <p>{t.brixTower.missing[figure]}</p>
    </div>
  );
}
