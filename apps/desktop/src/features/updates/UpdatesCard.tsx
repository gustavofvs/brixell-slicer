import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { updateFailureText } from "./updateError";
import { useUpdater } from "./useUpdater";

export function UpdatesCard() {
  const { state, checkNow, install, restart } = useUpdater();

  const busy = state.status === "checking" || state.status === "downloading";

  return (
    <section aria-labelledby="updates-title" className="rounded-2xl bg-foreground/[0.04] p-4">
      <h2 id="updates-title" className="mb-3 text-sm font-semibold">
        {t.updates.title}
      </h2>

      <p className="text-sm empty:hidden" role={state.status === "error" ? "alert" : "status"} aria-live="polite">
        {state.status === "unsupported" && <span className="text-muted-foreground">{t.updates.devOnly}</span>}
        {state.status === "checking" && t.updates.checking}
        {state.status === "upToDate" && t.updates.upToDate}
        {state.status === "available" && t.updates.available(state.version)}
        {state.status === "downloading" && t.updates.downloading(state.percent)}
        {state.status === "ready" && t.updates.ready}
        {state.status === "error" && updateFailureText(state.reason)}
      </p>

      {state.status === "downloading" && (
        <div
          className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={state.percent ?? undefined}
        >
          <div
            className="h-full origin-left bg-primary transition-transform duration-200 ease-out"
            style={{ transform: `scaleX(${(state.percent ?? 0) / 100})` }}
          />
        </div>
      )}

      <div className="mt-4 flex gap-2 [p:empty+&]:mt-0">
        {state.status === "available" && (
          <Button size="sm" onClick={() => void install()}>
            {t.updates.install}
          </Button>
        )}
        {state.status === "ready" && (
          <Button size="sm" onClick={() => void restart()}>
            {t.updates.restart}
          </Button>
        )}
        {state.status !== "unsupported" && state.status !== "available" && state.status !== "ready" && (
          <Button variant="outline" size="sm" onClick={() => void checkNow()} disabled={busy}>
            {state.status === "error" ? t.updates.retry : t.updates.check}
          </Button>
        )}
      </div>
    </section>
  );
}
