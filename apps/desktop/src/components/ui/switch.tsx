import { Switch as SwitchPrimitive } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/utils";

export function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "peer inline-flex h-5.5 w-10 shrink-0 items-center rounded-full bg-black/15 p-0.5 shadow-[inset_0_1px_3px_rgb(0_0_0/0.22)] outline-none transition-colors duration-200",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-45 data-[state=checked]:bg-primary dark:bg-white/14",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="pointer-events-none block h-4.5 w-5 rounded-full bg-linear-to-b from-white to-[#e4e4e8] shadow-[0_1px_1px_rgb(0_0_0/0.18),0_2px_6px_rgb(0_0_0/0.25)] transition-transform duration-250 ease-[var(--ease-apple)] data-[state=checked]:translate-x-4" />
    </SwitchPrimitive.Root>
  );
}
