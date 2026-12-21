import { Switch as SwitchPrimitive } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/utils";

export function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "peer inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-transparent bg-black/15 p-0.5 outline-none transition-colors duration-150",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-45 data-[state=checked]:bg-foreground dark:bg-white/15",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="pointer-events-none block size-4 rounded-full bg-white shadow-xs transition-[transform,background-color] duration-150 ease-out-soft data-[state=checked]:translate-x-4 data-[state=checked]:bg-background dark:bg-foreground/75 dark:data-[state=checked]:bg-background" />
    </SwitchPrimitive.Root>
  );
}
