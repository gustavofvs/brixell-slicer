import { Check, Loader2, LogOut } from "@/components/icons";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { inDesktopApp } from "@/lib/tauri";
import { bambuApi, useBambuPrinters } from "../printer/bambuApi";
import { useAccounts, type ProviderState } from "./AccountsContext";
import { errorText } from "../printer/cloudErrorText";
import { asAppError } from "../slicer/api";
import { ProviderLogo } from "./ProviderLogo";

/** One row per printer-maker account: connect, see who is signed in, disconnect. */
export function AccountsList({ className }: { className?: string }) {
  const { providers } = useAccounts();
  return (
    <ul aria-label={t.accounts.listLabel} className={cn("flex flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card", className)}>
      {providers.map((p) => (p.id === "bambu" && p.available ? <BambuRow key={p.id} provider={p} /> : <ProviderRow key={p.id} provider={p} />))}
    </ul>
  );
}

function Badge({ provider: p }: { provider: ProviderState }) {
  return (
    <span
      aria-hidden
      className="flex size-9 shrink-0 items-center justify-center rounded-xl text-white ring-1 ring-inset ring-white/12"
      style={{ backgroundColor: p.tint }}
    >
      <ProviderLogo id={p.id} className={p.id === "elegoo" || p.id === "prusa" ? "size-[22px]" : "size-5"} />
    </span>
  );
}

/** No account here: each printer is linked over the network and can be unlinked on its own. */
function BambuRow({ provider: p }: { provider: ProviderState }) {
  const { connect } = useAccounts();
  const printers = useBambuPrinters() ?? [];
  const tx = t.bambu.account;

  const unlink = async (id: number, name: string) => {
    const choice = await confirm({
      tone: "danger",
      title: tx.unlinkTitle(name),
      description: tx.unlinkBody,
      choices: [
        { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
        { id: "unlink", label: tx.unlinkYes, variant: "destructive" },
      ],
    });
    if (choice !== "unlink") return;
    await bambuApi.unlink(id).catch((e: unknown) => toast.error(errorText(asAppError(e))));
  };

  return (
    <li className="px-4 py-2.5">
      <div className="flex min-h-9 items-center gap-3">
        <Badge provider={p} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{p.name}</p>
          <p className="truncate text-xs text-muted-foreground">{printers.length > 0 ? tx.count(printers.length) : inDesktopApp() ? tx.hint : t.accounts.desktopOnly}</p>
        </div>
        <Button size="sm" variant={printers.length > 0 ? "outline" : "default"} disabled={!inDesktopApp()} onClick={() => void connect("bambu")}>
          {printers.length > 0 ? tx.add : t.accounts.connect}
        </Button>
      </div>
      {printers.length > 0 && (
        <ul className="mt-2 flex flex-col gap-0.5 pl-12">
          {printers.map((printer) => (
            <li key={printer.id} className="flex min-h-8 items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm">
                {printer.name} <span className="text-xs text-muted-foreground">{printer.model !== printer.name && printer.model}</span>
              </span>
              <Button variant="ghost" size="icon-sm" aria-label={tx.unlink(printer.name)} onClick={() => void unlink(printer.id, printer.name)}>
                <LogOut />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function ProviderRow({ provider: p }: { provider: ProviderState }) {
  const { connect, disconnect } = useAccounts();
  const c = p.connection;
  return (
    <li className={cn("flex min-h-14 items-center gap-3 px-4 py-2.5", c.kind === "soon" && "opacity-60")}>
      <Badge provider={p} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{p.name}</p>
        <p className={cn("truncate text-xs text-muted-foreground", c.kind === "signedOut" && c.error && "text-destructive")} role={c.kind === "signedOut" && c.error ? "alert" : undefined}>
          {c.kind === "soon" && t.accounts.soonHint}
          {c.kind === "checking" && t.accounts.checking}
          {c.kind === "signedIn" && t.accounts.signedAs(c.who)}
          {c.kind === "signedOut" && (c.error ?? (c.waiting ? t.accounts.waiting(p.name) : t.accounts.notConnected))}
        </p>
      </div>
      {c.kind === "soon" && <span className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">{t.accounts.soon}</span>}
      {c.kind === "checking" && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label={t.accounts.checking} />}
      {c.kind === "signedIn" && (
        <div className="flex items-center gap-1.5">
          <span className="flex items-center gap-1 text-xs font-medium text-success">
            <Check className="size-3.5" />
            {t.accounts.connected}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t.accounts.disconnect(p.name)}
            onClick={() => {
              void (async () => {
                const choice = await confirm({
                  tone: "danger",
                  title: t.warnings.disconnectAccountTitle(p.name),
                  description: t.warnings.disconnectAccountDesc,
                  choices: [
                    { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
                    { id: "disconnect", label: t.warnings.disconnectAccountConfirm, variant: "destructive" },
                  ],
                });
                if (choice !== "disconnect") return;
                await disconnect(p.id);
              })();
            }}
          >
            <LogOut />
          </Button>
        </div>
      )}
      {c.kind === "signedOut" && (
        <Button size="sm" variant={c.waiting ? "outline" : "default"} disabled={c.waiting} onClick={() => void connect(p.id)}>
          {c.waiting && <Loader2 className="animate-spin" />}
          {t.accounts.connect}
        </Button>
      )}
    </li>
  );
}
