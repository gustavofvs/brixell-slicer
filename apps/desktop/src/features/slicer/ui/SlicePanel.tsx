import { t } from "../../../i18n/pt-BR";
import { formatDuration, formatGrams, formatMoney, formatNumber } from "../../../lib/format";
import { errorMessage, SELF_EXPLAINING } from "../errors";
import { useSlicer } from "../SlicerContext";

/** The slice button and what came out of it: time, filament and real cost. */
export function SlicePanel() {
  const { state, dispatch, actions } = useSlicer();
  const { slice } = state;
  const canSlice = state.setup !== null && state.objects.length > 0;

  if (slice.status === "slicing") {
    return (
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="size-4 animate-spin rounded-full border-2 border-accent border-t-transparent motion-reduce:animate-none"
        />
        <p role="status" className="flex-1 text-sm">
          {t.slice.slicing}
        </p>
        <button type="button" className="btn" onClick={actions.cancelSlice}>
          {t.slice.cancel}
        </button>
      </div>
    );
  }

  const button = (label: string) => (
    <button
      type="button"
      className="btn btn-primary h-10 w-full justify-center text-base"
      disabled={!canSlice}
      onClick={() => void actions.slice()}
    >
      {label}
    </button>
  );

  if (slice.status === "done") {
    const { summary, cost, engine, gcodePath } = slice.result;
    const grams = summary.gramsPerFilament.reduce((a, b) => a + b, 0);
    return (
      <div className="flex flex-col gap-3">
        {slice.stale && (
          <div className="flex flex-col gap-2 rounded-md bg-amber-500/12 p-2 text-sm">
            <p>{t.slice.stale}</p>
            {button(t.slice.again)}
          </div>
        )}
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
          <Stat label={t.slice.time} value={formatDuration(summary.printSeconds)} big />
          <Stat label={t.slice.filament} value={formatGrams(grams)} big />
          <Stat label={t.slice.layers} value={formatNumber(summary.layerCount)} />
          {summary.gramsPerFilament.length > 1 && (
            <Stat label={t.slice.changes} value={formatNumber(summary.filamentChanges)} />
          )}
        </dl>
        {summary.gramsPerFilament.length > 1 && (
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
            {summary.gramsPerFilament.map((g, i) => (
              <li key={i} className="flex items-center gap-1">
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full"
                  style={{ background: state.slots[i]?.color }}
                />
                {t.slice.perSlot(i + 1)}: {formatGrams(g)}
              </li>
            ))}
          </ul>
        )}
        <div className="rounded-md border border-border p-3">
          <p className="text-sm font-medium">{t.slice.cost}</p>
          <dl className="mt-2 flex flex-col gap-1 text-sm">
            <CostLine label={t.slice.costFilament} value={cost.filament} />
            <CostLine label={t.slice.costEnergy} value={cost.energy} />
            <CostLine label={t.slice.costWear} value={cost.machineWear} />
            <CostLine label={t.slice.costFailures} value={cost.failures} />
            <div className="mt-1 flex justify-between border-t border-border pt-1 font-semibold">
              <dt>{t.slice.costTotal}</dt>
              <dd className="tabular-nums">{formatMoney(cost.total)}</dd>
            </div>
          </dl>
          <p className="mt-2 text-xs text-muted">{t.slice.costHint}</p>
        </div>
        {state.view === "prepare" && (
          <button type="button" className="btn justify-center" onClick={() => dispatch({ type: "setView", view: "preview" })}>
            {t.slice.viewLayers}
          </button>
        )}
        <p className="text-xs text-muted">
          {t.slice.engine(engine.name, engine.version)}
          <br />
          {t.slice.gcodePath}: <span className="font-mono break-all select-text">{gcodePath}</span>
        </p>
        {!slice.stale && button(t.slice.again)}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {slice.status === "error" && (
        <div role="alert" className="rounded-md bg-red-500/12 p-2 text-sm">
          <p>{errorMessage(slice.error)}</p>
          {!SELF_EXPLAINING.has(slice.error.code) && slice.error.detail && (
            <details className="mt-1 text-xs text-muted">
              <summary className="cursor-pointer">{t.slice.details}</summary>
              <pre className="mt-1 max-h-40 overflow-auto font-mono whitespace-pre-wrap select-text">
                {slice.error.detail}
              </pre>
            </details>
          )}
        </div>
      )}
      {button(t.slice.button)}
      {!canSlice && state.setup && <p className="text-center text-xs text-muted">{t.slice.empty}</p>}
    </div>
  );
}

function Stat({ label, value, big = false }: { label: string; value: string; big?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`tabular-nums ${big ? "text-lg font-semibold" : ""}`}>{value}</dd>
    </div>
  );
}

function CostLine({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex justify-between text-muted">
      <dt>{label}</dt>
      <dd className="tabular-nums">{formatMoney(value)}</dd>
    </div>
  );
}
