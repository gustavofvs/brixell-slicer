/** Shared look of every floating list (menus, selects): glass panel, 8px items, quick fade and scale. */
export const floatingPanel =
  "glass-dense z-50 overflow-hidden rounded-2xl p-1.5 text-popover-foreground outline-none " +
  "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.96] data-[state=open]:duration-180 data-[state=open]:ease-[var(--ease-apple)] " +
  "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.97] data-[state=closed]:duration-120 data-[state=closed]:ease-[var(--ease-apple)] " +
  "data-[side=bottom]:slide-in-from-top-1 data-[side=top]:slide-in-from-bottom-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1";

export const menuItem =
  "relative flex min-h-8 items-center gap-2 rounded-xl px-2.5 py-1 text-sm outline-none select-none transition-colors duration-100 " +
  "data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-45 " +
  "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground";
