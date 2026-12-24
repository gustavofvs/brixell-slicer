import { ArrowRight, ChevronDown } from "lucide-react";
import { useMemo, useState } from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { because } from "@/i18n/guide.pt-BR";
import { t } from "@/i18n/pt-BR";
import { shortName } from "../../../community/format";
import type { Decision } from "../../guide/decide";
import { decisionLabel, decisionValue } from "../../guide/texts";
import { useSlicer } from "../../SlicerContext";

const AREAS = Object.keys(t.guide.all.areas) as (keyof typeof t.guide.all.areas)[];

/** Everything Brix decided, one line per setting: what he changed first, the rest a click away. */
export function AllDecisions({ decisions }: { decisions: readonly Decision[] }) {
  const tx = t.guide.all;
  const defs = useSlicer().state.setup?.settings;
  const [open, setOpen] = useState(false);
  const [which, setWhich] = useState<"changed" | "every">("changed");
  const changed = useMemo(() => decisions.filter((d) => d.usual !== undefined), [decisions]);
  const shown = which === "changed" ? changed : decisions;
  if (decisions.length === 0) return null;

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-3xl bg-foreground/[0.04]">
      <CollapsibleTrigger className="group flex w-full items-center gap-3 rounded-3xl px-4 py-3 text-left text-sm outline-none focus-visible:outline-2 focus-visible:outline-ring">
        <span className="font-semibold">{tx.title}</span>
        <span className="text-muted-foreground">{tx.count(decisions.length, changed.length)}</span>
        <ChevronDown className="ml-auto size-4 text-muted-foreground transition-transform duration-200 group-data-[state=open]:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="flex flex-col gap-4 px-4 pb-4">
          <Tabs value={which} onValueChange={(v) => setWhich(v as typeof which)}>
            <TabsList aria-label={tx.title}>
              <TabsTrigger value="changed">{tx.changed}</TabsTrigger>
              <TabsTrigger value="every">{tx.every}</TabsTrigger>
            </TabsList>
          </Tabs>
          {shown.length === 0 && <p className="text-sm text-muted-foreground">{tx.none}</p>}
          {AREAS.map((area) => {
            const rows = shown.filter((d) => d.area === area);
            if (rows.length === 0) return null;
            return (
              <section key={area}>
                <h4 className="text-xs font-semibold text-muted-foreground">{tx.areas[area]}</h4>
                <ul className="mt-1.5 flex flex-col gap-2.5">
                  {rows.map((d) => (
                    <li
                      key={`${d.id}:${d.filament ?? ""}`}
                      className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-x-6 text-sm [contain-intrinsic-size:auto_2.5rem] [content-visibility:auto] max-[760px]:grid-cols-1"
                    >
                      <span className="flex flex-col">
                        <span>
                          {decisionLabel(d.id)}
                          {d.filament && <span className="text-muted-foreground"> · {shortName(d.filament)}</span>}
                        </span>
                        <span className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                          {d.usual !== undefined && (
                            <>
                              <span aria-label={tx.before(decisionValue(d.id, d.usual, defs))}>{decisionValue(d.id, d.usual, defs)}</span>
                              <ArrowRight aria-hidden className="size-3" />
                            </>
                          )}
                          <span className={d.usual !== undefined ? "font-medium text-foreground" : undefined}>{decisionValue(d.id, d.value, defs)}</span>
                        </span>
                      </span>
                      <span className="text-pretty text-muted-foreground">{because[d.why]}</span>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
