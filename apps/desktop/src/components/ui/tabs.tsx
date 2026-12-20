import { Tabs as TabsPrimitive } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/utils";

export const Tabs = TabsPrimitive.Root;
export const TabsContent = TabsPrimitive.Content;

/** "segment": pill switcher on a sunken track. "line": underline tabs. "pill": OpenBot floating capsule tabs. */
export function TabsList({ className, variant = "segment", ...props }: React.ComponentProps<typeof TabsPrimitive.List> & { variant?: "segment" | "line" | "pill" }) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      className={cn(
        "group/tabs inline-flex items-center",
        variant === "segment"
          ? "h-8 gap-0.5 rounded-lg bg-muted p-0.5"
          : variant === "pill"
            ? "h-10 gap-0.5 rounded-full border border-border-strong/75 bg-transparent px-1.5"
            : "h-9 gap-4 border-b border-border",
        className,
      )}
      {...props}
    />
  );
}

export function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "relative inline-flex items-center justify-center gap-1.5 text-sm font-medium whitespace-nowrap text-muted-foreground outline-none transition-[color,background-color,box-shadow] duration-150",
        "hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-45 data-[state=active]:text-foreground [&_svg]:size-4 [&_svg]:shrink-0",
        "group-data-[variant=segment]/tabs:h-7 group-data-[variant=segment]/tabs:rounded-md group-data-[variant=segment]/tabs:px-2.5",
        "group-data-[variant=segment]/tabs:data-[state=active]:bg-card group-data-[variant=segment]/tabs:data-[state=active]:shadow-card dark:group-data-[variant=segment]/tabs:data-[state=active]:bg-accent",
        "group-data-[variant=line]/tabs:h-full group-data-[variant=line]/tabs:after:absolute group-data-[variant=line]/tabs:after:inset-x-0 group-data-[variant=line]/tabs:after:-bottom-px group-data-[variant=line]/tabs:after:h-0.5 group-data-[variant=line]/tabs:after:rounded-full group-data-[variant=line]/tabs:after:bg-transparent group-data-[variant=line]/tabs:after:transition-colors group-data-[variant=line]/tabs:data-[state=active]:after:bg-foreground",
        "group-data-[variant=pill]/tabs:h-8 group-data-[variant=pill]/tabs:rounded-full group-data-[variant=pill]/tabs:px-3.5 group-data-[variant=pill]/tabs:text-sm group-data-[variant=pill]/tabs:font-medium group-data-[variant=pill]/tabs:text-muted-foreground/75 group-data-[variant=pill]/tabs:transition-colors group-data-[variant=pill]/tabs:duration-200",
        "group-data-[variant=pill]/tabs:hover:text-foreground",
        "group-data-[variant=pill]/tabs:data-[state=active]:font-semibold group-data-[variant=pill]/tabs:data-[state=active]:text-foreground",
        className,
      )}
      {...props}
    />
  );
}
