import { ChevronRight } from "@/components/icons";
import { useState, type ReactNode } from "react";
import { BrickIcon, type BrickIconName } from "@/components/brand/BrickIcon";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import type { LessonTarget } from "../../../welcome/tourSteps";

interface Props {
  title: string;
  icon: BrickIconName;
  /** Shown on the right of the header (a count, a switch…). */
  aside?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
  className?: string;
  /** Lets the welcome lesson point at this block. */
  lesson?: LessonTarget;
}

/** A sidebar block that folds away, like Printer / Filament / Process in Orca and Anycubic Slicer Next. */
export function Section({ title, icon, aside, defaultOpen = true, children, className, lesson }: Props) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section data-lesson={lesson} className={cn("border-b border-border", className)}>
        <div className="sticky top-0 z-10 flex h-12 items-center gap-1.5 bg-popover pr-3 pl-2">
          <CollapsibleTrigger className="group flex h-8 min-w-0 flex-1 items-center gap-2 rounded-full px-2 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-ring">
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ease-out-soft group-data-[state=open]:rotate-90" />
            <BrickIcon name={icon} />
            <span className="truncate text-[15px] font-semibold tracking-[-0.015em]">{title}</span>
          </CollapsibleTrigger>
          {aside}
        </div>
        {/* `clip` cuts like `hidden` but lets what is inside stick while the panel scrolls. */}
        <CollapsibleContent className="isolate data-[state=open]:overflow-clip">
          <div className="flex flex-col px-4 pt-0.5 pb-5">{children}</div>
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}
