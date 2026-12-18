import { motion } from "motion/react";
import { t } from "../../../i18n/pt-BR";
import { formatMm, formatNumber } from "../../../lib/format";
import type { Placement } from "../geometry";
import { useSlicer } from "../SlicerContext";
import type { PlateObject } from "../state";
import type { MeshReport } from "../types";
import { NumberField } from "./NumberField";

const AXES = ["X", "Y", "Z"] as const;

/** Exact numbers for the selected part, like Orca's gizmo panel. */
export function TransformPanel({ object }: { object: PlateObject }) {
  const { state, dispatch, actions } = useSlicer();
  const { placement: p, footprint: fp } = object;
  const bed = state.setup?.machine.bedSize ?? [0, 0];
  const set = (patch: Partial<Placement>) => actions.place(object.id, { ...p, ...patch });
  const rotate = (axis: number, by: number) => {
    const rotation = [...p.rotation] as Placement["rotation"];
    rotation[axis] = ((((rotation[axis] ?? 0) + by) % 360) + 360) % 360;
    set({ rotation });
  };

  return (
    <motion.aside
      initial={{ opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 16 }}
      transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
      aria-label={object.name}
      className="glass pointer-events-auto absolute top-3 right-3 z-20 flex max-h-[calc(100%-1.5rem)] w-64 flex-col gap-4 overflow-auto rounded-2xl p-3"
    >
      <p className="truncate font-semibold" title={object.name}>
        {object.name}
      </p>

      <fieldset className="flex flex-col gap-2">
        <legend className="section-title mb-1.5">{t.object.position}</legend>
        <div className="grid grid-cols-2 gap-2">
          <NumberField label="X" unit="mm" digits={1} value={p.x} onCommit={(x) => set({ x })} />
          <NumberField label="Y" unit="mm" digits={1} value={p.y} onCommit={(y) => set({ y })} />
        </div>
        <button type="button" className="btn h-7 self-start text-xs" onClick={() => set({ x: bed[0] / 2, y: bed[1] / 2 })}>
          {t.object.center}
        </button>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="section-title mb-1.5">{t.object.rotation}</legend>
        <div className="grid grid-cols-3 gap-1.5">
          {AXES.map((axis, i) => (
            <div key={axis} className="flex flex-col gap-1">
              <NumberField
                label={axis}
                unit="°"
                digits={1}
                value={p.rotation[i]!}
                onCommit={(v) => {
                  const rotation = [...p.rotation] as Placement["rotation"];
                  rotation[i] = v;
                  set({ rotation });
                }}
              />
              <button type="button" className="btn h-6 px-1 text-[11px]" aria-label={t.object.rotate90(axis)} onClick={() => rotate(i, 90)}>
                +90°
              </button>
            </div>
          ))}
        </div>
        <button type="button" className="btn h-7 self-start text-xs" onClick={() => set({ rotation: [0, 0, 0] })}>
          {t.object.resetRotation}
        </button>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="section-title mb-1.5">{t.object.scale}</legend>
        <NumberField label="%" unit="%" digits={1} min={1} max={2000} value={p.scale * 100} onCommit={(v) => set({ scale: v / 100 })} hideLabel />
        <dl className="flex flex-col gap-0.5 text-xs">
          <Measure label={t.object.width} value={fp.maxX - fp.minX} />
          <Measure label={t.object.depth} value={fp.maxY - fp.minY} />
          <Measure label={t.object.height} value={fp.height} />
        </dl>
      </fieldset>

      <label className="flex flex-col gap-1.5">
        <span className="section-title">{t.object.filament}</span>
        <div className="flex gap-1.5">
          {state.slots.map((slot, i) => (
            <button
              key={i}
              type="button"
              aria-label={`${t.sidebar.slot(i + 1)} · ${slot.filament}`}
              aria-pressed={object.filament === i + 1}
              onClick={() => dispatch({ type: "setObjectFilament", id: object.id, filament: i + 1 })}
              className="flex size-8 items-center justify-center rounded-full border-2 border-transparent text-[11px] font-semibold text-black/70 transition-transform active:scale-90 aria-pressed:border-white aria-pressed:shadow-[0_0_0_3px_var(--color-accent)]"
              style={{ background: slot.color }}
            >
              {i + 1}
            </button>
          ))}
        </div>
      </label>

      <MeshHealth report={object.report} />
    </motion.aside>
  );
}

function Measure({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex justify-between">
      <dt className="text-faint">{label}</dt>
      <dd className="tabular-nums">{formatMm(value)}</dd>
    </div>
  );
}

export function meshProblems(report: MeshReport): string[] {
  const problems: string[] = [];
  if (report.openEdges > 0) problems.push(t.object.meshOpen(report.openEdges));
  if (report.nonManifoldEdges > 0) problems.push(t.object.meshNonManifold(report.nonManifoldEdges));
  if (report.isInverted) problems.push(t.object.meshInverted);
  if (report.degenerateTriangles > 0) problems.push(t.object.meshDegenerate(report.degenerateTriangles));
  return problems;
}

function MeshHealth({ report }: { report: MeshReport }) {
  const problems = meshProblems(report);
  return (
    <div className="text-xs">
      <p className="text-faint">{t.object.triangles(formatNumber(report.triangleCount))}</p>
      {problems.length === 0 ? (
        <p className="mt-1 text-mint">{t.object.meshOk}</p>
      ) : (
        <div className="mt-1 rounded-lg bg-warn/12 p-2">
          <p className="font-medium text-warn">{t.object.meshProblems}</p>
          <ul className="mt-1 list-disc pl-4 text-muted">
            {problems.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
