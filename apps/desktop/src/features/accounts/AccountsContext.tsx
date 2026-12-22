import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { t } from "@/i18n/pt-BR";
import { inDesktopApp } from "@/lib/tauri";
import { cloudApi } from "../printer/cloudApi";
import { errorText } from "../printer/cloudErrorText";
import { asAppError } from "../slicer/api";
import { BrixellAccountProvider } from "./BrixellAccount";
import { PROVIDERS, type Provider, type ProviderId } from "./providers";

export type Connection =
  | { kind: "soon" }
  | { kind: "checking" }
  | { kind: "signedOut"; waiting: boolean; error: string | null }
  | { kind: "signedIn"; who: string };

export interface ProviderState extends Provider {
  connection: Connection;
}

interface Accounts {
  providers: ProviderState[];
  connectedCount: number;
  connect: (id: ProviderId) => Promise<void>;
  disconnect: (id: ProviderId) => Promise<void>;
  /** Whether the accounts window is open (first launch, title bar, launcher). */
  open: boolean;
  setOpen: (open: boolean) => void;
}

/** Set once the person has seen the accounts window on first launch. */
export const WELCOME_KEY = "brixell.accounts.welcomed";

function welcomed(): boolean {
  try {
    return localStorage.getItem(WELCOME_KEY) === "1";
  } catch {
    return true;
  }
}

function markWelcomed() {
  try {
    localStorage.setItem(WELCOME_KEY, "1");
  } catch {
    // Storage blocked: the window simply shows again next launch.
  }
}

/** Used outside the provider (isolated screen tests): nothing connected, nothing opens. */
const NONE: Accounts = {
  providers: PROVIDERS.map((p) => ({ ...p, connection: p.available ? { kind: "signedOut", waiting: false, error: null } : { kind: "soon" } })),
  connectedCount: 0,
  connect: async () => {},
  disconnect: async () => {},
  open: false,
  setOpen: () => {},
};

const AccountsContext = createContext<Accounts>(NONE);

/**
 * Holds which printer-maker accounts are connected. Only Anycubic has a
 * driver in this version; the others are listed as coming soon so people see
 * where their accounts will live.
 */
export function AccountsProvider({ children, welcome = true }: { children: ReactNode; welcome?: boolean }) {
  const desktop = inDesktopApp();
  const [anycubic, setAnycubic] = useState<Connection>(desktop ? { kind: "checking" } : { kind: "signedOut", waiting: false, error: null });
  const [open, setOpenState] = useState(() => desktop && welcome && !welcomed());

  const setOpen = useCallback((o: boolean) => {
    if (!o) markWelcomed();
    setOpenState(o);
  }, []);

  const check = useCallback(() => {
    if (!desktop) return;
    void cloudApi.status().then(
      (s) => {
        const who = s.user?.nickname || s.user?.email || t.accounts.connected;
        setAnycubic(s.signedIn ? { kind: "signedIn", who } : { kind: "signedOut", waiting: false, error: null });
      },
      (e: unknown) => setAnycubic({ kind: "signedOut", waiting: false, error: errorText(asAppError(e)) }),
    );
  }, [desktop]);

  useEffect(() => {
    if (!desktop) return;
    check();
    let un: (() => void) | undefined;
    let alive = true;
    void cloudApi
      .onLogin((ok) => {
        if (ok) check();
        else setAnycubic({ kind: "signedOut", waiting: false, error: t.printer.errors.cloudKeychain });
      })
      .then((f) => {
        if (alive) un = f;
        else f();
      });
    return () => {
      alive = false;
      un?.();
    };
  }, [desktop, check]);

  const connect = useCallback(
    async (id: ProviderId) => {
      if (id !== "anycubic") return;
      if (!desktop) {
        setAnycubic({ kind: "signedOut", waiting: false, error: t.accounts.desktopOnly });
        return;
      }
      setAnycubic({ kind: "signedOut", waiting: true, error: null });
      try {
        await cloudApi.login();
      } catch (e) {
        setAnycubic({ kind: "signedOut", waiting: false, error: errorText(asAppError(e)) });
      }
    },
    [desktop],
  );

  const disconnect = useCallback(async (id: ProviderId) => {
    if (id !== "anycubic") return;
    await cloudApi.logout().catch(() => undefined);
    setAnycubic({ kind: "signedOut", waiting: false, error: null });
  }, []);

  const value = useMemo<Accounts>(() => {
    const providers = PROVIDERS.map<ProviderState>((p) => ({
      ...p,
      connection: !p.available ? { kind: "soon" } : anycubic,
    }));
    return {
      providers,
      connectedCount: providers.filter((p) => p.connection.kind === "signedIn").length,
      connect,
      disconnect,
      open,
      setOpen,
    };
  }, [anycubic, connect, disconnect, open, setOpen]);

  return (
    <AccountsContext.Provider value={value}>
      <BrixellAccountProvider>{children}</BrixellAccountProvider>
    </AccountsContext.Provider>
  );
}

export function useAccounts(): Accounts {
  return useContext(AccountsContext);
}
