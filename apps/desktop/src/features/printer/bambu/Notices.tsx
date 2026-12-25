import { ExternalLink } from "@/components/icons";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import type { PrinterAlert } from "../cloudApi";
import { errorText } from "../cloudErrorText";
import { ModeGuideButton } from "./ModeGuide";

const row = "flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 rounded-xl border px-3.5 py-2.5 text-sm";

/** These need the printer linked again: with the code of now, or because another one answers there. */
export const LINK_AGAIN = ["bambuCode", "bambuCertificate", "bambuSerial", "bambuOffline"];

/** Why there is no connection, in place of "turned off or without internet". */
export function ConnectionNotice({ problem, onLinkAgain }: { problem: string | null; onLinkAgain: () => void }) {
  const code = problem ?? "bambuOffline";
  return (
    <div role="status" className={cn(row, "border-border")}>
      <p className="min-w-[16rem] flex-1 text-pretty text-muted-foreground">{errorText({ code, detail: "" })}</p>
      {LINK_AGAIN.includes(code) && (
        <Button size="sm" variant="outline" onClick={onLinkAgain}>
          {t.bambu.link.again}
        </Button>
      )}
    </div>
  );
}

/** Developer Mode is off: says so once, with what to change on the printer. */
export function ReadOnlyNotice() {
  return (
    <div role="status" className={cn(row, "border-warning/40 bg-warning/8")}>
      <p className="min-w-[16rem] flex-1 text-pretty">
        <span className="font-medium">{t.bambu.mode.noticeTitle}.</span> {t.bambu.mode.notice}
      </p>
      <ModeGuideButton />
    </div>
  );
}

/** What the printer complains about, each with the maker's own page. */
export function AlertsCard({ alerts, canClear, onClear }: { alerts: PrinterAlert[]; canClear: boolean; onClear: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const tx = t.bambu.alerts;
  const serious = alerts.some((a) => a.severity <= 2);
  return (
    <section role={serious ? "alert" : "status"} className={cn("rounded-2xl border px-4 py-3", serious ? "border-destructive/40 bg-destructive/5" : "border-border")}>
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{tx.title}</h3>
        {canClear && (
          <Button
            size="sm"
            variant="ghost"
            className="-mr-2"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onClear().finally(() => setBusy(false));
            }}
          >
            {tx.clear}
          </Button>
        )}
      </div>
      <ul className="mt-1 divide-y divide-border">
        {alerts.map((a) => (
          <li key={a.code} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
            <span className="min-w-0">
              <span className={cn("font-medium", a.severity <= 2 && "text-destructive")}>{tx.severity[String(a.severity)]}</span>{" "}
              <span className="font-mono text-xs text-muted-foreground select-text">{tx.code(a.code)}</span>
            </span>
            <a
              href={a.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-sm text-sm underline underline-offset-4 outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              {tx.explain}
              <ExternalLink aria-hidden="true" className="size-3" />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
