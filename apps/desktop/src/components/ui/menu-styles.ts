/** Shared look of every floating list (menus, selects): glass panel, 8px items, quick fade and scale. */
export const floatingPanel =
  "glass z-50 overflow-hidden rounded-xl p-1 text-popover-foreground outline-none will-change-[transform,opacity] " +
  "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.96] data-[state=open]:duration-180 data-[state=open]:ease-[var(--ease-apple)] " +
  "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.97] data-[state=closed]:duration-120 data-[state=closed]:ease-[var(--ease-apple)] " +
  "data-[side=bottom]:slide-in-from-top-1 data-[side=top]:slide-in-from-bottom-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1";

export const menuItem =
  "relative flex h-8 items-center gap-2 rounded-lg px-2 text-sm outline-none select-none transition-colors duration-100 " +
  "data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-45 " +
  "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground";
