import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { errorMessage } from "../slicer/errors";
import type { ErpStatus } from "./api";

/** How the connection is, in words; the dot only helps to find it. */
export function LinkStatus({ status, full = false }: { status: ErpStatus; full?: boolean }) {
  const text = status.kind === "online" ? t.erp.link.online(status.company) : t.erp.link[status.kind];
  // What only the person can fix is worth the reason; the rest solves itself.
  const why = status.kind === "waiting" && (full || status.code !== "erpNetwork") ? errorMessage({ code: status.code, detail: status.detail }) : null;
  return (
    <div role="status" className="min-w-0 text-sm">
      <p className="flex min-w-0 items-center gap-2">
        <span
          aria-hidden
          className={cn("size-2 shrink-0 rounded-full", status.kind === "online" ? "bg-success" : status.kind === "waiting" ? "bg-warning" : status.kind === "connecting" ? "animate-pulse bg-primary" : "bg-foreground/25")}
        />
        <span className="min-w-0 truncate">{text}</span>
      </p>
      {why && <p className={cn("text-xs text-pretty text-muted-foreground", !full && "max-w-[44ch]")}>{why}</p>}
    </div>
  );
}
