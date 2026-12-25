import { ExternalLink, ShieldAlert } from "@/components/icons";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";

/** Bambu Lab's own page, in English. */
const GUIDE = "https://wiki.bambulab.com/en/knowledge-sharing/enable-developer-mode";

/** What only the person can change on the printer so it obeys this app, and what that costs. */
function ModeGuide({ onClose }: { onClose: () => void }) {
  const tx = t.bambu.mode;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl" closeLabel={t.bambu.link.close}>
        <DialogHeader>
          <DialogTitle>{tx.title}</DialogTitle>
          <DialogDescription>{tx.intro}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-5">
          <div>
            <ol className="list-decimal space-y-2 pl-5 text-sm text-pretty marker:text-muted-foreground">
              {tx.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p className="mt-3 text-xs text-pretty text-muted-foreground">{tx.stepsNote}</p>
          </div>
          <section className="rounded-2xl bg-warning/10 p-4">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <ShieldAlert aria-hidden="true" className="size-4 text-warning" />
              {tx.losesTitle}
            </h3>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-pretty marker:text-muted-foreground">
              {tx.loses.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
          <p className="text-sm text-pretty text-muted-foreground">{tx.without}</p>
        </DialogBody>
        <DialogFooter>
          <Button asChild variant="ghost">
            <a href={GUIDE} target="_blank" rel="noopener noreferrer">
              {tx.guide}
              <ExternalLink />
            </a>
          </Button>
          <Button onClick={onClose}>{tx.close}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The button that opens the guide, wherever an order would be refused. */
export function ModeGuideButton({ className, ...props }: Omit<React.ComponentProps<typeof Button>, "onClick" | "children">) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" className={cn("shrink-0", className)} {...props} onClick={() => setOpen(true)}>
        {t.bambu.mode.how}
      </Button>
      {open && <ModeGuide onClose={() => setOpen(false)} />}
    </>
  );
}
