import { t } from "@/i18n";

/** Who stands behind a plugin and how far along it is. */
export function Badges({ official, example, beta }: { official?: boolean; example?: boolean; beta?: boolean }) {
  return (
    <>
      {official && (
        <span className="rounded-full bg-primary/12 px-2.5 py-1 text-2xs font-medium text-primary dark:text-ring">{t.plugins.officialBadge}</span>
      )}
      {example && <span className="rounded-full bg-foreground/[0.06] px-2.5 py-1 text-2xs font-medium">{t.plugins.examples.badge}</span>}
      {beta && (
        <span className="rounded-full bg-warning/15 px-2.5 py-1 text-2xs font-medium text-warning">{t.plugins.betaBadge}</span>
      )}
    </>
  );
}
