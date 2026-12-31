import { t } from "@/i18n";
import { useAppInfo } from "./useAppInfo";

export function AboutCard() {
  const state = useAppInfo();

  return (
    <section aria-labelledby="about-title" className="rounded-2xl bg-foreground/[0.04] p-4">
      <h2 id="about-title" className="mb-3 text-sm font-semibold">
        {t.about.title}
      </h2>
      {state.status === "ready" ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted-foreground">{t.about.version}</dt>
          <dd className="font-mono tabular-nums">{state.info.version}</dd>
          <dt className="text-muted-foreground">{t.about.system}</dt>
          <dd>{t.os[state.info.os] ?? state.info.os}</dd>
          <dt className="text-muted-foreground">{t.about.architecture}</dt>
          <dd className="font-mono">{state.info.arch}</dd>
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground" role={state.status === "error" ? "alert" : "status"}>
          {state.status === "loading" && t.about.loading}
          {state.status === "unavailable" && t.about.unavailable}
          {state.status === "error" && t.about.loadError}
        </p>
      )}
    </section>
  );
}
