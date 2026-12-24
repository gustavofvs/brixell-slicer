import { XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogOverlay({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return <DialogPrimitive.Overlay data-slot="dialog-overlay" className={cn("dialog-overlay fixed inset-0 z-50 bg-black/35 dark:bg-black/55", className)} {...props} />;
}

/**
 * Every window of the app: one slab of glass that settles into focus. Build the inside
 * with DialogHeader, DialogBody and DialogFooter, so titles, scrolling and actions sit
 * in the same place everywhere.
 */
export function DialogContent({
  className,
  children,
  showClose = true,
  closeLabel = t.common.close,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & { showClose?: boolean; closeLabel?: string }) {
  return (
    <DialogPrimitive.Portal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          "dialog-content glass-dense fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-3rem)] w-[calc(100vw-3rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-3xl outline-none",
          className,
        )}
        {...props}
      >
        {children}
        {showClose && (
          <DialogPrimitive.Close
            aria-label={closeLabel}
            className="absolute top-4 right-4 z-10 flex size-8 items-center justify-center rounded-full border border-border bg-foreground/[0.05] text-muted-foreground transition-[color,background-color,transform] duration-150 hover:bg-foreground/10 hover:text-foreground active:scale-90"
          >
            <XIcon className="size-4" />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/** Title and one line of context. Leaves room for the close button. */
export function DialogHeader({ className, ...props }: React.ComponentProps<"header">) {
  return <header data-slot="dialog-header" className={cn("flex shrink-0 flex-col gap-1 pt-6 pr-16 pb-4 pl-6", className)} {...props} />;
}

/** The part that scrolls; its ends fade so content never looks cut. */
export function DialogBody({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dialog-body" className={cn("scroll-fade min-h-0 flex-1 overflow-y-auto px-6 py-2", className)} {...props} />;
}

/** Actions, the main one last on the right. */
export function DialogFooter({ className, ...props }: React.ComponentProps<"footer">) {
  return <footer data-slot="dialog-footer" className={cn("flex shrink-0 flex-wrap items-center justify-end gap-2 px-6 pt-4 pb-6", className)} {...props} />;
}

export function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title className={cn("text-xl leading-tight font-semibold tracking-[-0.025em]", className)} {...props} />;
}

export function DialogDescription({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description className={cn("max-w-[62ch] text-sm text-pretty text-muted-foreground", className)} {...props} />;
}
