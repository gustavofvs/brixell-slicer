import { motion } from "motion/react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n";
import { formatMm } from "@/lib/format";
import { cn } from "@/lib/utils";
import { asAppError } from "../api";
import { anglesOf, isFlat, MARGIN, PRESETS, swapSides, turnFrom, type ConnectorKind, type ConnectorShape, type Placing } from "../cut/plane";
import type { CutTool, Side } from "../cut/useCut";
import { errorMessage } from "../errors";
import { useSlicer } from "../SlicerContext";
import { NumberField } from "./NumberField";

const choice =
  "min-h-8 rounded-xl px-1.5 py-1 text-xs text-balance text-muted-foreground outline-none transition-[color,background-color,transform] duration-150 hover:bg-foreground/8 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring active:scale-[0.97]";
const chosen = "bg-foreground/12 font-medium text-foreground hover:bg-foreground/12";

function Choices<T extends string>({ label, value, options, onPick, className }: { label: string; value: T | null; options: { id: T; name: string }[]; onPick: (id: T) => void; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("grid gap-1", className)}>
      {options.map(({ id, name }) => (
        <button key={id} type="button" role="radio" aria-checked={value === id} onClick={() => onPick(id)} className={cn(choice, value === id && chosen)}>
          {name}
        </button>
      ))}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <p className="text-sm font-medium">{title}</p>
      {children}
    </section>
  );
}

const SHAPES: ConnectorShape[] = ["circle", "square", "hexagon", "triangle"];
const KINDS = ["none", "plug", "dowel", "snap"] as const;

/**
 * The cut tool (C), with everything Bambu Studio's has: a plane at any height
 * and angle, a flat cut or a dovetail, connectors clicked onto the cut face,
 * and what happens to each half.
 */
