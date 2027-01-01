import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { t } from "@/i18n";
import type { PrinterDetail } from "../printer/cloudApi";
import { BedCheckDialog } from "../printer/workbench/BedCheckDialog";
import type { BedStatus } from "../printer/workbench/bedApi";
import { useSlicer } from "../slicer/SlicerContext";
import { erpApi, useErp } from "./api";
import { PrintJobDialog } from "./PrintJobDialog";
import { approvalNow, isWaiting } from "./rules";
import { ErpRunner } from "./runner";

/** A camera that does not answer must not hold the printer. */
const BED_MS = 5 * 60_000;

interface Look {
  printer: PrinterDetail;
  answer: (bed: BedStatus) => void;
}

/** What works while an ERP is connected, whatever is on screen. */
export function ErpWorker() {
  const { jobs, printing } = useErp();
  const { dispatch } = useSlicer();
  const [look, setLook] = useState<Look | null>(null);

  useEffect(() => {
    const runner = new ErpRunner({
      checkBed: (printer) =>
        new Promise<BedStatus>((resolve) => {
          const answer = (bed: BedStatus) => {
            clearTimeout(timer);
            setLook(null);
            resolve(bed);
          };
          const timer = setTimeout(() => answer("uncertain"), BED_MS);
          setLook({ printer, answer });
        }),
    });
    const stop = runner.start();
    const unlisten = erpApi.onCommand((c) => void runner.command(c));
    return () => {
      stop();
      void unlisten.then((end) => end());
    };
  }, []);

  // Says it once for each job that waits for a person, but not for the ones from before the app opened.
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    const fresh = known.current ? jobs.filter((j) => !known.current!.has(j.dispatch.job_id)) : [];
    known.current = new Set(jobs.map((j) => j.dispatch.job_id));
    for (const job of fresh) {
      if (!isWaiting(job) || approvalNow(job, Date.now()) !== "ask") continue;
      toast(t.erp.arrived(job.dispatch.title), { action: { label: t.erp.see, onClick: () => dispatch({ type: "setView", view: "jobs" }) } });
    }
  }, [jobs, dispatch]);

  const job = printing ? jobs.find((j) => j.dispatch.job_id === printing) : undefined;
  return (
    <>
      {job && <PrintJobDialog key={job.dispatch.job_id} job={job} />}
      {look && (
        <BedCheckDialog
          printer={look.printer}
          onReport={(r) => r.status !== "clear" && look.answer(r.status)}
          onApproved={(by) => look.answer(by === "camera" ? "clear" : "uncertain")}
          onClose={() => look.answer("uncertain")}
        />
      )}
    </>
  );
}
