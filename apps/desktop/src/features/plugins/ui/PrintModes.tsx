import { ChevronRight } from "@/components/icons";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n";
import { useSlicer } from "../../slicer/SlicerContext";
import type { Installed, PrintMode } from "../types";
import { usePlugins } from "../usePlugins";
import { Badges } from "./Badges";
import { switchMode } from "./caution";
import { PluginSettings } from "./Fields";

/** One way of printing with its switch; its own settings open under it when it is on. */
export function PrintModeRow({ plugin, mode }: { plugin: Installed; mode: PrintMode }) {
  const id = useId();
  const on = plugin.modes.includes(mode.id);
  return (
    <Collapsible open={on && plugin.enabled}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <label htmlFor={id} className="text-sm font-medium">
              {mode.name}
            </label>
            <Badges beta={plugin.manifest.beta} />
          </div>
          <p id={`${id}-help`} className="text-xs text-pretty text-muted-foreground">
            {mode.description}
          </p>
        </div>
        <Switch
          id={id}
          aria-describedby={`${id}-help`}
          className="mt-0.5"
          checked={on}
          disabled={!plugin.enabled}
          onCheckedChange={(v) => void switchMode(plugin, mode.id, v)}
        />
      </div>
      <CollapsibleContent>
        <div className="pt-3 pl-3">
          <PluginSettings plugin={plugin} mode={mode.id} />
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Ways of printing that plugins bring, one click away at the foot of the sidebar: official ones apart from the community's. */
export function PrintModesButton() {
  const { dispatch } = useSlicer();
  const plugins = (usePlugins().plugins ?? []).filter((p) => p.enabled && p.manifest.contributes.printModes.length > 0);
  if (plugins.length === 0) return null;
  const on = plugins.reduce((n, p) => n + p.modes.length, 0);
  const groups = [
    { name: t.plugins.official, list: plugins.filter((p) => p.official) },
    { name: t.plugins.community, list: plugins.filter((p) => !p.official) },
  ].filter((g) => g.list.length > 0);
  return (
    <Popover>
      <PopoverTrigger className="group flex h-12 w-full shrink-0 items-center gap-2 border-t border-border px-4 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring data-[state=open]:bg-accent/60">
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{t.plugins.modes}</span>
        {on > 0 && <span className="rounded-full bg-primary/12 px-2 text-xs text-primary tabular-nums dark:text-ring">{t.plugins.modesOn(on)}</span>}
        <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent side="right" align="end" sideOffset={14} aria-label={t.plugins.modes} className="flex w-[22rem] flex-col gap-5 p-4">
        {groups.map((g) => (
          <div key={g.name} className="flex flex-col gap-3.5">
            <h3 className="text-xs text-muted-foreground">{g.name}</h3>
            {g.list.flatMap((p) => p.manifest.contributes.printModes.map((m) => <PrintModeRow key={`${p.manifest.id}:${m.id}`} plugin={p} mode={m} />))}
          </div>
        ))}
        <Button variant="ghost" size="sm" className="-ml-2 self-start" onClick={() => dispatch({ type: "setView", view: "plugins" })}>
          {t.plugins.moreModes}
          <ChevronRight />
        </Button>
      </PopoverContent>
    </Popover>
  );
}
