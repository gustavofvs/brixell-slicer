import { Loader2, LogIn, LogOut, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { cn } from "@/lib/utils";
import type { CloudPrinter } from "../cloudApi";
import { AceCard } from "./AceCard";
import { ControlCard } from "./ControlCard";
import { ActivityCard, DeviceCard, HistoryCard } from "./InfoCards";
import { JobCard, StagePill } from "./JobCard";
import { isRunning } from "./live";
import { MoveCard } from "./MoveCard";
import { usePrinterLive } from "./PrinterLiveContext";

function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

function PrinterChip({ printer, active, onClick }: { printer: CloudPrinter; active: boolean; onClick: () => void }) {
  const dot = !printer.online ? "bg-muted-foreground/50" : printer.busy ? "bg-amber-500" : "bg-emerald-500";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex items-center gap-2 rounded-full border px-3 py-1 text-sm transition-colors",
        active ? "border-primary/50 bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:text-foreground",
      )}
    >
      <span className={cn("size-2 rounded-full", dot)} />
      {printer.name}
    </button>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full items-center justify-center p-8">{children}</div>;
}

/** The printer, live: job, steps, temperatures, ACE, axes and everything that happened. */
export function PrinterPanel() {
  const live = usePrinterLive();
  const { setWatching } = live;
  const now = useNow(1000);

  useEffect(() => {
    setWatching(true);
    return () => setWatching(false);
  }, [setWatching]);

  if (live.auth === "unavailable") {
    return (
      <Centered>
        <p className="text-sm text-muted-foreground">{t.panel.desktopOnly}</p>
      </Centered>
    );
  }
  if (live.auth === "checking") {
    return (
      <Centered>
        <Loader2 className="size-5 animate-spin text-primary" aria-label={t.printer.checking} />
      </Centered>
    );
  }
  if (live.auth === "signedOut" || live.auth === "waiting") {
    return (
      <Centered>
        <div className="flex max-w-md flex-col gap-3 rounded-2xl border border-border bg-card p-6 shadow-card">
          <p className="font-semibold">{t.panel.signedOutTitle}</p>
          <p className="text-sm text-muted-foreground">{t.printer.signedOutBody}</p>
          {live.auth === "waiting" ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <Loader2 className="size-4 animate-spin text-primary" />
              {t.printer.waitingLogin}
            </p>
          ) : (
            <Button className="self-start" onClick={live.signIn}>
              <LogIn />
              {t.printer.signIn}
            </Button>
          )}
          {live.error && (
            <p role="alert" className="text-sm text-destructive">
              {live.error}
            </p>
          )}
        </div>
      </Centered>
    );
  }

  const { status, printers } = live;
  const printing = isRunning(status?.job);
  const ago = live.updatedAt ? Math.max(0, Math.round((now - live.updatedAt) / 1000)) : null;
  const who = live.user?.nickname ?? live.user?.email ?? "";

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-[1500px] flex-col gap-4 p-5">
        <header className="flex flex-wrap items-center gap-3">
          <div className="mr-auto min-w-0">
            <h1 className="text-xl font-semibold tracking-tight">{t.panel.title}</h1>
            <p className="text-sm text-muted-foreground">{t.panel.subtitle}</p>
          </div>
          {printers && printers.length > 1 && (
            <div className="flex flex-wrap gap-1.5" aria-label={t.panel.printers}>
              {printers.map((p) => (
                <PrinterChip key={p.id} printer={p} active={p.id === live.printerId} onClick={() => live.selectPrinter(p.id)} />
              ))}
            </div>
          )}
          {status && (
            <span className="flex items-center gap-2 text-sm">
              <span className={cn("size-2 rounded-full", !status.printer.online ? "bg-muted-foreground/50" : printing ? "bg-amber-500 animate-pulse" : "bg-emerald-500")} />
              <span className="font-medium">{status.printer.name}</span>
              {status.job && printing ? <StagePill stage={status.job.stage} /> : <span className="text-muted-foreground">{status.printer.online ? t.panel.idle : t.panel.offline}</span>}
            </span>
          )}
          {ago !== null && <span className="text-xs text-muted-foreground tabular-nums">{t.panel.updated(ago)}</span>}
          <Hint label={t.panel.refresh}>
            <Button variant="ghost" size="icon-sm" aria-label={t.panel.refresh} onClick={live.refresh}>
              <RefreshCw />
            </Button>
          </Hint>
          <Hint label={who ? `${t.printer.signOut} (${who})` : t.printer.signOut}>
            <Button variant="ghost" size="icon-sm" aria-label={t.printer.signOut} onClick={live.signOut}>
              <LogOut />
            </Button>
          </Hint>
        </header>

        {live.error && (
          <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {live.error}
          </p>
        )}

        {printers?.length === 0 && <p className="text-sm text-muted-foreground">{t.printer.noPrinters}</p>}

        {!status && printers?.length !== 0 && !live.error && (
          <div className="flex justify-center py-16">
            <Loader2 className="size-5 animate-spin text-primary" aria-label={t.printer.loadingPrinters} />
          </div>
        )}

        {status && (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <JobCard job={status.job} seen={live.seen} pending={live.pending} onControl={(c) => void live.control(c)} now={now} />
            <ControlCard status={status} samples={live.samples} pending={live.pending} act={live.act} />
            <AceCard ace={status.ace} printing={printing} pending={live.pending} act={live.act} />
            <MoveCard printing={printing} online={status.printer.online} pending={live.pending} act={live.act} />
            <ActivityCard events={live.events} />
            <DeviceCard status={status} />
            <HistoryCard recent={status.recent} />
          </div>
        )}
      </div>
    </div>
  );
}
