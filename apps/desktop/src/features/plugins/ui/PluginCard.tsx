import { TriangleAlert } from "@/components/icons";
import type { ReactNode } from "react";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n";
import { pluginHost } from "../runtime/host";
import type { Installed } from "../types";
import { attempt } from "./attempt";
import { Badges } from "./Badges";
import { kindsOf, type Kind } from "./describe";
import { PluginIcon } from "./PluginIcon";

export const GRID = "grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4";

/** The frame installed and listed plugins share. The whole card opens it; what sits in `corner` stays on top. */
export function CardFrame({
  name,
  author,
  description,
  kinds,
  official,
  beta,
  plugin,
  corner,
  note,
  onOpen,
  onAuthor,
}: {
  name: string;
  author: string;
  description: string;
  kinds: Kind[];
  official?: boolean;
  beta?: boolean;
  plugin?: Installed;
  corner: ReactNode;
  note?: ReactNode;
  onOpen: () => void;
  onAuthor?: () => void;
}) {
  return (
    <article className="group relative flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-card transition-colors duration-150 hover:border-foreground/20">
      <div className="flex items-start gap-3">
        <PluginIcon plugin={plugin} name={name} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-medium tracking-tight">
            <button
              type="button"
              onClick={onOpen}
              className="max-w-full truncate outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:outline-2 focus-visible:after:outline-ring"
            >
              {name}
            </button>
          </h3>
          <p className="truncate text-xs text-muted-foreground">
            {onAuthor ? (
              <button type="button" onClick={onAuthor} className="relative z-10 rounded underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                {author}
              </button>
            ) : (
              author
            )}
          </p>
        </div>
        <div className="relative z-10 shrink-0">{corner}</div>
      </div>
      <p className="line-clamp-2 min-h-10 text-sm break-words text-muted-foreground">{description}</p>
      <div className="mt-auto flex flex-wrap gap-1.5">
        <Badges official={official} example={plugin?.example} beta={beta} />
        {kinds.map((k) => (
          <span key={k} className="rounded-full bg-foreground/[0.06] px-2.5 py-1 text-2xs">
            {t.plugins.kinds[k]}
          </span>
        ))}
      </div>
      {note}
    </article>
  );
}

export function BetaNote() {
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0 text-warning" />
      {t.plugins.betaNote}
    </p>
  );
}

export function PluginCard({ plugin, onOpen }: { plugin: Installed; onOpen: () => void }) {
  const { manifest: m } = plugin;
  const problem = !plugin.compatible
    ? t.plugins.needsNewerApp
    : plugin.missing.length > 0
      ? t.plugins.asksMore
      : plugin.problem
        ? t.plugins.stoppedShort
        : null;
  return (
    <CardFrame
      plugin={plugin}
      name={m.name}
      author={t.plugins.by(m.author.name)}
      description={m.description}
      kinds={kindsOf(m)}
      official={plugin.official}
      beta={m.beta}
      onOpen={onOpen}
      corner={
        <Switch
          aria-label={t.plugins.turnOn(m.name)}
          checked={plugin.enabled}
          disabled={!plugin.enabled && (!plugin.compatible || plugin.missing.length > 0)}
          onCheckedChange={(on) => void attempt(() => pluginHost.setEnabled(m.id, on))}
        />
      }
      note={
        problem ? (
          <p className="flex items-center gap-1.5 text-xs text-warning">
            <TriangleAlert className="size-3.5 shrink-0" />
            {problem}
          </p>
        ) : (
          m.beta && <BetaNote />
        )
      }
    />
  );
}
