import { invoke } from "@tauri-apps/api/core";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { t } from "@/i18n/pt-BR";
import { inDesktopApp } from "@/lib/tauri";
import { asAppError } from "../slicer/api";
import { errorMessage } from "../slicer/errors";

export interface AccountStatus {
  /** False in builds without an account server. */
  available: boolean;
  signedIn: boolean;
  /** Public name; null until the person picks one. */
  username: string | null;
  role: "user" | "support" | "admin";
}

export type BrixellState =
  | { kind: "off" }
  | { kind: "checking" }
  | { kind: "signedOut"; waiting: boolean; error: string | null }
  /** The server did not answer, so we don't know who is signed in. */
  | { kind: "unreachable"; error: string }
  | { kind: "signedIn"; username: string | null; staff: boolean };

interface BrixellAccount {
  account: BrixellState;
  /** Opens the browser and waits; true once signed in. */
  signIn: () => Promise<boolean>;
  cancelSignIn: () => void;
  signOut: () => Promise<void>;
  /** Throws the AppError when the name is refused. */
  setUsername: (name: string) => Promise<void>;
  deleteAccount: () => Promise<void>;
  refresh: () => Promise<void>;
}

const SIGNED_OUT = { kind: "signedOut", waiting: false, error: null } as const;
const nothing = async () => {};

const Context = createContext<BrixellAccount>({
  account: { kind: "off" },
  signIn: async () => false,
  cancelSignIn: () => {},
  signOut: nothing,
  setUsername: nothing,
  deleteAccount: nothing,
  refresh: nothing,
});

function fromStatus(s: AccountStatus | null | undefined): BrixellState {
  if (!s?.available) return { kind: "off" };
  return s.signedIn ? { kind: "signedIn", username: s.username, staff: s.role !== "user" } : SIGNED_OUT;
}

/** The person's Brixell account. Tokens stay in Rust and the system keychain. */
export function BrixellAccountProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<BrixellState>(inDesktopApp() ? { kind: "checking" } : { kind: "off" });

  const refresh = useCallback(async () => {
    if (!inDesktopApp()) return;
    try {
      setAccount(fromStatus(await invoke<AccountStatus>("account_status")));
    } catch (e) {
      setAccount({ kind: "unreachable", error: errorMessage(asAppError(e)) });
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the answer arrives from Rust, after an await
    void refresh();
  }, [refresh]);

  const signIn = useCallback(async () => {
    setAccount({ kind: "signedOut", waiting: true, error: null });
    try {
      const next = fromStatus(await invoke<AccountStatus>("account_sign_in", { done: t.accounts.brixellLoginDone }));
      setAccount(next);
      return next.kind === "signedIn";
    } catch (e) {
      const error = asAppError(e);
      setAccount({ kind: "signedOut", waiting: false, error: error.code === "accountLoginCancelled" ? null : errorMessage(error) });
      return false;
    }
  }, []);

  const cancelSignIn = useCallback(() => void invoke("account_cancel_sign_in"), []);

  const signOut = useCallback(async () => {
    try {
      await invoke("account_sign_out");
      setAccount(SIGNED_OUT);
    } catch (e) {
      setAccount({ ...SIGNED_OUT, error: errorMessage(asAppError(e)) });
    }
  }, []);

  const setUsername = useCallback(async (name: string) => {
    setAccount(fromStatus(await invoke<AccountStatus>("account_set_username", { name })));
  }, []);

  const deleteAccount = useCallback(async () => {
    await invoke("account_delete");
    setAccount(SIGNED_OUT);
  }, []);

  const value = useMemo(
    () => ({ account, signIn, cancelSignIn, signOut, setUsername, deleteAccount, refresh }),
    [account, signIn, cancelSignIn, signOut, setUsername, deleteAccount, refresh],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useBrixellAccount(): BrixellAccount {
  return useContext(Context);
}
