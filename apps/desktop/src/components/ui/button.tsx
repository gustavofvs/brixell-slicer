import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/utils";

/** shadcn/ui button, with OpenWork's proportions (pill-ish 12px radius, 1px press). */
export const buttonVariants = cva(
  "relative inline-flex max-w-full min-w-0 shrink-0 items-center justify-center gap-1.5 overflow-hidden rounded-xl border border-transparent text-sm font-medium whitespace-nowrap outline-none select-none " +
    "transition-[background-color,border-color,color,box-shadow,transform,opacity] duration-150 ease-out-soft " +
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:not-disabled:translate-y-px active:not-disabled:scale-[0.98] " +
    "disabled:pointer-events-none disabled:opacity-40 disabled:saturate-0 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-[inset_0_1px_0_rgb(255_255_255/0.18),0_1px_2px_rgb(0_0_0/0.2)] hover:bg-primary-hover",
        outline: "border-border-strong bg-card text-foreground shadow-card hover:bg-accent aria-expanded:bg-accent",
        secondary: "bg-secondary text-secondary-foreground hover:bg-accent aria-expanded:bg-accent",
        ghost: "text-muted-foreground hover:bg-accent hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground",
        destructive: "border-border-strong bg-card text-destructive hover:bg-destructive/10",
        link: "h-auto px-0 text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-3.5",
        xs: "h-6 gap-1 rounded-lg px-2 text-xs [&_svg:not([class*='size-'])]:size-3.5",
        sm: "h-8 rounded-lg px-3",
        lg: "h-10 rounded-full px-5 text-base",
        icon: "size-9",
        "icon-sm": "size-8 rounded-lg",
        "icon-xs": "size-6 rounded-md [&_svg:not([class*='size-'])]:size-3.5",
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
  return <Comp data-slot="button" type={asChild ? undefined : type} className={cn(buttonVariants({ variant, size, className }))} {...props} />;
}
