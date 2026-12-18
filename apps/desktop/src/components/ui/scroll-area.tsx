import { ScrollArea as ScrollPrimitive } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/utils";

/** Same thin overlay scrollbar on macOS and Windows. */
export function ScrollArea({ className, children, viewportClassName, ...props }: React.ComponentProps<typeof ScrollPrimitive.Root> & { viewportClassName?: string }) {
  return (
    <ScrollPrimitive.Root data-slot="scroll-area" className={cn("relative min-h-0 overflow-hidden", className)} {...props}>
      <ScrollPrimitive.Viewport className={cn("size-full rounded-[inherit] outline-none focus-visible:outline-2 focus-visible:outline-ring [&>div]:!block", viewportClassName)}>
        {children}
      </ScrollPrimitive.Viewport>
      <ScrollPrimitive.Scrollbar orientation="vertical" className="flex w-2.5 touch-none p-0.5 select-none">
        <ScrollPrimitive.Thumb className="relative flex-1 rounded-full bg-foreground/18 transition-colors hover:bg-foreground/30" />
      </ScrollPrimitive.Scrollbar>
      <ScrollPrimitive.Corner />
    </ScrollPrimitive.Root>
  );
}
