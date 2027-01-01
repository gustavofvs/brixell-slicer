import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { Loader2 } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { RadioCard, RadioDot, RadioGroup } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n";
import { inDesktopApp } from "@/lib/tauri";
import { useBrixellAccount } from "../accounts/BrixellAccount";
import { asAppError } from "../slicer/api";
import { errorMessage } from "../slicer/errors";
import { erpApi, loadJobs, loadView, useErp, type Company, type ErpView, type SharedPrinter } from "./api";
import { useShell } from "../slicer/ui/ShellContext";
import { LinkStatus } from "./LinkStatus";

const group = "divide-y divide-border overflow-hidden rounded-3xl bg-foreground/[0.04]";

export function ErpSettings() {
  const { view } = useErp();
  useEffect(() => {
    if (inDesktopApp()) void loadView().catch(() => undefined);
  }, []);
  const [changing, setChanging] = useState(false);

  if (!view) return inDesktopApp() ? <InlineLoader size="md" label={t.erp.loading} /> : <ConnectForm known={null} onDone={() => undefined} />;
  if (!view.on || changing) {
    return (
      <ConnectForm
        known={view.address}
        onCancel={changing ? () => setChanging(false) : undefined}
        onDone={() => setChanging(false)}
      />
    );
  }
  return <Connected view={view} onChange={() => setChanging(true)} />;
}

function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-sm text-pretty text-destructive">
      {children}
    </p>
  );
}

function ConnectForm({ known, onDone, onCancel }: { known: string | null; onDone: () => void; onCancel?: () => void }) {
  const { account, signIn, cancelSignIn } = useBrixellAccount();
  const signing = account.kind === "signedOut" && account.waiting;
  const signError = account.kind === "signedOut" ? account.error : null;
  const [typed, setTyped] = useState(known ?? "");
  const [found, setFound] = useState<{ address: string; open: boolean; companies: Company[] } | null>(null);
  const [company, setCompany] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(errorMessage(asAppError(e)));
    } finally {
      setBusy(false);
    }
  };
  const find = () =>
    run(async () => {
      if (account.kind === "signedOut" && !(await signIn())) return;
      const next = await erpApi.companies(typed);
      setFound(next);
      setCompany(next.companies.length === 1 ? next.companies[0]!.id : null);
    });
  const connect = () =>
    run(async () => {
      const chosen = found?.companies.find((c) => c.id === company);
      if (!found || !chosen) return;
      await erpApi.connect(found.address, chosen);
      await Promise.all([loadView(), loadJobs()]);
      onDone();
    });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    void (found?.companies.length ? connect() : find());
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="erp-address" className="text-sm font-medium">
          {t.erp.connect.address}
        </label>
        <Input
          id="erp-address"
          value={typed}
          autoComplete="url"
          spellCheck={false}
          autoCapitalize="none"
          placeholder="erp.example.com"
          aria-describedby="erp-trust"
          onChange={(e) => {
            setTyped(e.target.value);
            // The companies were of the other address.
            setFound(null);
            setError(null);
          }}
        />
        <p id="erp-trust" className="text-xs text-pretty text-muted-foreground">
          {t.erp.connect.trust}
        </p>
      </div>

      {found?.open && <p className="rounded-2xl bg-warning/10 px-4 py-3 text-sm text-pretty">{t.erp.connect.openNetwork}</p>}
      {found && found.companies.length === 0 && <p className="text-sm text-pretty">{t.erp.connect.noCompany}</p>}
      {found && found.companies.length > 0 && (
        <div>
          <p id="erp-company" className="mb-2 text-sm font-medium">
            {t.erp.connect.company}
          </p>
          <RadioGroup aria-labelledby="erp-company" value={company ?? undefined} onValueChange={setCompany} className="gap-1">
            {found.companies.map((c) => (
              <RadioCard key={c.id} value={c.id} className="flex-row items-center gap-3 py-2.5">
                <RadioDot />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{c.name}</span>
              </RadioCard>
            ))}
          </RadioGroup>
        </div>
      )}
      {(error ?? signError) && <Problem>{error ?? signError}</Problem>}

      <div className="flex gap-2">
        <Button type="submit" disabled={busy || typed.trim() === "" || (!!found?.companies.length && company === null)}>
          {busy && <Loader2 className="animate-spin" />}
          {found?.companies.length ? t.erp.connect.connect : busy ? t.erp.connect.finding : t.erp.connect.find}
        </Button>
        {(signing || onCancel) && (
          <Button variant="ghost" onClick={signing ? cancelSignIn : onCancel}>
            {t.warnings.cancel}
          </Button>
        )}
      </div>
    </form>
  );
}

