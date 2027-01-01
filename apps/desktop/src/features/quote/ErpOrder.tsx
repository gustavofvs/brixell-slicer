import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { t } from "@/i18n";
import { useCurrency } from "@/lib/currency";
import { erpApi, useErp } from "../erp/api";
import { asAppError } from "../slicer/api";
import { errorMessage } from "../slicer/errors";
import { useSlicer } from "../slicer/SlicerContext";
import { orderOf, printsOne, projectOf } from "./order";
import type { Batch } from "./quoteModel";

/** The buyer said yes: the quote becomes an order. Only for who uses an ERP. */
export function ErpOrder({ batch, name, colors, quantity, price, days }: { batch: Batch; name: string; colors: string; quantity: number; price: number; days: number }) {
  const { view } = useErp();
  const { state } = useSlicer();
  const { currency } = useCurrency();
  const hint = useId();
  const [buyer, setBuyer] = useState("");
  const [sending, setSending] = useState(false);
  const [number, setNumber] = useState<string | null>(null);
  // An answer may get lost: asking again for the same order must not make two.
  const asked = useRef<{ id: string; what: string } | null>(null);
  const q = t.quote.erp;
  if (!view?.on || !view.company) return null;

  const send = async () => {
    const quote = orderOf(batch, { name, colors, buyer, quantity, price, days, currency });
    const what = JSON.stringify(quote);
    if (asked.current?.what !== what) asked.current = { id: crypto.randomUUID(), what };
    setSending(true);
    try {
      const made = await erpApi.orderQuote(asked.current.id, quote, projectOf(state, batch));
      asked.current = null;
      setNumber(made.number);
      if (made.projectError) toast.warning(q.withoutProject(errorMessage(made.projectError)));
    } catch (err) {
      toast.error(errorMessage(asAppError(err)));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-sm font-medium">{q.title}</h3>
      {number === null ? (
        <>
          <div className="flex items-end gap-3">
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground">
              {q.buyer}
              <Input value={buyer} maxLength={80} disabled={sending} onChange={(e) => setBuyer(e.target.value)} />
            </label>
            <Button variant="secondary" aria-describedby={hint} disabled={sending || !name.trim()} onClick={() => void send()}>
              {sending ? q.creating : q.create}
            </Button>
          </div>
          <p id={hint} className="text-sm text-pretty text-muted-foreground">
            {q.waits(view.company.name)} {printsOne(batch) ? q.project : q.noProject}
          </p>
        </>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <p role="status" className="min-w-0 text-sm text-pretty">
            {q.created(number)}
          </p>
          <Button variant="ghost" onClick={() => setNumber(null)}>
            {q.another}
          </Button>
        </div>
      )}
    </div>
  );
}
