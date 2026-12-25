import { t } from "@/i18n";
import type { SettingDef } from "../slicer/types";
import type { ExampleView } from "./api";
import { printerName } from "./format";
import { Summary } from "./SetupCard";

/** Setups of ours to learn from, apart from what people shared: no likes and no counted prints. */
export function Examples({ list, defs, grid, onOpen }: { list: ExampleView[]; defs: readonly SettingDef[]; grid: string; onOpen: (e: ExampleView) => void }) {
  return (
    <section className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-medium tracking-tight">{t.community.examples.title}</h2>
        <p className="mt-0.5 max-w-[72ch] text-sm text-pretty text-muted-foreground">{t.community.examples.hint}</p>
      </div>
      <div className={grid}>
        {list.map((e) => (
          <article key={e.id} className="relative flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-card transition-colors duration-150 hover:border-foreground/20">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <h3 className="truncate text-base font-medium tracking-tight">
                  <button type="button" onClick={() => onOpen(e)} className="max-w-full truncate outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:outline-2 focus-visible:after:outline-ring">
                    {e.setup.name}
                  </button>
                </h3>
                <p className="truncate text-xs text-muted-foreground">
                  {t.community.by("Brixell")} · {printerName(e.setup.printer)}
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-primary/12 px-2.5 py-1 text-2xs font-medium text-primary dark:text-ring">{t.plugins.officialBadge}</span>
            </div>
            <p className="line-clamp-2 min-h-10 text-sm break-words text-muted-foreground">{e.setup.description}</p>
            <Summary view={e} defs={defs} />
            <p className="mt-auto border-t border-border pt-3 text-xs text-muted-foreground">{t.community.examples.notPrintedShort}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
