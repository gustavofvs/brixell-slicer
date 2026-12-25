import { FlaskConical, ShieldCheck } from "@/components/icons";
import { t } from "@/i18n";

/** Who stands behind a plugin and how far along it is. */
export function Badges({ official, beta }: { official?: boolean; beta?: boolean }) {
  return (
    <>
      {official && (
        <span className="inline-flex items-center gap-1 rounded-full bg-primary/12 px-2.5 py-1 text-2xs font-medium text-primary dark:text-ring">
          <ShieldCheck aria-hidden="true" className="size-3" />
          {t.plugins.officialBadge}
        </span>
      )}
      {beta && (
        <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2.5 py-1 text-2xs font-medium text-warning">
          <FlaskConical aria-hidden="true" className="size-3" />
          {t.plugins.betaBadge}
        </span>
      )}
    </>
  );
}
