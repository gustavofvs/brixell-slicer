/**
 * Minimalist liquid-glass controls: quiet hairline borders, translucent glass
 * surfaces, soft rounded-xl geometry, and zero glow shadows.
 */
export function pillBtn(tone: "default" | "active" | "danger" = "default"): string {
  if (tone === "active") {
    return "rounded-lg border border-foreground/22 bg-accent/90 text-foreground shadow-none hover:bg-accent dark:border-white/[0.18] dark:bg-white/[0.09] dark:hover:bg-white/[0.13]";
  }
  if (tone === "danger") {
    return "rounded-lg border border-destructive/35 bg-transparent text-destructive shadow-none hover:border-destructive/55 hover:bg-destructive/10";
  }
  return "rounded-lg border border-border/80 bg-card/55 text-foreground shadow-none backdrop-blur-sm hover:border-border-strong hover:bg-accent/65";
}

export const pillSelectTrigger =
  "rounded-xl border border-border/80 bg-card/55 px-3 shadow-none backdrop-blur-sm hover:border-border-strong hover:bg-accent/65";

export const pillInput =
  "rounded-xl border border-border/80 bg-card/55 px-3 shadow-none backdrop-blur-sm focus-visible:border-ring";
