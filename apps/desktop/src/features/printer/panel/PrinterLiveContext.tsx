import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { t } from "@/i18n/pt-BR";
import { inDesktopApp } from "@/lib/tauri";
import { asAppError } from "../../slicer/api";
import { cloudApi, LAST_PRINTER_KEY, type CloudPrinter, type CloudUser, type JobControl, type LiveStatus, type PrinterAction, type Stage } from "../cloudApi";
import { errorText } from "../SendToPrinterDialog";
import { diffEvents, isRunning, pushSample, sampleOf, type PrinterEvent, type TempSample } from "./live";

export type Auth = "unavailable" | "checking" | "signedOut" | "waiting" | "ready";

export interface PrinterLive {
  auth: Auth;
  user: CloudUser | null;
  printers: CloudPrinter[] | null;
  printerId: number | null;
  status: LiveStatus | null;
  /** When the last reading arrived (ms). */
  updatedAt: number | null;
  error: string | null;
  samples: TempSample[];
  events: PrinterEvent[];
  /** When each step of the current job was first seen (ms). */
  seen: Partial<Record<Stage, number>>;
  /** Orders on their way, by key. */
  pending: Record<string, boolean>;
  signIn: () => void;
  signOut: () => void;
  selectPrinter: (id: number) => void;
  refresh: () => void;
  /** Sends one order; `key` marks the button as busy meanwhile. */
  act: (key: string, action: PrinterAction, done?: string) => Promise<boolean>;
  control: (c: JobControl) => Promise<boolean>;
  /** The panel is on screen: read more often and keep toasts for elsewhere. */
  setWatching: (on: boolean) => void;
}

const MAX_EVENTS = 120;

/** How long to wait before the next reading. */
export function pollDelay(watching: boolean, running: boolean, hidden: boolean): number {
  const base = watching ? (running ? 4_000 : 12_000) : running ? 15_000 : 60_000;
  return hidden ? base * 2 : base;
}

export const PrinterLiveContext = createContext<PrinterLive | null>(null);

export function usePrinterLive(): PrinterLive {
  const v = useContext(PrinterLiveContext);
  if (!v) throw new Error("usePrinterLive outside PrinterLiveProvider");
  return v;
}

/** Follows the chosen printer for the whole app, so nothing is missed while
 *  another tab is open; important moments become toasts then. */
