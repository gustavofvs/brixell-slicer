import { t } from "../../../i18n/pt-BR";
import { formatMm, formatNumber } from "../../../lib/format";
import { checkFit, type Placement } from "../geometry";
import { useSlicer } from "../SlicerContext";
import type { PlateObject } from "../state";
import type { MeshReport } from "../types";
import { NumberField } from "./NumberField";

const AXES = ["X", "Y", "Z"] as const;

export function ObjectPanel() {
  const { state, dispatch } = useSlicer();
  const bed = state.setup?.machine.bedSize ?? [0, 0];
  const maxHeight = state.setup?.machine.maxHeight ?? 0;
  const selected = state.objects.find((o) => o.id === state.selectedId) ?? null;

  return (
    <section aria-labelledby="objects-title" className="flex flex-col gap-3">
      <h2 id="objects-title" className="text-xs font-semibold tracking-wide text-muted uppercase">
        {t.slicer.objects}
      </h2>
      {state.objects.length === 0 ? (
        <p className="text-sm text-muted">{t.slicer.noObjects}</p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {state.objects.map((o) => {
            const problem = checkFit(o.placement, o.footprint, bed, maxHeight);
            return (
              <li key={o.id}>
                <button
                  type="button"
                  aria-pressed={o.id === state.selectedId}
                  onClick={() => dispatch({ type: "select", id: o.id })}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-sunken aria-pressed:bg-accent/12"
                >
                  <span
                    aria-hidden="true"
                    className="size-2.5 shrink-0 rounded-full border border-black/10"
                    style={{ background: state.slots[o.filament - 1]?.color }}
                  />
                  <span className="min-w-0 flex-1 truncate">{o.name}</span>
                  {problem && (
                    <span className="shrink-0 rounded bg-red-500/15 px-1.5 text-xs text-red-600 dark:text-red-400">
                      {problem === "outsideBed" ? t.slicer.outsideBed : t.slicer.tooTall}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {selected ? (
        <Inspector object={selected} />
      ) : (
        state.objects.length > 0 && <p className="text-xs text-muted">{t.slicer.selectHint}</p>
      )}
    </section>
  );
}

function Inspector({ object }: { object: PlateObject }) {
  const { state, dispatch, actions } = useSlicer();
  const { placement, footprint: fp } = object;
  const bed = state.setup?.machine.bedSize ?? [0, 0];
  const set = (patch: Partial<Placement>) => actions.place(object.id, { ...placement, ...patch });
  const rotate = (axis: number, by: number) => {
    const rotation = [...placement.rotation] as Placement["rotation"];
    rotation[axis] = ((((rotation[axis] ?? 0) + by) % 360) + 360) % 360;
    set({ rotation });
  };

  return (
    <div className="flex flex-col gap-4 border-t border-border pt-3">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t.slicer.position}</legend>
        <div className="grid grid-cols-2 gap-2">
          <NumberField label="X" unit="mm" digits={1} value={placement.x} onCommit={(x) => set({ x })} />
          <NumberField label="Y" unit="mm" digits={1} value={placement.y} onCommit={(y) => set({ y })} />
        </div>
        <button type="button" className="btn self-start" onClick={() => set({ x: bed[0] / 2, y: bed[1] / 2 })}>
          {t.slicer.center}
        </button>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t.slicer.rotation}</legend>
        <div className="grid grid-cols-3 gap-2">
          {AXES.map((axis, i) => (
            <div key={axis} className="flex flex-col gap-1">
              <NumberField
                label={axis}
                unit="°"
                digits={1}
                value={placement.rotation[i]!}
                onCommit={(v) => {
                  const rotation = [...placement.rotation] as Placement["rotation"];
                  rotation[i] = v;
                  set({ rotation });
                }}
              />
              <button
                type="button"
                className="btn h-7 justify-center px-1 text-xs"
                aria-label={t.slicer.rotate90(axis)}
                onClick={() => rotate(i, 90)}
              >
                +90°
              </button>
            </div>
          ))}
        </div>
        <button type="button" className="btn self-start" onClick={() => set({ rotation: [0, 0, 0] })}>
          {t.slicer.resetRotation}
        </button>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t.slicer.scale}</legend>
        <NumberField
          label="%"
          unit="%"
          digits={1}
          min={1}
          max={2000}
          value={placement.scale * 100}
          onCommit={(v) => set({ scale: v / 100 })}
        />
        <dl className="grid grid-cols-3 gap-2 text-xs">
          <Measure label={t.slicer.width} value={fp.maxX - fp.minX} />
          <Measure label={t.slicer.depth} value={fp.maxY - fp.minY} />
          <Measure label={t.slicer.height} value={fp.height} />
        </dl>
      </fieldset>

      <label className="flex flex-col gap-1 text-sm font-medium">
        {t.slicer.filamentSlot}
        <select
          className="h-8 rounded-md border border-border bg-surface px-2 text-sm font-normal"
          value={object.filament}
          onChange={(e) => dispatch({ type: "setObjectFilament", id: object.id, filament: Number(e.target.value) })}
        >
          {state.slots.map((slot, i) => (
            <option key={i} value={i + 1}>
              {t.slicer.slot(i + 1)} · {slot.filament}
            </option>
          ))}
        </select>
      </label>

      <MeshHealth report={object.report} />

      <div className="flex gap-2">
        <button type="button" className="btn" onClick={() => void actions.duplicate(object.id)}>
          {t.slicer.duplicate}
        </button>
        <button type="button" className="btn text-red-600 dark:text-red-400" onClick={() => actions.remove(object.id)}>
          {t.slicer.remove}
        </button>
      </div>
    </div>
  );
}

function Measure({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="tabular-nums">{formatMm(value)}</dd>
    </div>
  );
}

export function meshProblems(report: MeshReport): string[] {
  const problems: string[] = [];
  if (report.openEdges > 0) problems.push(t.slicer.meshOpen(report.openEdges));
  if (report.nonManifoldEdges > 0) problems.push(t.slicer.meshNonManifold(report.nonManifoldEdges));
  if (report.isInverted) problems.push(t.slicer.meshInverted);
  if (report.degenerateTriangles > 0) problems.push(t.slicer.meshDegenerate(report.degenerateTriangles));
  return problems;
}

function MeshHealth({ report }: { report: MeshReport }) {
  const problems = meshProblems(report);
  return (
    <div className="text-xs">
      <p className="text-muted">{t.slicer.triangles(formatNumber(report.triangleCount))}</p>
      {problems.length === 0 ? (
        <p className="mt-1 text-emerald-700 dark:text-emerald-400">{t.slicer.meshOk}</p>
      ) : (
        <div className="mt-1 rounded-md bg-amber-500/12 p-2">
          <p className="font-medium">{t.slicer.meshProblems}</p>
          <ul className="mt-1 list-disc pl-4">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
