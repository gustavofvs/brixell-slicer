import { motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { formatNumber } from "@/lib/format";
import { far, type Feature } from "../measure/features";
import { measure } from "../measure/measure";
import type { MeasureTool } from "../measure/useMeasure";

const mm = (n: number) => `${formatNumber(n, 2)} mm`;
const degrees = (n: number) => `${formatNumber(n, 1)}°`;

/** What a feature says on its own: how long an edge is, how wide a circle. */
function ownSize(f: Feature): { label: string; value: string } | null {
  if (f.kind === "edge") return { label: t.measure.length, value: mm(far(f.a, f.b)) };
  if (f.kind === "circle") return { label: t.measure.diameter, value: mm(f.radius * 2) };
  return null;
}

function Big({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      {note && <p className="text-xs text-muted-foreground tabular-nums">{note}</p>}
    </div>
  );
}

/** The measure tool (U), as in Bambu Studio: one click gives an edge's length or a circle's diameter, two give the distance and the angle between them. */
export function MeasurePanel({ tool: { picked, clear } }: { tool: MeasureTool }) {
  const m = t.measure;
  const [one, two] = picked;
  const found = one && two ? measure(one, two) : null;
  const own = one && !two ? ownSize(one) : null;
  const way = found?.distance;
  return (
    <motion.aside
      initial={{ opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 12, transition: { duration: 0.12 } }}
      transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
      aria-label={m.title}
      aria-live="polite"
      className="glass pointer-events-auto absolute top-[4.25rem] right-3 z-20 flex w-64 flex-col gap-3 rounded-3xl p-3.5"
    >
      <div className="flex items-center gap-2">
        <p className="flex-1 text-sm font-semibold">{m.title}</p>
        {picked.length > 0 && (
          <Button variant="ghost" size="xs" onClick={clear}>
            {m.clear}
          </Button>
        )}
      </div>
      {found && (
        <ol className="flex flex-col gap-1 text-xs">
          {picked.map((f, i) => (
            <li key={i} className="flex justify-between gap-2 rounded-lg bg-foreground/5 px-2 py-1.5">
              <span>{m.kinds[f.kind]}</span>
              <span className="text-muted-foreground tabular-nums">{ownSize(f)?.value}</span>
            </li>
          ))}
        </ol>
      )}
      {own && <Big {...own} />}
      {found?.angle !== undefined && found.angle > 0 && <Big label={m.angle} value={degrees(found.angle)} note={found.angle < 89.95 ? m.otherSide(degrees(180 - found.angle)) : undefined} />}
      {way && (
        <>
          <Big label={m.distance} value={mm(way.mm)} note={found.angle === 0 ? m.parallel : undefined} />
          <dl className="grid grid-cols-3 gap-2 text-xs tabular-nums">
            {(["X", "Y", "Z"] as const).map((axis, i) => (
              <div key={axis} className="rounded-lg bg-foreground/5 px-2 py-1.5">
                <dt className="text-muted-foreground">Δ{axis}</dt>
                <dd className="font-medium">{formatNumber(Math.abs(way.to[i]! - way.from[i]!), 2)}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      <p className="text-xs text-muted-foreground">
        {found ? m.again : m.pick(picked.length)}
        {picked.some((f) => f.kind === "circle") && found && ` ${m.fromCenter}`}
      </p>
    </motion.aside>
  );
}