export function CutPanel({ tool }: { tool: CutTool }) {
  const { actions } = useSlicer();
  const [busy, setBusy] = useState(false);
  const { object, plane, section, shape, misses } = tool;
  const c = t.cut;
  const angles = anglesOf(plane);
  const preset = (Object.keys(PRESETS) as (keyof typeof PRESETS)[]).find((k) => PRESETS[k].every((v, i) => Math.abs(v - angles[i]!) < 0.05)) ?? null;
  const flat = isFlat(plane);
  const length = section.max[2] - section.min[2];
  const depth = -section.min[2];
  const label = flat ? c.height : c.position;
  const problem = misses ? t.errors.cutMissed : !tool.grooveOk ? t.errors.grooveDoesntFit : tool.misfits.size > 0 ? c.misfits[[...tool.misfits.values()][0]!](tool.misfits.size) : null;

  const run = async () => {
    setBusy(true);
    try {
      const both = tool.keep.upper && tool.keep.lower;
      await actions.cut(object.id, tool.options(), tool.together);
      toast.success(both ? c.done(object.name) : c.doneOne(object.name));
      tool.reset();
    } catch (err) {
      toast.error(c.failed, { description: errorMessage(asAppError(err)) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.aside
      initial={{ opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 12, transition: { duration: 0.12 } }}
      transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
      aria-label={c.title}
      className="glass pointer-events-auto absolute top-[4.25rem] right-3 z-20 flex max-h-[calc(100%-5rem)] w-[19rem] flex-col overflow-hidden rounded-3xl"
      onKeyDown={(e) => {
        // In a field Enter applies the number, and on a button it presses it.
        const on = (e.target as HTMLElement).tagName;
        if (e.key === "Enter" && !busy && tool.ready && on !== "INPUT" && on !== "BUTTON") void run();
      }}
    >
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-3.5 pb-2">
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-sm font-semibold" title={object.name}>
            {c.title}: {object.name}
          </p>
          <Button variant="ghost" size="xs" onClick={tool.reset}>
            {c.reset}
          </Button>
        </div>

        <Choices
          label={c.shape}
          value={shape}
          options={(["flat", "dovetail"] as const).map((id) => ({ id, name: c.shapes[id] }))}
          onPick={(id) => tool.change({ shape: id })}
          className="grid-cols-2"
        />

        <Group title={c.plane}>
          <Choices
            label={c.plane}
            value={preset}
            options={(["flat", "front", "side"] as const).map((id) => ({ id, name: c.presets[id] }))}
            onPick={(id) => {
              // Through the middle of the part again: where it was may be outside from the other side.
              const { placement: p, footprint: f } = object;
              tool.setPlane({ at: [p.x + (f.minX + f.maxX) / 2, p.y + (f.minY + f.maxY) / 2, f.height / 2], turn: turnFrom([...PRESETS[id]]) });
            }}
            className="grid-cols-3"
          />
          <NumberField label={label} unit="mm" digits={1} min={MARGIN} max={Math.max(MARGIN, length - MARGIN)} value={depth} onCommit={tool.setDepth} />
          <Slider min={MARGIN} max={Math.max(MARGIN * 2, length - MARGIN)} step={0.1} value={[depth]} onValueChange={([v]) => v !== undefined && tool.setDepth(v)} aria-label={label} />
          <p className="text-2xs text-muted-foreground tabular-nums">{c.parts(formatMm(section.max[2]), formatMm(depth))}</p>
          <div className="grid grid-cols-3 gap-2">
            {(["X", "Y", "Z"] as const).map((axis, i) => (
              <NumberField
                key={axis}
                label={c.turn(axis)}
                unit="°"
                digits={0}
                step={1}
                min={-180}
                max={180}
                value={angles[i]!}
                onCommit={(v) => tool.setPlane({ ...plane, turn: turnFrom(angles.map((a, k) => (k === i ? v : a)) as [number, number, number]) })}
              />
            ))}
          </div>
          <p className="text-2xs text-muted-foreground">{c.hint}</p>
        </Group>

        {shape === "dovetail" ? <Dovetail tool={tool} /> : <Connectors tool={tool} />}

        <Group title={c.after}>
          <HalfRow tool={tool} side="upper" letter="A" />
          <HalfRow tool={tool} side="lower" letter="B" />
          <div className="flex items-center justify-between gap-2">
            <label className="flex flex-1 items-center justify-between gap-3 text-xs" title={c.togetherHint}>
              {c.together}
              <Switch checked={tool.together} onCheckedChange={(together) => tool.change({ together })} />
            </label>
          </div>
          <Button variant="ghost" size="xs" className="self-start" onClick={() => tool.setPlane(swapSides(plane))}>
            {c.swap}
          </Button>
        </Group>
      </div>

      <div className="flex flex-col gap-2 p-3.5 pt-2">
        {problem && (
          <p role="status" className="text-xs text-destructive">
            {problem}
          </p>
        )}
        <Button onClick={() => void run()} disabled={busy || !tool.ready}>
          {c.run}
        </Button>
      </div>
    </motion.aside>
  );
}

/** Keep a half or throw it away, and how it lands on the bed. */
function HalfRow({ tool, side, letter }: { tool: CutTool; side: Side; letter: string }) {
  const c = t.cut;
  const on = tool.keep[side];
  // The dovetail's tongue, or the pins, would be under it.
  const standsOut = side === "upper" ? tool.shape === "dovetail" : false;
  const ways: Placing[] = standsOut ? ["keep", "flip"] : ["keep", "onCut", "flip"];
  return (
    <div className="flex items-center gap-2">
      <Switch checked={on} onCheckedChange={(v) => tool.setKeep(side, v)} aria-label={c.keepHalf(letter)} />
      <span className={cn("w-4 text-sm font-semibold", !on && "text-muted-foreground line-through")}>{letter}</span>
      <Select value={tool.place[side]} onValueChange={(v) => tool.setPlace(side, v as Placing)} disabled={!on || tool.together}>
        <SelectTrigger aria-label={c.placeHalf(letter)} className="min-w-0 flex-1">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {ways.map((w) => (
            <SelectItem key={w} value={w}>
              {c.placing[w]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function Dovetail({ tool: { groove: g, setGroove } }: { tool: CutTool }) {
  const c = t.cut;
  return (
    <Group title={c.shapes.dovetail}>
      <p className="text-xs text-muted-foreground">{c.dovetailHint}</p>
      <div className="grid grid-cols-2 gap-2">
        <NumberField label={c.depth} unit="mm" digits={1} min={1} max={100} step={0.5} value={g.depth} onCommit={(depth) => setGroove({ depth })} />
        <NumberField label={c.width} unit="mm" digits={1} min={1} max={300} step={0.5} value={g.width} onCommit={(width) => setGroove({ width })} />
        <NumberField label={c.flapAngle} unit="°" digits={0} min={30} max={90} value={g.flapAngle} onCommit={(flapAngle) => setGroove({ flapAngle })} />
        <NumberField label={c.grooveAngle} unit="°" digits={0} min={0} max={60} value={g.grooveAngle} onCommit={(grooveAngle) => setGroove({ grooveAngle })} />
        <NumberField label={c.tolerance} unit="mm" digits={2} min={0} max={1} step={0.05} value={g.tolerance} onCommit={(tolerance) => setGroove({ tolerance })} />
      </div>
    </Group>
  );
}

function Connectors({ tool }: { tool: CutTool }) {
  const c = t.cut;
  const { joint, look, pins, picked, placing, setLook } = tool;
  // Pins under a half that lies on its cut face would lift it off the bed.
  const pinsUnder = (joint === "plug" || joint === "snap") && tool.keep.lower && tool.keep.upper && tool.place.lower === "onCut" && tool.place.upper === "onCut";
  return (
    <Group title={c.connectors}>
      <Choices
        label={c.connectors}
        value={joint}
        options={KINDS.map((id) => ({ id, name: c.connectorKinds[id] }))}
        onPick={(id: "none" | ConnectorKind) => tool.setJoint(id)}
        className="grid-cols-4"
      />
      <p className="text-xs text-muted-foreground">{c.connectorHints[joint]}</p>
      {joint !== "none" && (
        <>
          <Button variant="secondary" size="sm" onClick={() => tool.change({ placing: !placing })}>
            {placing ? c.showWhole : c.showFace}
          </Button>
          {placing && <p className="text-2xs text-muted-foreground">{c.placeHint}</p>}
          <div className="grid grid-cols-2 items-end gap-2">
            <NumberField label={c.count} digits={0} min={1} max={30} value={tool.asked ?? pins.length} onCommit={(v) => tool.spread(Math.round(v))} />
            <Button variant="ghost" size="sm" onClick={() => tool.spread(Math.max(1, pins.length))}>
              {c.spread}
            </Button>
          </div>
          {tool.asked !== null && <p className="text-xs text-warning">{c.fewerFit(pins.length)}</p>}
          <div className="flex items-center justify-between gap-2 text-xs">
            <p className="text-muted-foreground">{picked.length > 0 ? c.changesPicked(picked.length) : c.changesAll}</p>
            {picked.length > 0 && (
              <Button variant="ghost" size="xs" onClick={() => tool.removePins(picked)}>
                {c.remove}
              </Button>
            )}
          </div>
          {joint !== "snap" && (
            <>
              <Choices label={c.form} value={look.shape} options={SHAPES.map((id) => ({ id, name: c.forms[id] }))} onPick={(s) => setLook({ shape: s })} className="grid-cols-4" />
              <label className="flex items-center justify-between gap-3 text-xs">
                {c.tapered}
                <Switch checked={look.tapered} onCheckedChange={(tapered) => setLook({ tapered })} />
              </label>
            </>
          )}
          <div className="grid grid-cols-2 gap-2">
            <NumberField label={look.shape === "circle" || joint === "snap" ? c.diameter : c.size} unit="mm" digits={1} min={1} max={100} step={0.5} value={look.size} onCommit={(size) => setLook({ size })} />
            <NumberField label={c.depth} unit="mm" digits={1} min={1} max={100} step={0.5} value={look.depth} onCommit={(depth) => setLook({ depth })} />
            <NumberField label={c.sizeTolerance} unit="mm" digits={2} min={0} max={1} step={0.05} value={look.sizeTolerance} onCommit={(sizeTolerance) => setLook({ sizeTolerance })} />
            <NumberField label={c.depthTolerance} unit="mm" digits={2} min={0} max={1} step={0.05} value={look.depthTolerance} onCommit={(depthTolerance) => setLook({ depthTolerance })} />
            {joint === "snap" && (
              <>
                <NumberField label={c.bulge} unit="%" digits={0} min={0} max={30} value={look.bulge * 100} onCommit={(v) => setLook({ bulge: v / 100 })} />
                <NumberField label={c.slot} unit="%" digits={0} min={10} max={60} value={look.slot * 100} onCommit={(v) => setLook({ slot: v / 100 })} />
              </>
            )}
            {(joint === "snap" || look.shape !== "circle") && <NumberField label={c.angle} unit="°" digits={0} min={-180} max={180} value={look.angle} onCommit={(angle) => setLook({ angle })} />}
          </div>
          {pinsUnder && <p className="text-xs text-warning">{c.pinsUnder}</p>}
        </>
      )}
    </Group>
  );
}

/** The knife is out and no part is chosen yet: without this, picking the tool looked as if it did nothing. */
export function CutPick() {
  return (
    <motion.aside
      initial={{ opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 12, transition: { duration: 0.12 } }}
      transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
      aria-label={t.cut.title}
      aria-live="polite"
      className="glass pointer-events-auto absolute top-[4.25rem] right-3 z-20 flex w-64 flex-col gap-3 rounded-3xl p-3.5"
    >
      <p className="text-sm font-semibold">{t.cut.title}</p>
      <p className="text-xs text-muted-foreground">{t.paint.pick}</p>
    </motion.aside>
  );
}
