import { ShieldCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { useAccounts } from "./AccountsContext";
import { AccountsList } from "./AccountsList";
import { BrixellCard } from "./BrixellCard";

/**
 * "Suas contas", from the title bar or the launcher. On the first launch the
 * welcome lesson asks for the account instead.
 */
export function AccountsDialog() {
  const { open, setOpen, connectedCount } = useAccounts();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-lg" closeLabel={t.accounts.close}>
        <DialogHeader>
          <DialogTitle>{t.accounts.title}</DialogTitle>
          <DialogDescription>{t.accounts.subtitle}</DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-5">
          <BrixellCard />

          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">{t.accounts.printersTitle}</h3>
            <AccountsList />
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <ShieldCheck className="size-3.5 shrink-0" />
              {t.accounts.privacy}
            </p>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button onClick={() => setOpen(false)}>{connectedCount > 0 ? t.accounts.done : t.accounts.later}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
