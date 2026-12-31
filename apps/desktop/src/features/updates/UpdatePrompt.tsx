import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowRight, ExternalLink } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { PRODUCT } from "@/config/product";
import { t } from "@/i18n";
import { useLocale } from "@/i18n/language";
import { inDesktopApp } from "@/lib/tauri";
import { clearSchedule, launchDecision, scheduledVersion, scheduleForNextLaunch } from "./launchUpdate";
import { releaseHighlights, releaseKind } from "./releaseNotes";
import { UpdateBanner } from "./UpdateBanner";
import { updateFailure, updateFailureText } from "./updateError";

type View = { kind: "hidden" } | { kind: "ask"; update: Update } | { kind: "installing"; update: Update; percent: number | null };

const T = () => t.updates.prompt;

/**
 * Checks for a new version once per launch, after the opening. Says why it exists and the
 * few things that change, and asks whether to
 * install it now, the next time the app opens, or later; a version scheduled
 * for this launch installs on its own and restarts the app.
 */
export function UpdatePrompt({ enabled = import.meta.env.PROD }: { enabled?: boolean }) {
  const { locale } = useLocale();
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
      toast.error(updateFailureText(updateFailure(err)));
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
  const kind = update && T().kinds[releaseKind(update.version, update.currentVersion, update.body)];
  const highlights = releaseHighlights(update?.body, locale);

  return (
    <Dialog open={update !== null} onOpenChange={(open) => !open && !installing && setView({ kind: "hidden" })}>
      {update && kind && (
        <DialogContent
          showClose={false}
          className="max-w-xl"
          onEscapeKeyDown={(e) => installing && e.preventDefault()}
          onPointerDownOutside={(e) => installing && e.preventDefault()}
        >
          <UpdateBanner progress={installing ? (percent ?? 0) : null}>
            <p className="flex items-center gap-1.5 text-xs font-medium tabular-nums">
              <span className="sr-only">{T().body(update.version, update.currentVersion)}</span>
              <span aria-hidden="true" className="opacity-70">
                {update.currentVersion}
              </span>
              <ArrowRight aria-hidden="true" className="size-3 opacity-70" />
              <span aria-hidden="true" className="rounded-full bg-primary px-2 py-0.5 text-primary-foreground">
                {update.version}
              </span>
            </p>
            <DialogTitle className="font-display text-3xl leading-[1.05] text-balance">{installing ? T().installing(update.version) : kind.title}</DialogTitle>
            <DialogDescription className="text-foreground/80">{installing ? T().installingHint : kind.why}</DialogDescription>
          </UpdateBanner>

          <DialogBody role="region" aria-label={T().notes} className="px-7 pt-5 pb-1">
            {highlights.length > 0 && (
              <ul className="flex flex-col gap-3.5">
                {highlights.map(({ title, text }) => (
                  <li key={title || text}>
                    {title && <h3 className="text-base font-semibold text-balance">{title}</h3>}
                    {text && <p className="text-sm text-pretty text-muted-foreground">{text}</p>}
                  </li>
                ))}
              </ul>
            )}
            <Button asChild variant="link" className="mt-3 px-0 text-muted-foreground">
              <a href={`${PRODUCT.site}${locale === "pt-BR" ? "/novidades" : "/en/releases"}`} target="_blank" rel="noopener noreferrer">
                {T().all}
                <ExternalLink className="size-3.5" />
              </a>
            </Button>
          </DialogBody>

          {installing ? (
            <div className="flex h-[4.75rem] shrink-0 flex-col justify-center px-7">
              <div
                className="h-1.5 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-label={T().installing(update.version)}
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
            <DialogFooter className="flex-row-reverse justify-start px-7">
              <Button autoFocus onClick={() => void install(update)}>
                {T().now}
              </Button>
              <Button
                variant="outline"
                title={T().nextLaunchHint}
                onClick={() => {
                  scheduleForNextLaunch(update.version);
                  setView({ kind: "hidden" });
                  toast(T().scheduled(update.version));
                }}
              >
                {T().nextLaunch}
              </Button>
              <Button variant="ghost" className="mr-auto -ml-4" title={T().laterHint} onClick={() => setView({ kind: "hidden" })}>
                {T().later}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}
