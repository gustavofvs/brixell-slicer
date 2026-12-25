import { ShieldAlert } from "@/components/icons";
import { t } from "@/i18n";
import { canLeak, grantTexts } from "./describe";

/** The list of what a plugin may do, new items first and marked. */
export function Grants({ grants, added = [] }: { grants: string[]; added?: string[] }) {
  const sites = canLeak(grants);
  const items = grantTexts([...grants].sort((a, b) => Number(added.includes(b)) - Number(added.includes(a))));
  if (items.length === 0) return <p className="text-sm text-muted-foreground">{t.plugins.noGrants}</p>;
  return (
    <div className="flex flex-col gap-3">
      {sites.length > 0 && (
        <p role="note" className="flex gap-2.5 rounded-2xl bg-warning/12 p-3 text-sm text-pretty">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" />
          {t.plugins.leakWarning(sites.join(", "))}
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {items.map(({ id, icon: Icon, title, detail }) => (
          <li key={id} className="flex gap-3">
            <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <p className="text-sm font-medium">
                {title}
                {added.includes(id) && (
                  <span className="ml-2 rounded-full bg-primary/12 px-2 py-0.5 text-2xs text-primary dark:text-ring">{t.plugins.grantNew}</span>
                )}
              </p>
              {detail && <p className="text-xs text-pretty text-muted-foreground">{detail}</p>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
