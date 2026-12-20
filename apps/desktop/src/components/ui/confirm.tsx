import { AlertTriangle } from "lucide-react";
import { useSyncExternalStore } from "react";
import { Button } from "./button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./dialog";

export interface ConfirmChoice<T extends string> {
  id: T;
  label: string;
  variant?: "default" | "outline" | "ghost" | "destructive";
}

export interface ConfirmOptions<T extends string> {
  title: string;
  description?: string;
  /** Left to right; the last one gets the focus. Escape or the × answers null. */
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
  return (
    <Dialog open={!!current} onOpenChange={(open) => !open && answer(null)}>
      {options && (
        <DialogContent className="max-w-md gap-0 p-6" role="alertdialog">
          <div className="flex gap-4">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-warning/15 text-warning">
              <AlertTriangle className="size-5" aria-hidden="true" />
            </span>
            <div className="flex min-w-0 flex-col gap-1.5 pr-6">
              <DialogTitle className="text-base">{options.title}</DialogTitle>
              {options.description && <DialogDescription>{options.description}</DialogDescription>}
            </div>
          </div>
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            {options.choices.map((c, i) => (
              <Button key={c.id} variant={c.variant ?? "outline"} autoFocus={i === options.choices.length - 1} onClick={() => answer(c.id)}>
                {c.label}
              </Button>
            ))}
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
