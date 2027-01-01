import { ThemedArt } from "@/components/brand/ThemedArt";
import { Button } from "@/components/ui/button";

/** What happened and the way out, in place of an empty gallery. */
export function Notice({
  title,
  body,
  action,
  onAction,
  art,
}: {
  title: string;
  body: string;
  action?: string;
  onAction?: () => void;
  art?: { light: string; dark: string };
}) {
  return (
    <div className="flex min-h-[46dvh] flex-col items-center justify-center text-center">
      {art && <ThemedArt {...art} className="h-52 w-auto" />}
      <h2 className="text-2xl font-medium tracking-[-0.035em]">{title}</h2>
      <p className="mt-2 max-w-[46ch] text-sm text-pretty text-muted-foreground">{body}</p>
      {action && (
        <Button variant="outline" className="mt-5" onClick={onAction}>
          {action}
        </Button>
      )}
    </div>
  );
}
