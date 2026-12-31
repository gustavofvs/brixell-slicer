import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/utils";

/** shadcn/ui button, with pill ends, a lit top edge on the filled ones and a small press. */
export const buttonVariants = cva(
  "relative inline-flex max-w-full min-w-0 shrink-0 items-center justify-center gap-1.5 overflow-hidden rounded-full border border-transparent text-sm font-medium whitespace-nowrap outline-none select-none " +
    "transition-[background-color,border-color,color,box-shadow,transform,opacity] duration-150 ease-out-soft " +
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:not-disabled:scale-[0.96] " +
    "disabled:pointer-events-none disabled:opacity-40 disabled:saturate-0 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-linear-to-b from-foreground to-foreground/90 text-background shadow-[inset_0_1px_0_rgb(255_255_255/0.45),0_1px_2px_rgb(0_0_0/0.2),0_8px_20px_-10px_rgb(0_0_0/0.45)] hover:to-foreground dark:from-white dark:to-[#dcdce0] dark:hover:to-white",
        outline: "border-border bg-transparent text-foreground hover:border-border-strong hover:bg-accent/70 aria-expanded:bg-accent dark:border-edge dark:bg-white/[0.04] dark:hover:bg-white/[0.09]",
        secondary: "bg-secondary/85 text-secondary-foreground hover:bg-accent aria-expanded:bg-accent dark:bg-white/[0.06] dark:hover:bg-white/[0.1]",
        ghost: "text-muted-foreground hover:bg-accent/70 hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground dark:hover:bg-white/[0.06]",
        destructive: "border-destructive/30 bg-destructive/8 text-destructive hover:bg-destructive/15 dark:text-red-300",
        /** The one button of a question that cannot be undone. */
        danger: "bg-[#d32f2f] text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.22),0_1px_2px_rgb(0_0_0/0.2)] hover:bg-[#c02626]",
        link: "h-auto px-0 text-foreground underline underline-offset-4 hover:opacity-80",
      },
      size: {
        default: "h-9 px-4",
        xs: "h-6 gap-1 px-2 text-xs [&_svg:not([class*='size-'])]:size-3.5",
        sm: "h-8 px-3.5",
        lg: "h-10 rounded-full px-5 text-base",
        icon: "size-9",
        "icon-sm": "size-8",
        "icon-xs": "size-6 [&_svg:not([class*='size-'])]:size-3.5",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export function Button({
  className,
  variant,
  size,
  asChild = false,
  type = "button",
  ...props
}: React.ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "button";
  return <Comp data-slot="button" data-variant={variant ?? "default"} type={asChild ? undefined : type} className={cn(buttonVariants({ variant, size, className }))} {...props} />;
}
