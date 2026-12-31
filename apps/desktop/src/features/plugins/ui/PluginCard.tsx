import { TriangleAlert } from "@/components/icons";
import type { ReactNode } from "react";
import { ByButton, GalleryCard } from "@/components/ui/gallery-card";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n";
import { pluginHost } from "../runtime/host";
import type { Installed } from "../types";
import { attempt } from "./attempt";
import { kindsOf, type Kind } from "./describe";
import { PluginCover } from "./PluginIcon";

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
    <GalleryCard
      name={name}
      onOpen={onOpen}
      picture={<PluginCover plugin={plugin} name={name} lit={plugin?.enabled ?? true} />}
      by={onAuthor ? <ByButton onClick={onAuthor}>{author}</ByButton> : author}
      description={description}
      action={corner}
    >
      {official && !plugin?.example && <span className="font-medium text-primary">{t.plugins.officialBadge}</span>}
      {beta && <span className="font-medium text-warning">{t.plugins.betaBadge}</span>}
      {kinds.length > 0 && <span>{kinds.map((k) => t.plugins.kinds[k]).join(", ")}</span>}
      {note && <div className="w-full">{note}</div>}
    </GalleryCard>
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
