import { useEffect, useState } from "react";
import { inDesktopApp } from "@/lib/tauri";
import { cloudApi, pickPrinter, type CloudJob, type PrinterDetail } from "./cloudApi";
import { settleJob, trackPrep, type PrepView } from "./prepStages";
import { loadSpoolInventory, type SpoolInventory } from "./workbench/filamentTracker";
import { loadLubrication, lubricationStatus } from "./workbench/lubrication";

export interface PrinterGlance {
  signedIn: boolean;
  detail: PrinterDetail | null;
  job: CloudJob | null;
  prep: PrepView | null;
  spools: SpoolInventory;
  /** Time to lubricate, and not put off by the user. */
  lubricationDue: boolean;
}

const EMPTY: PrinterGlance = { signedIn: false, detail: null, job: null, prep: null, spools: {}, lubricationDue: false };

/** The account is connected but the cloud did not answer: not the same as "connect your account". */
class SignedInReadError extends Error {}

async function readGlance(): Promise<PrinterGlance> {
  const status = await cloudApi.status();
  if (!status.signedIn) return EMPTY;
  try {
    const pick = pickPrinter(await cloudApi.printers());
    if (!pick) return { ...EMPTY, signedIn: true };
    const [detail, raw] = await Promise.all([cloudApi.printerDetail(pick.id), cloudApi.job(pick.id)]);
    const now = Date.now();
    const job = settleJob(raw, detail);
    const lubrication = lubricationStatus(detail.printer.model, detail.device, loadLubrication(pick.id), now);
    return {
      signedIn: true,
      detail,
      job,
      prep: trackPrep(job, detail, now),
      spools: loadSpoolInventory(pick.id),
      lubricationDue: lubrication?.notify ?? false,
    };
  } catch (cause) {
    throw new SignedInReadError("printer reading failed", { cause });
  }
}

/** The job, only while it is on the printer (a finished one is history, not status). */
export function runningJob(job: CloudJob | null | undefined): CloudJob | null {
  return job && (job.state === "printing" || job.state === "paused" || job.state === "preparing") ? job : null;
}

/**
 * A short look at the last used printer, for places outside the printer panel.
 * Reads once when `enabled`; with `everyMs` it reads again while the window is visible.
 */
export function usePrinterGlance(enabled: boolean, everyMs?: number): { glance: PrinterGlance | null; loading: boolean } {
  const [glance, setGlance] = useState<PrinterGlance | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!enabled || !inDesktopApp()) return;
    let alive = true;
    let reading = false;
    const read = async () => {
      if (reading) return;
      reading = true;
      try {
        const next = await readGlance();
        if (alive) setGlance(next);
      } catch (e) {
        // A failed refresh keeps the last reading; a failed first one has nothing to show yet.
        if (alive) setGlance((prev) => prev ?? { ...EMPTY, signedIn: e instanceof SignedInReadError });
      } finally {
        reading = false;
        if (alive) setLoading(false);
      }
    };
    const first = window.setTimeout(() => {
      setLoading(true);
      void read();
    }, 0);
    const timer = everyMs
      ? window.setInterval(() => {
          if (document.visibilityState === "visible") void read();
        }, everyMs)
      : undefined;
    return () => {
      alive = false;
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [enabled, everyMs]);

  return { glance, loading };
}
