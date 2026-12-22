/**
 * Quiet controls of the printer screen: a hairline and no fill at rest, a soft fill when chosen.
 * The one action a panel exists for uses `primaryBtn`.
 */
export function pillBtn(tone: "default" | "active" | "danger" = "default"): string {
  if (tone === "active") {
    return "rounded-full border border-foreground/22 bg-accent/90 text-foreground shadow-none hover:bg-accent dark:border-white/[0.18] dark:bg-white/[0.09] dark:hover:bg-white/[0.13]";
  }
  if (tone === "danger") {
    return "rounded-full border border-destructive/35 bg-transparent text-destructive shadow-none hover:border-destructive/55 hover:bg-destructive/10";
  }
  return "rounded-full border border-border/80 bg-card/55 text-foreground shadow-none backdrop-blur-sm hover:border-border-strong hover:bg-accent/65";
}

export const pillSelectTrigger =
  "rounded-xl border border-border/80 bg-card/55 px-3 shadow-none backdrop-blur-sm hover:border-border-strong hover:bg-accent/65";

export const pillInput = "rounded-xl border border-border/80 bg-card/55 px-3 shadow-none backdrop-blur-sm focus-visible:border-ring";

/** The main action uses the filled look of `Button`; this only marks it, so every screen changes together. */
export const primaryBtn = "font-semibold";

/** A panel that holds a whole block; inside it, sections are split by hairlines, never by more boxes. */
export const panel = "rounded-3xl border border-border bg-card shadow-card";
