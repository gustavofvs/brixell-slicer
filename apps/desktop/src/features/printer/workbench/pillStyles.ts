/**
 * Shared outlined pill styling matching the TopBar "Search actions" button:
 * unfilled surfaces, crisp rounded-full borders, quiet hover.
 */
export function pillBtn(tone: "default" | "active" | "danger" = "default"): string {
  if (tone === "active") {
    return "rounded-full border border-primary/70 bg-primary/8 text-primary shadow-none hover:border-primary hover:bg-primary/14";
  }
  if (tone === "danger") {
    return "rounded-full border border-destructive/45 bg-transparent text-destructive shadow-none hover:border-destructive hover:bg-destructive/10";
  }
  return "rounded-full border border-border bg-transparent text-foreground shadow-none hover:border-border-strong hover:bg-muted/60";
}

export const pillSelectTrigger =
  "rounded-full border border-border bg-transparent px-3.5 shadow-none hover:border-border-strong hover:bg-muted/60 dark:bg-transparent";

export const pillInput =
  "rounded-full border border-border bg-transparent px-3.5 shadow-none focus-visible:border-ring dark:bg-transparent";
