import { lazy, Suspense } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { closeDoctor, useVisit } from "./doctorModel";

const Doctor = lazy(() => import("./Doctor"));

/** What went wrong with a print and what to do about it, one fix at a time. */
export function DoctorHost() {
  const visit = useVisit();
  return (
    <Dialog open={visit !== null} onOpenChange={(o) => !o && closeDoctor()}>
      <DialogContent className="h-[min(620px,calc(100dvh-3rem))] w-[min(1040px,94vw)]">
        <Suspense fallback={null}>{visit && <Doctor key={visit.id} visit={visit} />}</Suspense>
      </DialogContent>
    </Dialog>
  );
}
