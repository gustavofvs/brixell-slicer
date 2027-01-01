import { Link, Unlink } from "@/components/icons";
import { motion } from "motion/react";
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { readableOn } from "@/lib/color";
import { formatMm, formatNumber } from "@/lib/format";
import { bedOf, fromPlateAngles, plateAngles, turnOnPlate, type Placement } from "../geometry";
import { setKeepRatio, useKeepRatio } from "../keepRatio";
import { useSlicer } from "../SlicerContext";
import type { PlateObject } from "../state";
import type { MeshReport } from "../types";
import { NumberField } from "./NumberField";
import { splitWithToast } from "./splitWithToast";

const AXES = ["X", "Y", "Z"] as const;
const AXIS_KEY = ["x", "y", "z"] as const;

/** Exact numbers for the selected part, like the gizmo panel in Orca and Anycubic Slicer Next. */
export function TransformPanel({ object }: { object: PlateObject }) {
  const { state, dispatch, actions } = useSlicer();
  const { placement: p, footprint: fp } = object;
  const bed = state.setup ? bedOf(state.setup.machine) : ([0, 0] as [number, number]);
  const set = (patch: Partial<Placement>) => actions.place(object.id, { ...p, ...patch });
  const keepRatio = useKeepRatio();
  const axes = p.axes ?? [1, 1, 1];
  const { min, max } = object.report.bounds;
  const base = [max.x - min.x, max.y - min.y, max.z - min.z];
  // Size along the part's own axes, as Orca shows it.
  const size = base.map((b, i) => b * p.scale * Math.abs(axes[i]!));
  const setSize = (i: number, mm: number) => {
    if (!(mm > 0) || !(base[i]! > 0)) return;
    if (keepRatio) {
      set({ scale: (p.scale * mm) / size[i]! });
    } else {
      const next = [...axes] as [number, number, number];
      next[i] = Math.sign(axes[i]!) * (mm / (base[i]! * p.scale));
      set({ axes: next });
    }
  };
  const mirror = (i: number) => {
    const next = [...axes] as [number, number, number];
    next[i] = -next[i]!;
    set({ axes: next });
  };
  const angles = plateAngles(p.rotation);
  const rotate = (axis: number, by: number) => {
    set({ rotation: turnOnPlate(p.rotation, axis, by).map((r) => (r + 360) % 360) as Placement["rotation"] });
  };

  return (
    <motion.aside
      initial={{ opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 12, transition: { duration: 0.12 } }}
      transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
      aria-label={object.name}
      className="glass pointer-events-auto absolute top-[4.25rem] right-3 z-20 flex max-h-[calc(100%-14rem)] w-64 flex-col overflow-hidden rounded-3xl"
    >
      <p className="shrink-0 truncate border-b border-border px-3.5 py-2.5 text-sm font-semibold" title={object.name}>
        {object.name}
      </p>
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-4 p-3.5">
          <Group title={t.object.position}>
            <div className="grid grid-cols-2 gap-2">
              <NumberField label="X" axis="x" unit="mm" digits={1} value={p.x} onCommit={(x) => set({ x })} />
              <NumberField label="Y" axis="y" unit="mm" digits={1} value={p.y} onCommit={(y) => set({ y })} />
            </div>
            <Button variant="outline" size="xs" className="self-start" onClick={() => set({ x: bed[0] / 2, y: bed[1] / 2 })}>
              {t.object.center}
            </Button>
          </Group>

          <Group title={t.object.rotation}>
            <div className="grid grid-cols-3 gap-1.5">
              {AXES.map((axis, i) => (
                <div key={axis} className="flex flex-col gap-1">
                  <NumberField
                    label={axis}
                    axis={AXIS_KEY[i]}
                    unit="°"
                    digits={1}
                    value={angles[i]!}
                    onCommit={(v) => {
                      const next = [...angles] as Placement["rotation"];
                      next[i] = v;
                      // A single angle stays as typed.
                      set({ rotation: next.filter((r) => r !== 0).length < 2 ? next : fromPlateAngles(next) });
                    }}
                  />
                  <Button variant="outline" size="xs" aria-label={t.object.rotate90(axis)} onClick={() => rotate(i, 90)}>
                    +90°
                  </Button>
                </div>
              ))}
            </div>
            <Button variant="outline" size="xs" className="self-start" onClick={() => set({ rotation: [0, 0, 0] })}>
              {t.object.resetRotation}
            </Button>
          </Group>

          <Group title={t.object.scale}>
            <NumberField
              label={t.object.scale}
              unit="%"
              digits={1}
              min={1}
              max={2000}
              value={p.scale * 100}
              onCommit={(v) => set({ scale: v / 100 })}
              hideLabel
            />
            <div className="flex items-end gap-1.5">
              <div className="grid flex-1 grid-cols-3 gap-1.5">
                {AXES.map((axis, i) => (
                  <NumberField key={axis} label={`${axis} mm`} axis={AXIS_KEY[i]} digits={1} min={0.1} max={5000} value={size[i]!} onCommit={(v) => setSize(i, v)} />
                ))}
              </div>
              <Hint label={t.object.keepRatioHint}>
                <Button
                  variant={keepRatio ? "secondary" : "ghost"}
                  size="icon-sm"
                  aria-label={t.object.keepRatio}
                  aria-pressed={keepRatio}
                  onClick={() => setKeepRatio(!keepRatio)}
                >
                  {keepRatio ? <Link /> : <Unlink />}
                </Button>
              </Hint>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="mr-auto flex items-center gap-1 text-xs text-muted-foreground">
                {t.object.mirror}
              </span>
              {AXES.map((axis, i) => (
                <Button
                  key={axis}
                  variant={axes[i]! < 0 ? "secondary" : "outline"}
                  size="xs"
                  aria-label={t.object.mirrorAxis(axis)}
                  aria-pressed={axes[i]! < 0}
                  onClick={() => mirror(i)}
                >
                  {axis}
                </Button>
              ))}
            </div>
            <dl className="flex flex-col text-xs">
              <Measure label={t.object.width} value={fp.maxX - fp.minX} />
              <Measure label={t.object.depth} value={fp.maxY - fp.minY} />
              <Measure label={t.object.height} value={fp.height} />
            </dl>
          </Group>

          <Group title={t.object.filament}>
            <ToggleGroupPrimitive.Root
              type="single"
              value={String(object.filament)}
              onValueChange={(v) => v && dispatch({ type: "setObjectFilament", ids: [object.id], filament: Number(v) })}
              aria-label={t.object.filament}
              className="flex gap-1.5"
            >
              {state.slots.map((slot, i) => (
                <ToggleGroupPrimitive.Item
                  key={i}
                  value={String(i + 1)}
                  aria-label={`${t.sidebar.slot(i + 1)} · ${slot.filament}`}
                  className="flex size-8 items-center justify-center rounded-lg text-xs font-bold ring-1 ring-border-strong outline-none transition-[transform,box-shadow] duration-150 ring-inset focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-90 data-[state=on]:shadow-[0_0_0_2px_var(--background),0_0_0_4px_var(--primary)]"
                  style={{ background: slot.color, color: readableOn(slot.color) }}
                >
                  {i + 1}
                </ToggleGroupPrimitive.Item>
              ))}
            </ToggleGroupPrimitive.Root>
          </Group>

          <MeshHealth report={object.report} />
          <Hint label={t.split.hint}>
            <Button variant="outline" size="sm" className="self-start" onClick={() => void splitWithToast(object, actions.split)}>
              {t.split.run}
            </Button>
          </Hint>
        </div>
      </ScrollArea>
    </motion.aside>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-xs font-medium text-muted-foreground">{title}</legend>
      {children}
    </fieldset>
  );
}

function Measure({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex h-6 items-center justify-between">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{formatMm(value)}</dd>
    </div>
  );
}

export function meshProblems(report: MeshReport): string[] {
  // Glued surfaces, triangles without area and a part facing inward print the same, so they are not problems.
  if (report.isWatertight) return [];
  const problems: string[] = [];
  if (report.openEdges > 0) problems.push(t.object.meshOpen(report.openEdges));
  const turned = report.unpairedEdges - report.openEdges;
  if (turned > 0) problems.push(t.object.meshTurned(turned));
  return problems;
}

function MeshHealth({ report }: { report: MeshReport }) {
  const problems = meshProblems(report);
  return (
    <div className="text-xs">
      <p className="text-muted-foreground">{t.object.triangles(formatNumber(report.triangleCount))}</p>
      {problems.length === 0 ? (
        <p className="mt-1 text-success">{t.object.meshOk}</p>
      ) : (
        <div className="mt-1 rounded-lg bg-warning/12 p-2">
          <p className="font-medium text-warning">{t.object.meshProblems}</p>
          <ul className="mt-1 list-disc pl-4 text-muted-foreground">
            {problems.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
