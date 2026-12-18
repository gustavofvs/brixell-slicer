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
        "group/radio relative flex flex-col gap-0.5 rounded-xl border border-border bg-card px-3 py-2 text-left shadow-card outline-none dark:bg-white/[0.02]",
        "transition-[border-color,background-color,box-shadow,transform] duration-150 ease-out-soft hover:border-border-strong active:scale-[0.985]",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring data-[state=checked]:border-primary data-[state=checked]:bg-primary/[0.07] data-[state=checked]:shadow-[0_0_0_1px_var(--primary)]",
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
      className="flex size-4 shrink-0 items-center justify-center rounded-full border-[1.5px] border-border-strong transition-colors duration-150 group-data-[state=checked]/radio:border-primary group-data-[state=checked]/radio:bg-primary"
    >
      <span className="size-1.5 scale-0 rounded-full bg-white transition-transform duration-150 group-data-[state=checked]/radio:scale-100" />
    </span>
  );
}
