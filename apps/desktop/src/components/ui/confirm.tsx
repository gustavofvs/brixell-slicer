import { useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./dialog";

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
  /** What the question is about, as an image address; shown on top, on the studio floor. */
  picture?: string | null;
  layout?: ConfirmLayout;
  /** Left to right (or top to bottom when stacked); the safe one gets focus. Escape or × answers null. */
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
  const stacked = options?.layout === "stack";
  const choices = options?.choices ?? [];
  const rows = stacked ? choices.filter((c) => c.variant !== "ghost") : [];
  const buttons = stacked ? choices.filter((c) => c.variant === "ghost") : choices;
  const main = buttons.find((c) => (c.variant ?? "default") === "default");
  // Enter never destroys anything: without a main answer, the way out has the focus.
  const safe = stacked ? rows[0] : (main ?? buttons.find((c) => c.variant !== "destructive"));

  return (
    <Dialog open={!!current} onOpenChange={(open) => !open && answer(null)}>
      {options && (
        <DialogContent
          className="max-w-[31rem]"
          role="alertdialog"
          showClose={false}
          {...(options.description ? {} : { "aria-describedby": undefined })}
        >
          {options.picture && (
            <div className="stage shrink-0 border-b border-border">
              <img src={options.picture} alt="" draggable={false} className="confirm-picture aspect-[2.5] w-full object-cover" />
            </div>
          )}
          <DialogHeader className={cn("pr-6 pb-0", options.picture && "pt-5")}>
            <DialogTitle className="break-words">{options.title}</DialogTitle>
            {options.description && <DialogDescription className="break-words">{options.description}</DialogDescription>}
          </DialogHeader>

          {stacked && (
            <div className="mt-4 flex max-h-72 min-h-0 flex-col gap-1.5 overflow-y-auto px-6 py-1">
              {rows.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  autoFocus={c === safe}
                  onClick={() => answer(c.id)}
                  className={cn(
                    "flex w-full shrink-0 items-center justify-between gap-3 rounded-2xl bg-foreground/[0.05] px-4 py-3 text-left transition-[background-color,transform] duration-150 outline-none hover:bg-foreground/[0.09] focus-visible:outline-2 focus-visible:outline-ring active:scale-[0.985]",
                    c.variant === "destructive" && "text-destructive",
                  )}
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm font-medium">{c.label}</span>
                    {c.hint && <span className="truncate text-xs text-muted-foreground">{c.hint}</span>}
                  </span>
                  {c.badge && <span className="shrink-0 text-xs text-muted-foreground">{c.badge}</span>}
                </button>
              ))}
            </div>
          )}

          {buttons.length > 0 && (
            <DialogFooter>
              {buttons.map((c) => {
                const destroys = c.variant === "destructive";
                // Beside a main answer, losing something steps aside; alone, it is the main answer.
                const aside = destroys && !!main;
                return (
                  <Button
                    key={c.id}
                    variant={aside ? "ghost" : destroys ? "danger" : (c.variant ?? "default")}
                    className={cn(aside && "order-first mr-auto -ml-4 text-destructive hover:text-destructive")}
                    autoFocus={c === safe}
                    onClick={() => answer(c.id)}
                  >
                    {c.label}
                  </Button>
                );
              })}
            </DialogFooter>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}
