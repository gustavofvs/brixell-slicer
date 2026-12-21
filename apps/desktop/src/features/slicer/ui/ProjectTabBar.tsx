import { Box, Loader2, Plus, X } from "lucide-react";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { modKeyLabel } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { useSlicer } from "../SlicerContext";

/**
 * Fusion 360–inspired document tab bar with high contrast and instant 0ms switching.
 * Lets users keep multiple independent projects open side-by-side and start a new one with `+`.
 */
export function ProjectTabBar() {
  const { projectTabs, activeProjectTabId, actions } = useSlicer();
  const mod = modKeyLabel();
  const showNewLabel = projectTabs.length <= 3;

  return (
    <div
      className="flex h-10 shrink-0 items-end gap-1.5 border-b border-border bg-background/95 px-2.5 pt-1.5"
      aria-label={t.projects.tabListLabel}
    >
      <div role="tablist" aria-label={t.projects.tabListLabel} className="flex min-w-0 items-end gap-1 overflow-x-auto">
        {projectTabs.map((tab) => {
          const active = tab.id === activeProjectTabId;
          return (
            <div
              key={tab.id}
              className={cn(
                "group relative flex max-w-56 shrink-0 items-center gap-1.5 rounded-t-xl border pr-1.5 pl-2.5 text-xs",
                active
                  ? "z-10 -mb-px h-8.5 border-border-strong border-b-card bg-card text-foreground"
                  : "h-8 border-border/55 border-b-transparent bg-muted/45 text-muted-foreground hover:border-border hover:bg-card/70 hover:text-foreground",
              )}
            >
              {active && (
                <span aria-hidden="true" className="pointer-events-none absolute inset-x-2 top-0 h-[2px] rounded-full bg-primary" />
              )}

              <button
                type="button"
                role="tab"
                aria-selected={active}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    void actions.closeProjectTab(tab.id);
                  }
                }}
                onClick={() => actions.switchProjectTab(tab.id)}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left outline-none focus-visible:outline-2 focus-visible:outline-ring"
              >
                {tab.slicing ? (
                  <Loader2 className="size-3 shrink-0 animate-spin text-primary" />
                ) : (
                  <Box className={cn("size-3 shrink-0", active ? "text-primary" : "text-muted-foreground")} />
                )}
                <span className="truncate font-medium">{tab.title}</span>
                {tab.partCount > 0 && (
                  <span className="font-num shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-foreground/80">
                    {tab.partCount}
                  </span>
                )}
                {tab.unsaved && (
                  <span
                    className="size-2 shrink-0 rounded-full bg-primary"
                    title={t.projects.unsavedDot}
                    aria-label={t.projects.unsavedDot}
                  />
                )}
              </button>

              <button
                type="button"
                aria-label={t.projects.closeTab(tab.title)}
                onClick={() => void actions.closeProjectTab(tab.id)}
                className="flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-65 outline-none hover:bg-destructive/15 hover:text-destructive hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <X className="size-3" />
              </button>
            </div>
          );
        })}
      </div>

      <Hint label={t.projects.newTabHint} keys={`${mod}N`}>
        <button
          type="button"
          aria-label={t.projects.newTab}
          onClick={actions.newProjectTab}
          className={cn(
            "mb-1 flex h-7.5 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-card/80 text-xs font-medium text-foreground/85 outline-none hover:border-border-strong hover:bg-card hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
            showNewLabel ? "px-2.5" : "w-7.5 justify-center",
          )}
        >
          <Plus className="size-3.5" />
          {showNewLabel && <span>{t.projects.newTab}</span>}
        </button>
      </Hint>
    </div>
  );
}
