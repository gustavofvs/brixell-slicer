import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/i18n/pt-BR";
import { inDesktopApp } from "@/lib/tauri";
import { clearSchedule, launchDecision, scheduledVersion, scheduleForNextLaunch } from "./launchUpdate";
import { releaseSummary } from "./releaseNotes";

type View = { kind: "hidden" } | { kind: "ask"; update: Update } | { kind: "installing"; update: Update; percent: number | null };

const T = t.updates.prompt;

/**
 * Checks for a new version once per launch, after the opening. Asks whether to
 * install it now, the next time the app opens, or later; a version scheduled
 * for this launch installs on its own and restarts the app.
 */
export function UpdatePrompt({ enabled = import.meta.env.PROD }: { enabled?: boolean }) {
  const [view, setView] = useState<View>({ kind: "hidden" });
  const started = useRef(false);

  const install = async (update: Update) => {
    clearSchedule();
    let total = 0;
    let received = 0;
    setView({ kind: "installing", update, percent: null });
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") total = event.data.contentLength ?? 0;
        else if (event.event === "Progress") {
          received += event.data.chunkLength;
          setView({ kind: "installing", update, percent: total > 0 ? Math.min(100, Math.round((received / total) * 100)) : null });
        }
      });
      await relaunch();
    } catch (err) {
      console.error("update install failed", err);
      setView({ kind: "hidden" });
      toast.error(t.updates.error);
    }
  };

  useEffect(() => {
    if (!enabled || !inDesktopApp() || started.current) return;
    started.current = true;
    check()
      .then((update) => {
        const decision = launchDecision(update?.version ?? null, scheduledVersion());
        if (!update || decision === "none") return clearSchedule();
        if (decision === "install") void install(update);
        else setView({ kind: "ask", update });
      })
      // Offline or no release yet: say nothing, Settings › Updates can try again.
      .catch((err) => console.warn("update check failed", err));
  }, [enabled]);

  const update = view.kind === "hidden" ? null : view.update;
  const installing = view.kind === "installing";
  const percent = view.kind === "installing" ? view.percent : null;
  const notes = releaseSummary(update?.body);

  return (
    <Dialog open={update !== null} onOpenChange={(open) => !open && !installing && setView({ kind: "hidden" })}>
      {update && (
        <DialogContent
          closeLabel={T.later}
          showClose={!installing}
          className="max-w-md p-6"
          onEscapeKeyDown={(e) => installing && e.preventDefault()}
          onPointerDownOutside={(e) => installing && e.preventDefault()}
        >
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary">
              <Download className="size-5" />
            </span>
            <div className="min-w-0">
              <DialogTitle>{installing ? T.installing(update.version) : T.title}</DialogTitle>
              <DialogDescription className="mt-1">{installing ? T.installingHint : T.body(update.version, update.currentVersion)}</DialogDescription>
            </div>
          </div>

          {!installing && notes && (
            <section aria-label={T.notes} className="mt-4 max-h-48 overflow-y-auto rounded-xl border border-border bg-muted/40 p-3 text-sm whitespace-pre-line">
              <h3 className="mb-1 text-xs font-medium text-muted-foreground">{T.notes}</h3>
              {notes}
            </section>
          )}

          {installing ? (
            <div className="mt-5">
              <div
                className="h-1.5 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-label={T.installing(update.version)}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent ?? undefined}
              >
                <div
                  className="h-full origin-left bg-primary transition-transform duration-200 ease-out"
                  style={{ transform: `scaleX(${(percent ?? 0) / 100})` }}
                />
              </div>
              <p className="mt-2 text-xs text-muted-foreground tabular-nums" aria-live="polite">
                {t.updates.downloading(percent)}
              </p>
            </div>
          ) : (
            <div className="mt-5 grid gap-2">
              <Button onClick={() => void install(update)}>{T.now}</Button>
              <Button
                variant="outline"
                title={T.nextLaunchHint}
                onClick={() => {
                  scheduleForNextLaunch(update.version);
                  setView({ kind: "hidden" });
                  toast(T.scheduled(update.version));
                }}
              >
                {T.nextLaunch}
              </Button>
              <Button variant="ghost" title={T.laterHint} onClick={() => setView({ kind: "hidden" })}>
                {T.later}
              </Button>
            </div>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}