function Connected({ view, onChange }: { view: ErpView; onChange: () => void }) {
  const shell = useShell();
  const [near, setNear] = useState<SharedPrinter[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const look = useCallback(async () => {
    const { shareable } = await import("./runner");
    return shareable();
  }, []);
  useEffect(() => {
    let alive = true;
    look().then(
      (list) => alive && setNear(list),
      (e: unknown) => {
        if (!alive) return;
        setNear([]);
        const err = asAppError(e);
        // Without an account there is nothing wrong, only no printer yet.
        if (err.code !== "cloudNoToken") void import("./runner").then(({ troubleText }) => alive && setError(troubleText(err)));
      },
    );
    return () => {
      alive = false;
    };
  }, [look]);

  // A shared one that does not answer now stays in the list, or nobody could take it off.
  const found = (near ?? []).filter((n) => n.key !== "" || !view.printers.some((p) => p.id === n.id));
  const all = [...found, ...view.printers.filter((p) => !found.some((n) => n.key === p.key))];

  const share = async (printer: SharedPrinter, on: boolean) => {
    const rest = view.printers.filter((p) => p.key !== printer.key);
    try {
      await erpApi.setPrinters(on ? [...rest, printer] : rest);
      await loadView();
    } catch (e) {
      toast.error(errorMessage(asAppError(e)));
    }
  };
  const disconnect = async () => {
    try {
      await erpApi.disconnect();
      await loadView();
    } catch (e) {
      toast.error(errorMessage(asAppError(e)));
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className={group}>
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <div className="min-w-0">
            <LinkStatus status={view.status} full />
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{view.address}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button variant="ghost" size="sm" onClick={() => void disconnect()}>
              {t.erp.connect.disconnect}
            </Button>
            <Button variant="outline" size="sm" onClick={onChange}>
              {t.erp.connect.change}
            </Button>
          </div>
        </div>
      </div>

      <section>
        <h4 className="text-sm font-semibold">{t.erp.connect.printers}</h4>
        <p className="mt-0.5 mb-3 text-xs text-pretty text-muted-foreground">{t.erp.connect.printersHint}</p>
        {near === null ? (
          <InlineLoader size="sm" label={t.printer.loadingPrinters} />
        ) : all.length === 0 ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-muted-foreground">{t.erp.connect.noPrinters}</p>
            <Button variant="outline" size="sm" onClick={() => shell.openSettings("accounts")}>
              {t.erp.connect.openPrinters}
            </Button>
          </div>
        ) : (
          <ul className={group}>
            {all.map((p) => (
              <li key={p.key || p.id} className="flex min-h-14 items-center justify-between gap-4 px-4 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{p.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{p.key !== "" && near.some((n) => n.key === p.key) ? p.model : t.erp.connect.offlinePrinter}</p>
                </div>
                <Switch aria-label={p.name} disabled={p.key === ""} checked={view.printers.some((s) => s.key === p.key)} onCheckedChange={(on) => void share(p, on)} />
              </li>
            ))}
          </ul>
        )}
        {error && (
          <div className="mt-3">
            <Problem>{error}</Problem>
          </div>
        )}
      </section>
    </div>
  );
}
