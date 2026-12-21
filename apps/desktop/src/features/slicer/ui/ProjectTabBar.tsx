import { Box, Loader2, Plus, X } from "lucide-react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { useEffect, useRef } from "react";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { BRIXELL_EASE, TAB_SPRING } from "@/lib/motion";
import { modKeyLabel } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { useSlicer } from "../SlicerContext";

/**
 * Browser-style floating pill project tab bar with instant 0ms switching.
 * Active tab pill glides between tabs; new and closed tabs animate in/out smoothly.
 */
export function ProjectTabBar() {
  const { projectTabs, activeProjectTabId, actions } = useSlicer();
  const mod = modKeyLabel();
  const tabRefs = useRef(new Map<string, HTMLDivElement>());

  useEffect(() => {
    tabRefs.current.get(activeProjectTabId)?.scrollIntoView?.({
      behavior: "smooth",
      block: "nearest",
      inline: "nearest",
    });
  }, [activeProjectTabId]);

  return (
    <LayoutGroup id="project-tabs">
      <div
        className="flex h-10 shrink-0 items-center gap-1 border-b border-border bg-sidebar/95 px-2.5"
        aria-label={t.projects.tabListLabel}
      >
        <div
          role="tablist"
          aria-label={t.projects.tabListLabel}
          className="relative flex min-w-0 items-center overflow-x-auto [scrollbar-width:none]"
        >
          <AnimatePresence initial={false}>
            {projectTabs.map((tab) => {
              const active = tab.id === activeProjectTabId;
              const canClose = projectTabs.length > 1 || tab.partCount > 0 || tab.unsaved || tab.path !== null;
              return (
                <motion.div
                  key={tab.id}
                  ref={(el) => {
                    if (el) tabRefs.current.set(tab.id, el);
                    else tabRefs.current.delete(tab.id);
                  }}
                  initial={{ opacity: 0, width: 0, scale: 0.88 }}
                  animate={{ opacity: 1, width: "auto", scale: 1 }}
                  exit={{
                    opacity: 0,
                    width: 0,
                    scale: 0.88,
                    transition: {
                      width: { duration: 0.24, ease: BRIXELL_EASE },
                      opacity: { duration: 0.16, ease: BRIXELL_EASE },
                      scale: { duration: 0.2, ease: BRIXELL_EASE },
                    },
                  }}
                  transition={{
                    width: TAB_SPRING,
                    scale: TAB_SPRING,
                    opacity: { duration: 0.22, ease: BRIXELL_EASE },
                  }}
                  className="shrink-0 overflow-hidden"
                >
                  <div
                    className={cn(
                      "group relative mr-1 flex h-7.5 max-w-56 items-center gap-2 rounded-lg pr-2 pl-2.5 text-xs whitespace-nowrap transition-colors duration-150",
                      active
                        ? "text-foreground"
                        : "text-muted-foreground hover:bg-accent/50 hover:text-foreground dark:hover:bg-white/[0.04]",
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="project-tab-active-pill"
                        aria-hidden="true"
                        transition={TAB_SPRING}
                        className="pointer-events-none absolute inset-0 rounded-lg border border-foreground/15 bg-accent/95 shadow-xs dark:border-white/[0.12] dark:bg-white/[0.08]"
                      />
                    )}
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
                      className="relative z-10 flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      {tab.slicing ? (
                        <Loader2 className="size-3.5 shrink-0 animate-spin text-foreground" />
                      ) : (
                        <Box className={cn("size-3.5 shrink-0 transition-colors", active ? "text-foreground" : "text-muted-foreground")} />
                      )}
                      <span className="truncate font-medium">{tab.title}</span>
                      {tab.partCount > 0 && (
                        <span className="font-num shrink-0 rounded-md bg-background/60 px-1.5 py-0.5 text-[10px] font-semibold text-foreground/80">
                          {tab.partCount}
                        </span>
                      )}
                      {tab.unsaved && (
                        <span
                          className="size-1.5 shrink-0 rounded-full bg-foreground/70"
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
                          "relative z-10 flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-opacity duration-150 hover:bg-background/70 hover:text-foreground focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring",
                          active ? "opacity-80 hover:opacity-100" : "opacity-0 group-hover:opacity-80 hover:opacity-100",
                        )}
                      >
                        <X className="size-3" />
                      </button>
                    )}
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>

        <div className="flex shrink-0 items-center">
          <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border-strong/70" />

          <Hint label={t.projects.newTabHint} keys={`${mod}N`}>
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              transition={TAB_SPRING}
              aria-label={t.projects.newTab}
              onClick={actions.newProjectTab}
              className="flex size-7.5 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <Plus className="size-4" />
            </motion.button>
          </Hint>
        </div>
      </div>
    </LayoutGroup>
  );
}
