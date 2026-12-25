import { X } from "@/components/icons";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { useHelp } from "@/lib/helpPrefs";
import { cn } from "@/lib/utils";
import { useGuideRequest } from "../slicer/guide/ask";
import { BrixFace } from "../slicer/ui/Brix";
import { useLessonPhase } from "../welcome/lesson";
import { openCalibration, useCalibrationRequest } from "../slicer/calibrationRuns";
import { AnswerPrint } from "./AnswerPrint";
import { useBrixellAccount } from "../accounts/BrixellAccount";
import { useSendUses } from "../community/counting";
import { notPrintedYet, printToAsk, putOff, usePrints, type PrintRecord } from "./prints";
import { usePrintFollower } from "./usePrintFollower";

/** Follows the prints Brix configured and asks about each one when it is over. `belowTools` leaves the plate's toolbar in reach. */
export function HowItWent({ belowTools = false }: { belowTools?: boolean }) {
  const learn = useHelp("learn");
  const mascot = useHelp("mascot");
  const prints = usePrints();
  // One conversation with Brix at a time.
  const guiding = useGuideRequest() !== null;
  const calibrating = useCalibrationRequest() !== null;
  const asking = guiding || calibrating;
  const teaching = useLessonPhase() !== "closed";
  const [now, setNow] = useState(Date.now);
  // Answered, with one more thing to say about it.
  const [held, setHeld] = useState<PrintRecord | null>(null);
  usePrintFollower(learn);
  useSendUses(useBrixellAccount().account.kind === "signedIn");
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // A print that ended after the last tick is due at once.
  const due = learn && !asking && !teaching ? printToAsk(prints, Math.max(now, ...prints.map((r) => r.endedAt ?? 0))) : null;
  const record = held ?? due;
  const close = (r: PrintRecord) => (held ? setHeld(null) : putOff(r.id));
  return (
    <AnimatePresence>
      {record && (
        <motion.section
          key={record.id}
          aria-label={t.learn.region}
          initial={{ opacity: 0, y: -8, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -6, transition: { duration: 0.12 } }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          onKeyDown={(e) => {
            // The publish window is a child of this card, but closes by itself.
            if (e.key !== "Escape" || !e.currentTarget.contains(e.target as Node)) return;
            e.stopPropagation();
            close(record);
          }}
          className={cn("glass-dense absolute inset-x-0 z-30 mx-auto flex w-[min(500px,calc(100%-2rem))] gap-3 rounded-3xl p-4", belowTools ? "top-27" : "top-4")}
        >
          {mascot && <BrixFace size={44} />}
          <div className="min-w-0 flex-1">
            {record.calibration ? (
              <TestOver record={record} run={record.calibration} />
            ) : (
              <AnswerPrint
                record={record}
                onHold={() => setHeld(record)}
                onDone={() => {
                  setHeld(null);
                  setNow(Date.now());
                }}
              />
            )}
          </div>
          <button
            type="button"
            aria-label={t.learn.later}
            title={t.learn.later}
            onClick={() => close(record)}
            className="absolute top-3 right-3 flex size-7 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <X className="size-4" />
          </button>
        </motion.section>
      )}
    </AnimatePresence>
  );
}

/** A calibration test came off the printer: the question is another one. */
function TestOver({ record, run }: { record: PrintRecord; run: string }) {
  const c = t.calibration;
  return (
    <div>
      <h2 className="min-h-7 pr-8 text-base font-semibold">{record.state === "cancelled" ? c.over.stopped : c.over.title}</h2>
      <p className="text-sm text-pretty text-muted-foreground">{c.over.text}</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => openCalibration({ run })}>
          {c.pick}
        </Button>
        {record.printerId === null && (
          <Button size="sm" variant="ghost" onClick={() => notPrintedYet(record.id)}>
            {c.notYet}
          </Button>
        )}
      </div>
    </div>
  );
}
