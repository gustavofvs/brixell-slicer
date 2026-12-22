import { Button } from "@/components/ui/button";

/** What happened and the way out, in place of an empty gallery. */
export function Notice({ title, body, action, onAction }: { title: string; body: string; action: string; onAction: () => void }) {
  return (
    <div className="flex min-h-[46dvh] flex-col items-center justify-center text-center">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      <p className="mt-1.5 max-w-[46ch] text-sm text-pretty text-muted-foreground">{body}</p>
      <Button variant="outline" className="mt-4" onClick={onAction}>
        {action}
      </Button>
    </div>
  );
}
