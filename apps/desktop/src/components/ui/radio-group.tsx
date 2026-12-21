import { RadioGroup as RadioPrimitive } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/utils";

/** Radix radio group: arrow keys move between options, Tab leaves the group. */
export function RadioGroup({ className, ...props }: React.ComponentProps<typeof RadioPrimitive.Root>) {
  return <RadioPrimitive.Root data-slot="radio-group" className={cn("grid gap-1.5", className)} {...props} />;
}

/** A whole card that is one radio option (label, detail, optional extra). */
export function RadioCard({ className, children, ...props }: React.ComponentProps<typeof RadioPrimitive.Item>) {
  return (
    <RadioPrimitive.Item
      data-slot="radio-card"
      className={cn(
        "group/radio relative flex flex-col gap-0.5 rounded-lg border border-border/80 bg-transparent px-2.5 py-2 text-left outline-none dark:bg-white/[0.015]",
        "transition-[border-color,background-color,color,transform] duration-150 ease-out-soft hover:border-border-strong hover:bg-accent/55 dark:hover:bg-white/[0.04] active:scale-[0.99]",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring data-[state=checked]:border-foreground/22 data-[state=checked]:bg-accent/85 dark:data-[state=checked]:border-white/[0.16] dark:data-[state=checked]:bg-white/[0.07]",
        className,
      )}
      {...props}
    >
      {children}
    </RadioPrimitive.Item>
  );
}

/** The small circle on a RadioCard. */
export function RadioDot() {
  return (
    <span
      aria-hidden="true"
      className="flex size-3.5 shrink-0 items-center justify-center rounded-full border border-foreground/25 bg-transparent transition-colors duration-150 group-hover/radio:border-foreground/40 group-data-[state=checked]/radio:border-foreground group-data-[state=checked]/radio:bg-foreground"
    >
      <span className="size-1.5 scale-0 rounded-full bg-background transition-transform duration-150 group-data-[state=checked]/radio:scale-100" />
    </span>
  );
}
