import { lazy, Suspense } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { closeQuote, useQuoteOpen } from "./quoteModel";

const Quote = lazy(() => import("./Quote"));

/** A price, a deadline and a picture to send to whoever asked "how much?". */
export function QuoteHost() {
  const open = useQuoteOpen();
  return (
    // Around the window, not inside: it shows up once, already at its size.
    <Suspense fallback={null}>
      <Dialog open={open} onOpenChange={(o) => !o && closeQuote()}>
        <DialogContent className="h-[min(760px,calc(100dvh-3rem))] w-[min(1060px,94vw)] has-data-short:h-auto has-data-short:w-[min(600px,94vw)]">
          {open && <Quote />}
        </DialogContent>
      </Dialog>
    </Suspense>
  );
}
