import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { t } from "@/i18n";
import { isBambu } from "../printer/bambuApi";
import { SendToPrinterDialog } from "../printer/SendToPrinterDialog";
import { asAppError } from "../slicer/api";
import { useSlicer } from "../slicer/SlicerContext";
import { erpApi, erpNow, loadJobs, printJob, type ErpJob } from "./api";
import { prepare, type Prepared } from "./prepare";
import { printName, surelyNot } from "./rules";
import { missingIn, planOf, troubleText } from "./runner";

type Phase = { kind: "preparing" } | { kind: "ready"; prepared: Prepared } | { kind: "problem"; text: string };

/** Slices a job behind the screen and hands it to the same print window as any plate. */
export function PrintJobDialog({ job }: { job: ErpJob }) {
  const { dispatch } = useSlicer();
  const [phase, setPhase] = useState<Phase>({ kind: "preparing" });
  const [turn, setTurn] = useState(0);
  const printer = useErpPrinter(job);
  const order = useRef(job.dispatch);

  useEffect(() => {
    let alive = true;
    let held: Prepared | null = null;
    const problem = (text: string) => alive && setPhase({ kind: "problem", text });
    if (!printer) {
      problem(t.erp.notes.notShared);
      return;
    }
    // The ERP hears of it only when it goes to the printer: closing this window changes nothing there.
    prepare(order.current, printer, async () => undefined).then(
      (prepared) => {
        held = prepared;
        if (alive) setPhase({ kind: "ready", prepared });
        else prepared.release();
      },
      (e: unknown) => problem(troubleText(asAppError(e))),
    );
    return () => {
      alive = false;
      held?.release();
    };
  }, [printer, turn]);

  const close = () => printJob(null);
  const { job_id: id } = job.dispatch;

  if (phase.kind === "ready" && printer) {
    const { result, machine, materials, colors, nozzles, pauses, names, knownModels } = phase.prepared;
    const { summary } = result;
    // The color in the order, when the part has only one: the project may be drawn in another.
    const single = job.dispatch.filaments.length === 1 && summary.gramsPerFilament.filter((g) => g > 0).length === 1 ? job.dispatch.filaments[0]! : null;
    return (
      <SendToPrinterDialog
        open
        onOpenChange={(open) => !open && close()}
        gcode={result.gcodePath}
        gramsPerFilament={summary.gramsPerFilament}
        plateMaterials={materials}
        plateColors={colors.map((c, i) => (single && (summary.gramsPerFilament[i] ?? 0) > 0 ? single.color_hex : c))}
        plateNozzles={nozzles}
        printSeconds={summary.printSeconds}
        changes={summary.changes}
        fileLayers={summary.fileLayers}
        objectNames={names}
        stale={false}
        pauses={pauses}
        inAir={summary}
        machine={machine.name}
        model={machine.model}
        knownModels={knownModels}
        bambu={isBambu(printer.id)}
        onOpenWorkbench={() => dispatch({ type: "setView", view: "printer" })}
        order={{
          title: [job.dispatch.title, job.dispatch.label].filter(Boolean).join(" · "),
          name: printName(job.dispatch),
          printerId: printer.id,
          before: async (jobBefore) => {
            await erpApi.starting(id, jobBefore, planOf(job.dispatch, phase.prepared));
          },
          missing: (detail) => missingIn(job.dispatch, phase.prepared, detail),
          sent: () => void loadJobs().catch(() => undefined),
          failed: async (error) => {
            if (!surelyNot(error)) return false;
            await erpApi.notStarted(id).catch(() => undefined);
            return true;
          },
        }}
      />
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-w-md" closeLabel={t.printer.close}>
        <DialogHeader>
          <DialogTitle>{job.dispatch.title}</DialogTitle>
          <DialogDescription className={job.dispatch.label ? undefined : "sr-only"}>{job.dispatch.label ?? t.erp.job.print}</DialogDescription>
        </DialogHeader>
        <DialogBody className="pb-6">
          {phase.kind === "problem" ? (
            <p role="alert" className="text-sm text-pretty">
              {phase.text}
            </p>
          ) : (
            <InlineLoader size="md" label={t.erp.job.preparing} />
          )}
        </DialogBody>
        {phase.kind === "problem" && (
          <DialogFooter>
            <Button
              onClick={() => {
                setPhase({ kind: "preparing" });
                setTurn((n) => n + 1);
              }}
            >
              {t.community.retry}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Looked up once: a new reading of the store must not slice again. */
function useErpPrinter(job: ErpJob) {
  const [printer] = useState(() => erpNow().view?.printers.find((p) => p.key === job.dispatch.printer_id) ?? null);
  return printer;
}
