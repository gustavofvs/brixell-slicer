import { Download, ExternalLink } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/i18n";

/** Bambu Lab's own page, in English: where to download the program and how it works. */
export const BAMBU_CONNECT = "https://wiki.bambulab.com/en/software/bambu-connect";

const KEY = "brixell.bambuConnect.installed";

/** Whether the person said Bambu Connect is on this computer: the system can't tell. */
export const hasBambuConnect = () => localStorage.getItem(KEY) === "1";
export const setBambuConnect = (installed: boolean) => (installed ? localStorage.setItem(KEY, "1") : localStorage.removeItem(KEY));

const list = "mt-2 list-decimal space-y-2 pl-5 text-sm text-pretty marker:text-muted-foreground";

/** What to install and what to press there: without the program, nothing at all happens when the plate is handed over. */
export function ConnectGuide({ onOpen, onSave, onClose }: { onOpen: () => void; onSave: () => void; onClose: () => void }) {
  const tx = t.bambu.connect;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl" closeLabel={t.bambu.link.close}>
        <DialogHeader>
          <DialogTitle>{tx.title}</DialogTitle>
          <DialogDescription>{tx.intro}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-5">
          <section className="rounded-2xl bg-foreground/[0.04] p-4">
            <h3 className="text-sm font-semibold">{tx.onceTitle}</h3>
            <ol className={list}>
              {tx.once.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <Button asChild size="sm" variant="outline" className="mt-3.5">
              <a href={BAMBU_CONNECT} target="_blank" rel="noopener noreferrer">
                <Download />
                {tx.download}
                <ExternalLink />
              </a>
            </Button>
            <p className="mt-2 text-xs text-pretty text-muted-foreground">{tx.downloadNote}</p>
          </section>
          <section className="px-4">
            <h3 className="text-sm font-semibold">{tx.eachTitle}</h3>
            <ol className={list}>
              {tx.each.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </section>
          <p className="px-4 text-sm text-pretty text-muted-foreground">
            {tx.trouble}{" "}
            <Button variant="link" className="h-auto p-0 text-sm" onClick={onSave}>
              {tx.save}
            </Button>
          </p>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {tx.later}
          </Button>
          <Button autoFocus onClick={onOpen}>{tx.open}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
