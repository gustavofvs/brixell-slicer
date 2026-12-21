import { LayoutGroup, motion } from "motion/react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { createContext, useContext, useId, useState } from "react";
import type * as React from "react";
import { APPLE_SPRING, type TAB_SPRING } from "@/lib/motion";
import { cn } from "@/lib/utils";

type TabsVariant = "segment" | "line" | "pill";
export type ActivePillVariant = TabsVariant | "nav" | "tab";

const ACTIVE_PILL_STYLES: Record<ActivePillVariant, string> = {
  segment: "inset-0 rounded-md border border-border-strong/60 bg-card shadow-xs dark:border-white/[0.12] dark:bg-white/[0.09]",
  pill: "inset-0 rounded-lg border border-foreground/10 bg-foreground/[0.08] dark:border-white/[0.1] dark:bg-white/[0.09]",
  nav: "inset-0 rounded-lg border border-foreground/10 bg-accent dark:border-white/[0.1] dark:bg-white/[0.08]",
  tab: "inset-0 rounded-lg border border-foreground/15 bg-accent/95 shadow-xs dark:border-white/[0.12] dark:bg-white/[0.08]",
  line: "inset-x-0 -bottom-px h-0.5 rounded-full bg-foreground",
};

/** Shared GPU-promoted sliding active indicator for tabs, segmented controls, and nav sidebars. */
export function ActivePill({
  layoutId,
  variant = "nav",
  transition = APPLE_SPRING,
  className,
}: {
  layoutId: string;
  variant?: ActivePillVariant;
  transition?: typeof APPLE_SPRING | typeof TAB_SPRING;
  className?: string;
}) {
  return (
    <motion.span
      layoutId={layoutId}
      aria-hidden="true"
      transition={transition}
      style={{ willChange: "transform" }}
      className={cn("pointer-events-none absolute", ACTIVE_PILL_STYLES[variant], className)}
    />
  );
}

const TabsContext = createContext<{ value: string | undefined; groupId: string }>({
  value: undefined,
  groupId: "",
});

const TabsListContext = createContext<TabsVariant>("segment");

export function Tabs({
  value,
  defaultValue,
  onValueChange,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  const groupId = useId();
  const [internal, setInternal] = useState(defaultValue);
  const current = value !== undefined ? value : internal;

  const handleChange = (next: string) => {
    if (value === undefined) setInternal(next);
    onValueChange?.(next);
  };

  return (
    <TabsContext.Provider value={{ value: current, groupId }}>
      <TabsPrimitive.Root
        value={value}
        defaultValue={defaultValue}
        onValueChange={handleChange}
        {...props}
      />
    </TabsContext.Provider>
  );
}

export const TabsContent = TabsPrimitive.Content;

/** "segment": pill switcher on a sunken track. "line": underline tabs. "pill": OpenBot floating capsule tabs. */
export function TabsList({
  className,
  variant = "segment",
  children,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List> & { variant?: TabsVariant }) {
  const { groupId } = useContext(TabsContext);
  return (
    <TabsListContext.Provider value={variant}>
      <LayoutGroup id={`tabs-${groupId}`}>
        <TabsPrimitive.List
          data-slot="tabs-list"
          data-variant={variant}
          className={cn(
            "group/tabs relative inline-flex items-center",
            variant === "segment"
              ? "h-8 gap-0.5 rounded-lg bg-muted p-0.5"
              : variant === "pill"
                ? "h-10 gap-0.5 rounded-full border border-border-strong/75 bg-transparent px-1.5"
                : "h-9 gap-4 border-b border-border",
            className,
          )}
          {...props}
        >
          {children}
        </TabsPrimitive.List>
      </LayoutGroup>
    </TabsListContext.Provider>
  );
}

export function TabsTrigger({ className, children, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  const { value: activeValue, groupId } = useContext(TabsContext);
  const variant = useContext(TabsListContext);
  const active = activeValue !== undefined && props.value === activeValue;

  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "relative inline-flex items-center justify-center gap-1.5 text-sm font-medium whitespace-nowrap text-muted-foreground outline-none transition-[color,opacity] duration-150",
        "hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-45 data-[state=active]:text-foreground [&_svg]:size-4 [&_svg]:shrink-0",
        "group-data-[variant=segment]/tabs:h-7 group-data-[variant=segment]/tabs:rounded-md group-data-[variant=segment]/tabs:px-2.5",
        "group-data-[variant=line]/tabs:h-full",
        "group-data-[variant=pill]/tabs:h-8 group-data-[variant=pill]/tabs:rounded-lg group-data-[variant=pill]/tabs:px-3.5 group-data-[variant=pill]/tabs:text-sm group-data-[variant=pill]/tabs:font-medium group-data-[variant=pill]/tabs:text-muted-foreground/75 group-data-[variant=pill]/tabs:transition-colors group-data-[variant=pill]/tabs:duration-200",
        "group-data-[variant=pill]/tabs:hover:text-foreground",
        "group-data-[variant=pill]/tabs:data-[state=active]:font-semibold group-data-[variant=pill]/tabs:data-[state=active]:text-foreground",
        className,
      )}
      {...props}
    >
      {active && <ActivePill layoutId={`tabs-${groupId}-indicator`} variant={variant} />}
      <span className="relative z-10 inline-flex items-center gap-1.5">{children}</span>
    </TabsPrimitive.Trigger>
  );
}
