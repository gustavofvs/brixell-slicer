import { ChevronRight, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

interface Props {
  title: string;
  icon: LucideIcon;
  /** Shown on the right of the header (a count, a switch…). */
  aside?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
  className?: string;
}

/** A sidebar block that folds away, like Printer / Filament / Process in Orca and Anycubic Slicer Next. */
export function Section({ title, icon: Icon, aside, defaultOpen = true, children, className }: Props) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section className={cn("border-b border-border", className)}>
        <div className="sticky top-0 z-10 flex h-11 items-center gap-2 bg-sidebar/95 pr-3 pl-2 backdrop-blur">
          <CollapsibleTrigger className="group flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-ring">
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ease-out-soft group-data-[state=open]:rotate-90" />
            <Icon className="size-4 shrink-0 text-primary" />
            <span className="truncate text-sm font-semibold">{title}</span>
          </CollapsibleTrigger>
          {aside}
        </div>
        <CollapsibleContent>
          <div className="flex flex-col px-3 pt-1 pb-4">{children}</div>
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}
