import { CloudOff, ShieldCheck, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/i18n/pt-BR";
import { useAccounts } from "./AccountsContext";
import { AccountsList } from "./AccountsList";

/**
 * "Suas contas": opens by itself on the first launch and later from the title
 * bar or the launcher. The Brixell account card waits for the account server;
 * the printer-maker accounts already work.
 */
export function AccountsDialog() {
  const { open, setOpen, connectedCount } = useAccounts();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-lg gap-5 p-6" closeLabel={t.accounts.close}>
        <div className="flex items-start gap-3 pr-8">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <UserRound className="size-5" />
          </span>
          <div>
            <DialogTitle className="text-lg">{t.accounts.title}</DialogTitle>
            <DialogDescription className="mt-0.5">{t.accounts.subtitle}</DialogDescription>
          </div>
        </div>

        <section aria-label={t.accounts.brixellTitle} className="flex items-center gap-3 rounded-2xl border border-dashed border-border-strong px-4 py-3">
          <CloudOff className="size-5 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{t.accounts.brixellTitle}</p>
            <p className="text-xs text-muted-foreground">{t.accounts.brixellSoon}</p>
          </div>
        </section>

        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">{t.accounts.printersTitle}</h3>
          <AccountsList />
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="size-3.5 shrink-0" />
            {t.accounts.privacy}
          </p>
        </div>

        <div className="flex justify-end">
          <Button onClick={() => setOpen(false)}>{connectedCount > 0 ? t.accounts.done : t.accounts.later}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
