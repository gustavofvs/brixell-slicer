import { AlertTriangle, FolderInput } from "lucide-react";
import { useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./dialog";

export type ConfirmTone = "warning" | "danger" | "info";
export type ConfirmLayout = "row" | "stack";

export interface ConfirmChoice<T extends string> {
  id: T;
  label: string;
  variant?: "default" | "outline" | "ghost" | "destructive";
  /** Optional secondary line rendered in stacked picker layouts. */
  hint?: string;
  /** Optional pill badge rendered on the right in stacked picker layouts. */
  badge?: string;
}

export interface ConfirmOptions<T extends string> {
  title: string;
  description?: string;
  tone?: ConfirmTone;
  layout?: ConfirmLayout;
  /** Left to right (or top to bottom when stacked); the last choice gets focus by default. Escape or × answers null. */
  choices: ConfirmChoice<T>[];
}

interface Pending {
  options: ConfirmOptions<string>;
  resolve: (id: string | null) => void;
}

let pending: Pending | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/**
 * Asks a question in a dialog and waits for the answer: the id of the
 * button pressed, or null when it was closed. One at a time; a new
 * question cancels the one that was open.
 */
export function confirm<T extends string>(options: ConfirmOptions<T>): Promise<T | null> {
  pending?.resolve(null);
  return new Promise((resolve) => {
    pending = { options, resolve: resolve as (id: string | null) => void };
    emit();
  });
}

function answer(id: string | null) {
  const p = pending;
  pending = null;
  emit();
  p?.resolve(id);
}

/** Where the questions show up: mount it once, near the root. */
export function ConfirmHost() {
  const current = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => pending,
  );
  const options = current?.options;
  const tone: ConfirmTone = options?.tone ?? "warning";
  const layout: ConfirmLayout = options?.layout ?? "row";
  const Icon = tone === "info" ? FolderInput : AlertTriangle;
  const toneClass =
    tone === "danger"
      ? "bg-destructive/15 text-destructive"
      : tone === "info"
        ? "bg-primary/12 text-primary"
        : "bg-warning/15 text-warning";

  const mainChoices = layout === "stack" ? (options?.choices.filter((c) => c.variant !== "ghost") ?? []) : [];
  const footerChoices = layout === "stack" ? (options?.choices.filter((c) => c.variant === "ghost") ?? []) : [];

  return (
    <Dialog open={!!current} onOpenChange={(open) => !open && answer(null)}>
      {options && (
        <DialogContent className="max-w-md gap-0 border border-border-strong/80 p-6" role="alertdialog">
          <div className="flex gap-4">
            <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-2xl", toneClass)}>
              <Icon className="size-5" aria-hidden="true" />
            </span>
            <div className="flex min-w-0 flex-col gap-1.5 pr-6">
              <DialogTitle className="text-base">{options.title}</DialogTitle>
              {options.description && <DialogDescription>{options.description}</DialogDescription>}
            </div>
          </div>

          {layout === "stack" ? (
            <>
              <div className="mt-5 flex max-h-72 flex-col gap-1.5 overflow-y-auto">
                {mainChoices.map((c, i) => {
                  const isDefault = c.variant === "default";
                  return (
                    <button
                      key={c.id}
                      type="button"
                      autoFocus={i === mainChoices.length - 1}
                      onClick={() => answer(c.id)}
                      className={cn(
                        "flex w-full items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ring",
                        isDefault
                          ? "border-foreground/22 bg-accent/85 text-foreground hover:bg-accent dark:border-white/[0.16] dark:bg-white/[0.08] dark:hover:bg-white/[0.12]"
                          : c.variant === "destructive"
                            ? "border-destructive/35 bg-destructive/10 text-destructive hover:bg-destructive/15"
                            : "border-border bg-card/70 text-foreground hover:border-border-strong hover:bg-accent/70",
                      )}
                    >
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-sm font-medium">{c.label}</span>
                        {c.hint && <span className="truncate text-xs text-muted-foreground">{c.hint}</span>}
                      </span>
                      {c.badge && (
                        <span className="shrink-0 rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                          {c.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              {footerChoices.length > 0 && (
                <div className="mt-4 flex justify-end gap-2">
                  {footerChoices.map((c) => (
                    <Button key={c.id} variant="ghost" onClick={() => answer(c.id)}>
                      {c.label}
                    </Button>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              {options.choices.map((c, i) => (
                <Button key={c.id} variant={c.variant ?? "outline"} autoFocus={i === options.choices.length - 1} onClick={() => answer(c.id)}>
                  {c.label}
                </Button>
              ))}
            </div>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}
