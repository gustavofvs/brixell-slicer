import { motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n";
import type { AssembleTool } from "../assemble/useAssemble";
import { NumberField } from "./NumberField";

/** How far the exploded view goes: parts this many times farther than they are. */
const FARTHEST = 3;

/** The assemble tool (Y), as in Bambu Studio: a face of one piece goes onto a face of another, and both become one object. It also shows the parts of an object spread apart and lets go of one. */
export function AssemblePanel({ tool }: { tool: AssembleTool }) {
  const a = t.assemble;
  const { one, two, fit, parts, spread } = tool;
  return (
    <motion.aside
      initial={{ opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 12, transition: { duration: 0.12 } }}
      transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
      aria-label={a.title}
      className="glass pointer-events-auto absolute top-[4.25rem] right-3 z-20 flex max-h-[calc(100%-9rem)] w-64 flex-col gap-3 overflow-y-auto rounded-3xl p-3.5"
    >
      <div className="flex items-center gap-2">
        <p className="flex-1 text-sm font-semibold">{a.title}</p>
        {one && (
          <Button variant="ghost" size="xs" onClick={tool.clear}>
            {t.measure.clear}
          </Button>
        )}
      </div>
      <p aria-live="polite" className="text-xs text-muted-foreground">
        {spread > 0 ? a.together : !one ? a.first : !two ? a.second : a.ready}
      </p>
      {one && two && (
        <>
          {tool.turns && (
            <>
              <label className="flex items-center justify-between gap-2 text-xs">
                {a.flip}
                <Switch checked={fit.flip} onCheckedChange={(flip) => tool.change({ flip })} />
              </label>
              <label className="flex items-center justify-between gap-2 text-xs">
                {a.centered}
                <Switch checked={fit.centered} onCheckedChange={(centered) => tool.change({ centered })} />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <NumberField label={a.turn} value={fit.turn} min={-360} max={360} step={15} unit="°" onCommit={(turn) => tool.change({ turn })} />
                <NumberField label={a.gap} value={fit.gap} min={-100} max={100} step={0.1} unit="mm" onCommit={(gap) => tool.change({ gap })} />
              </div>
            </>
          )}
          {tool.loses && <p className="text-xs text-muted-foreground">{a.loses}</p>}
          <Button size="sm" onClick={tool.assemble}>
            {a.run}
          </Button>
        </>
      )}
      {parts.length > 0 && (
        <>
          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <span className="text-xs">{a.explode}</span>
            <Slider thumbLabel={a.explode} min={0} max={FARTHEST} step={0.1} value={[spread]} onValueChange={([v]) => tool.setSpread(v!)} />
          </div>
          <ul className="flex flex-col gap-1">
            {parts.map((p) => (
              <li key={p.id} className="flex items-center gap-2 rounded-lg bg-foreground/5 py-1 pr-1 pl-2 text-xs">
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                <Button variant="ghost" size="xs" aria-label={a.releaseOne(p.name)} onClick={() => tool.detach(p.object, p.id)}>
                  {a.release}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </motion.aside>
  );
}
