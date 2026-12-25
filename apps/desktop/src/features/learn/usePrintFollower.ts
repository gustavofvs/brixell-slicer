import { useEffect } from "react";
import { inDesktopApp } from "@/lib/tauri";
import { printerApi } from "../printer/printerApi";
import { noteJob, usePrints } from "./prints";

const EVERY_MS = 60_000;

/** Watches the printers with one of Brix's prints on them, also one sent before the app was closed. */
export function usePrintFollower(enabled: boolean) {
  const printers = usePrints()
    .filter((r) => r.state === "printing" && r.printerId !== null)
    .map((r) => r.printerId)
    .join();

  useEffect(() => {
    if (!enabled || printers === "" || !inDesktopApp()) return;
    let reading = false;
    const read = async () => {
      if (reading) return;
      reading = true;
      for (const id of printers.split(",").map(Number)) {
        // Offline or signed out: the job is still there the next time.
        await printerApi.job(id).then(
          (job) => noteJob(id, job),
          () => undefined,
        );
      }
      reading = false;
    };
    void read();
    const whenSeen = () => document.visibilityState === "visible" && void read();
    const timer = window.setInterval(whenSeen, EVERY_MS);
    document.addEventListener("visibilitychange", whenSeen);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", whenSeen);
    };
  }, [enabled, printers]);
}