export function PrinterLiveProvider({ children }: { children: ReactNode }) {
  const desktop = inDesktopApp();
  const [auth, setAuth] = useState<Auth>(desktop ? "checking" : "unavailable");
  const [user, setUser] = useState<CloudUser | null>(null);
  const [printers, setPrinters] = useState<CloudPrinter[] | null>(null);
  const [printerId, setPrinterId] = useState<number | null>(null);
  const [status, setStatus] = useState<LiveStatus | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [samples, setSamples] = useState<TempSample[]>([]);
  const [events, setEvents] = useState<PrinterEvent[]>([]);
  const [seen, setSeen] = useState<Partial<Record<Stage, number>>>({});
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [tick, setTick] = useState(0);
  const watching = useRef(false);
  const last = useRef<LiveStatus | null>(null);
  const seenJob = useRef<number | null>(null);

  const fail = useCallback((e: unknown) => {
    const err = asAppError(e);
    if (err.code === "cloudExpired" || err.code === "cloudNoToken") {
      setAuth("signedOut");
      setStatus(null);
      return;
    }
    setError(errorText(err));
  }, []);

  const check = useCallback(() => {
    if (!desktop) return;
    void cloudApi.status().then(
      (s) => {
        setUser(s.user);
        setAuth(s.signedIn ? "ready" : "signedOut");
      },
      (e: unknown) => {
        setError(errorText(asAppError(e)));
        setAuth("signedOut");
      },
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
        else setError(t.printer.errors.cloudKeychain);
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

  // Printers of the account, once signed in.
  useEffect(() => {
    if (auth !== "ready") return;
    void cloudApi.printers().then((list) => {
      setPrinters(list);
      const saved = Number(localStorage.getItem(LAST_PRINTER_KEY));
      const pick = list.find((p) => p.id === saved) ?? list.find((p) => p.busy) ?? list.find((p) => p.online) ?? list[0];
      setPrinterId((cur) => cur ?? pick?.id ?? null);
    }, fail);
  }, [auth, fail]);

  const read = useCallback(
    async (id: number) => {
      try {
        const next = await cloudApi.live(id);
        const now = Date.now();
        const prev = last.current && last.current.printer.id === id ? last.current : null;
        last.current = next;
        setStatus(next);
        setUpdatedAt(now);
        setError(null);
        setSamples((list) => pushSample(prev ? list : [], sampleOf(next, now)));
        const job = next.job;
        if (job) {
          if (seenJob.current !== job.projectId) {
            seenJob.current = job.projectId;
            setSeen({ [job.stage]: now });
          } else {
            setSeen((s) => (s[job.stage] === undefined ? { ...s, [job.stage]: now } : s));
          }
        }
        const fresh = diffEvents(prev, next, now);
        if (fresh.length > 0) {
          setEvents((list) => [...fresh.reverse(), ...list].slice(0, MAX_EVENTS));
          if (!watching.current) {
            for (const ev of fresh.filter((e) => e.important)) {
              toast(next.printer.name, { description: ev.text, duration: 8000 });
            }
          }
        }
      } catch (e) {
        fail(e);
      }
    },
    [fail],
  );

  // Reading loop: faster while a job runs and the panel is open.
  useEffect(() => {
    if (auth !== "ready" || printerId === null) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => {
      await read(printerId);
      if (!alive) return;
      const delay = pollDelay(watching.current, isRunning(last.current?.job), document.hidden);
      timer = setTimeout(() => void loop(), delay);
    };
    void loop();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [auth, printerId, read, tick]);

  const selectPrinter = useCallback((id: number) => {
    localStorage.setItem(LAST_PRINTER_KEY, String(id));
    last.current = null;
    seenJob.current = null;
    setStatus(null);
    setSamples([]);
    setSeen({});
    setPrinterId(id);
  }, []);

  const refresh = useCallback(() => setTick((n) => n + 1), []);

  const signIn = useCallback(() => {
    setError(null);
    setAuth("waiting");
    void cloudApi.login().catch((e: unknown) => {
      setError(errorText(asAppError(e)));
      setAuth("signedOut");
    });
  }, []);

  const signOut = useCallback(() => {
    void cloudApi.logout().finally(() => {
      setAuth("signedOut");
      setStatus(null);
      setPrinters(null);
      setPrinterId(null);
      last.current = null;
    });
  }, []);

  const mark = (key: string, on: boolean) => setPending((p) => ({ ...p, [key]: on }));

  const act = useCallback(
    async (key: string, action: PrinterAction, done?: string) => {
      if (printerId === null) return false;
      mark(key, true);
      try {
        await cloudApi.action(printerId, action);
        if (done) toast.success(done);
        // The printer takes a moment to report the change.
        setTimeout(refresh, 1500);
        return true;
      } catch (e) {
        const err = asAppError(e);
        if (err.code === "cloudExpired" || err.code === "cloudNoToken") fail(e);
        else toast.error(errorText(err));
        return false;
      } finally {
        mark(key, false);
      }
    },
    [printerId, fail, refresh],
  );

  const control = useCallback(
    async (c: JobControl) => {
      const job = last.current?.job;
      if (printerId === null || !job) return false;
      mark(c, true);
      try {
        await cloudApi.control(printerId, job.projectId, c);
        setTimeout(refresh, 1500);
        return true;
      } catch (e) {
        toast.error(errorText(asAppError(e)));
        return false;
      } finally {
        mark(c, false);
      }
    },
    [printerId, refresh],
  );

  const setWatching = useCallback(
    (on: boolean) => {
      const was = watching.current;
      watching.current = on;
      // Opening the panel reads at once instead of waiting for the slow timer.
      if (on && !was) refresh();
    },
    [refresh],
  );

  const value = useMemo<PrinterLive>(
    () => ({
      auth,
      user,
      printers,
      printerId,
      status,
      updatedAt,
      error,
      samples,
      events,
      seen,
      pending,
      signIn,
      signOut,
      selectPrinter,
      refresh,
      act,
      control,
      setWatching,
    }),
    [auth, user, printers, printerId, status, updatedAt, error, samples, events, seen, pending, signIn, signOut, selectPrinter, refresh, act, control, setWatching],
  );

  return <PrinterLiveContext.Provider value={value}>{children}</PrinterLiveContext.Provider>;
}
