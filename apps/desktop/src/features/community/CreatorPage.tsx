import { ArrowLeft, Link2, Upload } from "@/components/icons";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { PRODUCT } from "@/config/product";
import { t } from "@/i18n";
import { formatNumber } from "@/lib/format";
import { perLocale } from "@/lib/locale";
import { pluginApi } from "../plugins/api";
import type { Listed } from "../plugins/types";
import { KINDS } from "../plugins/ui/describe";
import { asAppError } from "../slicer/api";
import { errorMessage } from "../slicer/errors";
import { useSlicer } from "../slicer/SlicerContext";
import { communityApi, type Creator } from "./api";

const month = perLocale("month", (l) => new Intl.DateTimeFormat(l, { month: "long", year: "numeric", timeZone: "UTC" }));

/** Who someone is in the community: what they shared and what it did for other people. */
export function CreatorHeader({ name, own, onPublish, onBack }: { name: string; own: boolean; onPublish: () => void; onBack: () => void }) {
  const [creator, setCreator] = useState<Creator | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    communityApi.creator(name).then(
      (c) => {
        setCreator(c ?? null);
        setError(null);
      },
      (e: unknown) => setError(errorMessage(asAppError(e))),
    );
  }, [name]);
  useEffect(load, [load]);

  const copy = () =>
    navigator.clipboard.writeText(`${PRODUCT.site}/u/${name}`).then(
      () => toast.success(t.community.creator.copied),
      () => toast.error(t.community.creator.notCopied),
    );

  const c = creator;
  return (
    <header className="flex flex-col gap-5 px-8 pt-6 pb-5">
      <Button variant="ghost" size="sm" className="-ml-3 self-start" onClick={onBack}>
        <ArrowLeft />
        {t.community.creator.back}
      </Button>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-4">
        <span aria-hidden className="flex size-16 shrink-0 items-center justify-center rounded-3xl bg-primary text-2xl font-medium text-primary-foreground uppercase">
          {name[0]}
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[clamp(1.75rem,2.8vw,2.375rem)] leading-tight font-medium tracking-[-0.04em]">{name}</h1>
          <p className="min-h-5 text-sm text-muted-foreground">
            {c ? t.community.creator.since(month().format(new Date(c.since))) : c === null ? t.community.creator.unknown : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" className="rounded-full" onClick={() => void copy()}>
            <Link2 />
            {t.community.creator.copy}
          </Button>
          {own && (
            <Button className="rounded-full" onClick={onPublish}>
              <Upload />
              {t.community.publish}
            </Button>
          )}
        </div>
      </div>
      {error ? (
        <p role="alert" className="flex items-center gap-3 text-sm text-destructive">
          {error}
          <Button size="sm" variant="outline" onClick={load}>
            {t.community.retry}
          </Button>
        </p>
      ) : (
        <>
          <dl aria-busy={c === undefined} className="grid max-w-3xl grid-cols-2 gap-px overflow-hidden rounded-3xl bg-border sm:grid-cols-4">
            {[
              [t.community.creator.prints, c && formatNumber(c.prints)],
              [t.community.creator.people, c && formatNumber(c.people)],
              [t.community.creator.approval, c && (c.approval === null ? "–" : `${c.approval}%`)],
              [t.community.creator.settings, c && formatNumber(c.settings)],
            ].map(([label, value]) => (
              <div key={label} className="flex flex-col-reverse bg-card px-5 py-4">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="min-h-9 text-2xl font-medium tracking-tight tabular-nums">{value ?? "–"}</dd>
              </div>
            ))}
          </dl>
          {c && (
            <p className="max-w-[70ch] text-sm text-pretty text-muted-foreground">
              {own && c.prints > 0 ? `${t.community.creator.used(formatNumber(c.prints), c.prints)} ` : ""}
              {t.community.creator.how}
            </p>
          )}
        </>
      )}
    </header>
  );
}

/** The plugins of the reviewed list this creator made. Says nothing when there are none, or the list can't be read now. */
export function CreatorPlugins({ name }: { name: string }) {
  const { dispatch } = useSlicer();
  const [plugins, setPlugins] = useState<{ of: string; list: Listed[]; people: Record<string, number> } | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const list = (await pluginApi.catalog()).plugins.filter((p) => p.creator === name);
      const people = list.length > 0 ? await communityApi.pluginPeople(list.map((p) => p.id)).catch(() => ({})) : {};
      if (live) setPlugins({ of: name, list, people });
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [name]);

  if (plugins?.of !== name || plugins.list.length === 0) return null;
  return (
    <section className="mt-9">
      <h2 className="mb-4 text-lg font-medium tracking-tight">{t.community.creator.plugins}</h2>
      <ul className="divide-y divide-border overflow-hidden rounded-3xl border border-border bg-card">
        {plugins.list.map((p) => (
          <li key={p.id} className="flex items-center gap-4 px-5 py-3.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{p.name}</p>
              <p className="line-clamp-2 text-xs text-pretty text-muted-foreground">{p.description}</p>
            </div>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {plugins.people[p.id]
                ? t.plugins.people(plugins.people[p.id]!)
                : KINDS.filter((k) => p.adds.includes(k))
                    .map((k) => t.plugins.kinds[k])
                    .join(", ")}
            </span>
            <Button size="sm" variant="outline" onClick={() => dispatch({ type: "setView", view: "plugins" })}>
              {t.community.creator.seePlugins}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
