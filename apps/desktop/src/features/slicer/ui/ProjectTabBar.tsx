import { Box, Loader2, Plus, X } from "lucide-react";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { modKeyLabel } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { useSlicer } from "../SlicerContext";

/**
 * Browser-style floating pill project tab bar with instant 0ms switching.
 * Active tab sits in a rounded elevated pill; inactive tabs stay clean and flat.
 */
export function ProjectTabBar() {
  const { projectTabs, activeProjectTabId, actions } = useSlicer();
  const mod = modKeyLabel();

  return (
    <div
      className="flex h-10 shrink-0 items-center gap-1 border-b border-border bg-sidebar/95 px-2.5"
      aria-label={t.projects.tabListLabel}
    >
      <div role="tablist" aria-label={t.projects.tabListLabel} className="flex min-w-0 items-center gap-1 overflow-x-auto">
        {projectTabs.map((tab) => {
          const active = tab.id === activeProjectTabId;
          const canClose = projectTabs.length > 1 || tab.partCount > 0 || tab.unsaved || tab.path !== null;
          return (
            <div
              key={tab.id}
              className={cn(
                "group flex h-7.5 max-w-56 shrink-0 items-center gap-2 rounded-xl pr-2 pl-2.5 text-xs",
                active
                  ? "bg-accent/95 text-foreground"
                  : "bg-transparent text-muted-foreground hover:bg-accent/45 hover:text-foreground",
              )}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                onMouseDown={(e) => {
                  if (e.button === 1 && canClose) {
                    e.preventDefault();
                    e.stopPropagation();
                    void actions.closeProjectTab(tab.id);
                  }
                }}
                onClick={() => actions.switchProjectTab(tab.id)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:outline-2 focus-visible:outline-ring"
              >
                {tab.slicing ? (
                  <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
                ) : (
                  <Box className={cn("size-3.5 shrink-0", active ? "text-primary" : "text-muted-foreground")} />
                )}
                <span className="truncate font-medium">{tab.title}</span>
                {tab.partCount > 0 && (
                  <span className="font-num shrink-0 rounded-md bg-background/60 px-1.5 py-0.5 text-[10px] font-semibold text-foreground/80">
                    {tab.partCount}
                  </span>
                )}
                {tab.unsaved && (
                  <span
                    className="size-1.5 shrink-0 rounded-full bg-primary"
                    title={t.projects.unsavedDot}
                    aria-label={t.projects.unsavedDot}
                  />
                )}
              </button>

              {canClose && (
                <button
                  type="button"
                  aria-label={t.projects.closeTab(tab.title)}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    void actions.closeProjectTab(tab.id);
                  }}
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-background/70 hover:text-foreground focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring",
                    active ? "opacity-80 hover:opacity-100" : "opacity-0 group-hover:opacity-80 hover:opacity-100",
                  )}
                >
                  <X className="size-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border-strong/70" />

      <Hint label={t.projects.newTabHint} keys={`${mod}N`}>
        <button
          type="button"
          aria-label={t.projects.newTab}
          onClick={actions.newProjectTab}
          className="flex size-7.5 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-accent/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Plus className="size-4" />
        </button>
      </Hint>
    </div>
  );
}
