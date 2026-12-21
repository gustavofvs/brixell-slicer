import { Box, Loader2, Plus, X } from "lucide-react";
import { motion } from "motion/react";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { modKeyLabel } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { useSlicer } from "../SlicerContext";

/**
 * Fusion 360–inspired minimalist liquid-glass project tab bar.
 * Lets users keep multiple independent projects open side-by-side and start a new one with `+`.
 */
export function ProjectTabBar() {
  const { projectTabs, activeProjectTabId, actions } = useSlicer();
  const mod = modKeyLabel();
  const showNewLabel = projectTabs.length === 1;

  return (
    <div
      className="flex h-9 shrink-0 items-center gap-1.5 border-b border-border/80 bg-sidebar/80 px-2.5 backdrop-blur-md"
      aria-label={t.projects.tabListLabel}
    >
      <div role="tablist" aria-label={t.projects.tabListLabel} className="flex min-w-0 items-center gap-1 overflow-x-auto py-1">
        {projectTabs.map((tab) => {
          const active = tab.id === activeProjectTabId;
          return (
            <div
              key={tab.id}
              className={cn(
                "group relative flex h-7 max-w-52 shrink-0 items-center gap-1.5 rounded-lg pr-1 pl-2 text-xs transition-colors",
                active ? "text-foreground" : "text-muted-foreground hover:bg-accent/45 hover:text-foreground",
              )}
            >
              {active && (
                <motion.span
                  layoutId="project-tab-active"
                  transition={{ type: "spring", stiffness: 460, damping: 36 }}
                  className="glass pointer-events-none absolute inset-0 rounded-lg"
                />
              )}

              <button
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => actions.switchProjectTab(tab.id)}
                className="relative flex min-w-0 flex-1 items-center gap-1.5 text-left outline-none focus-visible:outline-2 focus-visible:outline-ring"
              >
                {tab.slicing ? (
                  <Loader2 className="size-3 shrink-0 animate-spin text-primary" />
                ) : (
                  <Box className={cn("size-3 shrink-0", active ? "text-primary" : "text-muted-foreground")} />
                )}
                <span className="truncate font-medium">{tab.title}</span>
                {tab.partCount > 0 && (
                  <span className="font-num shrink-0 rounded-md bg-muted/70 px-1 text-[10px] text-muted-foreground">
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

              <button
                type="button"
                aria-label={t.projects.closeTab(tab.title)}
                onClick={() => void actions.closeProjectTab(tab.id)}
                className={cn(
                  "relative flex size-4.5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
                  active ? "opacity-75 hover:opacity-100" : "opacity-0 group-hover:opacity-75 hover:opacity-100 focus-visible:opacity-100",
                )}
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
            "flex h-7 shrink-0 items-center gap-1 rounded-lg border border-transparent text-xs font-medium text-muted-foreground transition-colors outline-none hover:border-border/80 hover:bg-accent/55 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
            showNewLabel ? "px-2" : "w-7 justify-center",
          )}
        >
          <Plus className="size-3.5" />
          {showNewLabel && <span>{t.projects.newTab}</span>}
        </button>
      </Hint>
    </div>
  );
}
