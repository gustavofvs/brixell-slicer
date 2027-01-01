import { lazy, Suspense } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { closeMaker, useMakerOpen } from "./makerModel";

const load = () => import("./Maker");
const Maker = lazy(load);

/** Reads the window ahead, when the mouse is already on its button. */
export const preloadMaker = () => void load();

/** "Make it now": a name becomes a piece ready to print. */
export function MakerHost() {
  const open = useMakerOpen();
  return (
    <Dialog open={open} onOpenChange={(o) => !o && closeMaker()}>
      <DialogContent className="h-[min(720px,calc(100dvh-3rem))] w-[min(1120px,94vw)]">
        <Suspense fallback={null}>{open && <Maker />}</Suspense>
      </DialogContent>
    </Dialog>
  );
}
