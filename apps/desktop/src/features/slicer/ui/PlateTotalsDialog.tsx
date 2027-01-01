import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { t } from "@/i18n";
import { formatDuration, formatGrams, formatMoney } from "@/lib/format";
import { plateTitle } from "../plateNames";
import { openQuote } from "../../quote/quoteModel";
import { errorMessage } from "../errors";
import { projectTotals, type PlateTotal } from "../plateTotals";
import { useSlicer } from "../SlicerContext";
import { saveWithToast } from "./saveWithToast";
import { useShell } from "./ShellContext";

const COLUMNS = "grid grid-cols-[minmax(0,1.3fr)_repeat(3,minmax(0,1fr))] gap-3";

/** What the whole project spends: one line per plate, the sum, and a way to take all the files out. */
export function PlateTotalsDialog({ onClose }: { onClose: () => void }) {
  const { state, dispatch, actions } = useSlicer();
  const { sliceAll } = useShell();
  const totals = projectTotals(state);
  const { rows, ready, complete } = totals;
  const slicing = rows.some((r) => r.status === "slicing");
  const used = totals.gramsPerSlot.flatMap((grams, slot) => (grams > 0 ? [{ grams, slot }] : []));

  const openPlate = (plate: number) => {
    dispatch({ type: "selectPlate", index: plate });
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[min(720px,88vh)] w-[min(600px,94vw)]">
        <DialogHeader>
          <DialogTitle>{t.plates.total.title}</DialogTitle>
          <DialogDescription>{complete ? t.plates.total.hint(rows.length) : t.plates.total.partial(ready, rows.length)}</DialogDescription>
        </DialogHeader>

        <dl className="mx-6 mb-3 grid shrink-0 grid-cols-3 gap-3 rounded-2xl bg-foreground/[0.05] px-4 py-3.5">
          <Figure label={t.slice.filament} value={formatGrams(totals.grams)} />
          <Figure label={t.slice.time} value={ready > 0 ? formatDuration(totals.seconds) : "—"} />
          <Figure label={t.plates.total.cost} value={formatMoney(totals.cost)} />
        </dl>

        <DialogBody>
          <ul>
            {rows.map((row) => (
              <li key={row.plate} className="border-b border-border/60 last:border-0">
                <button
                  type="button"
                  disabled={slicing}
                  onClick={() => openPlate(row.plate)}
                  className="w-full rounded-lg px-2 py-2.5 text-left text-sm outline-none transition-colors duration-150 hover:bg-foreground/[0.05] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:hover:bg-transparent"
                >
                  <PlateLine row={row} />
                  {row.left > 0 && <span className="mt-0.5 block text-xs text-warning">{t.slice.leftOut(row.left)}</span>}
                </button>
              </li>
            ))}
          </ul>
          {used.length > 1 && (
            <section className="mt-4 px-2 pb-1">
              <h3 className="mb-1.5 text-xs text-muted-foreground">{t.plates.total.perFilament}</h3>
              <ul className="space-y-1">
                {used.map(({ slot, grams }) => (
                  <li key={slot} className="flex items-center gap-2 text-sm">
                    <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full ring-1 ring-foreground/15" style={{ background: state.slots[slot]?.color }} />
                    <span className="min-w-0 flex-1 truncate">{state.slots[slot]?.filament.replace(/ @.*$/, "") ?? t.slice.perSlot(slot + 1)}</span>
                    <span className="tabular-nums">{formatGrams(grams)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </DialogBody>

        <DialogFooter>
          {!complete && (
            <Button
              variant="ghost"
              disabled={slicing}
              onClick={() => {
                onClose();
                sliceAll();
              }}
            >
              {t.plates.total.sliceRest}
            </Button>
          )}
          <Button
            variant="ghost"
            disabled={ready === 0 || slicing}
            onClick={() => {
              onClose();
              openQuote();
            }}
          >
            {t.quote.open}
          </Button>
          <Button disabled={ready === 0 || slicing} onClick={() => void saveWithToast(actions.saveAllGcode, t.plates.exportedAll)}>
            {t.plates.exportAll}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PlateLine({ row }: { row: PlateTotal }) {
  const { state } = useSlicer();
  const name = <span className="truncate font-medium">{plateTitle(state.plateNames, row.plate)}</span>;
  if (row.status === "ready") {
    return (
      <span className={COLUMNS}>
        {name}
        <span className="text-right tabular-nums">{formatGrams(row.grams)}</span>
        <span className="text-right tabular-nums">{formatDuration(row.seconds)}</span>
        <span className="text-right tabular-nums">{formatMoney(row.cost)}</span>
      </span>
    );
  }
  return (
    <span className="flex items-baseline justify-between gap-3">
      <span className="shrink-0">{name}</span>
      {row.status === "slicing" ? (
        <InlineLoader size="sm" label={t.slice.slicing} />
      ) : row.status === "failed" ? (
        <span className="text-right text-destructive">{row.error ? errorMessage(row.error) : t.slice.failed}</span>
      ) : (
        <span className="text-right text-muted-foreground">{row.status === "stale" ? t.plates.total.stale : t.plates.total.waiting}</span>
      )}
    </span>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-xs text-muted-foreground">{label}</dt>
      <dd className="font-display text-lg font-semibold tracking-tight tabular-nums">{value}</dd>
    </div>
  );
}
