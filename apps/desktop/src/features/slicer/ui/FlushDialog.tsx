import { Sparkles } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { t } from "@/i18n/pt-BR";
import { readableOn } from "@/lib/color";
import { flushMatrix, MAX_FLUSH, type FlushSettings } from "../flush";
import { useSlicer } from "../SlicerContext";

/** Anycubic Slicer Next's "Flushing volumes": purge (mm³) from each slot to each other one. */
export function FlushDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[min(640px,94vw)]">{open && <Body onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

function Body({ onClose }: { onClose: () => void }) {
  const { state, dispatch } = useSlicer();
  const f = t.flush;
  const colors = state.slots.map((s) => s.color);
  const [auto, setAuto] = useState(state.flush.volumes === null);
  const [volumes, setVolumes] = useState(() => flushMatrix(state.flush, colors));
  const [multiplier, setMultiplier] = useState(state.flush.multiplier);
  const shown = auto ? flushMatrix({ volumes: null, multiplier }, colors) : volumes;

  const setCell = (i: number, j: number, text: string) => {
    const v = Math.max(0, Math.min(MAX_FLUSH, Math.round(Number(text) || 0)));
    setAuto(false);
    setVolumes(shown.map((row, a) => (a === i ? row.map((x, b) => (b === j ? v : x)) : row)));
  };

  const save = () => {
    const flush: FlushSettings = { volumes: auto ? null : volumes, multiplier: Math.max(0, Math.min(3, multiplier || 1)) };
    dispatch({ type: "setFlush", flush });
    onClose();
  };

  const swatch = (i: number) => (
    <span
      className="inline-flex h-8 min-w-8 items-center justify-center rounded-xl text-xs font-semibold shadow-[inset_0_1px_0_rgb(255_255_255/0.4),inset_0_-2px_0_rgb(0_0_0/0.18),0_2px_5px_rgb(0_0_0/0.2)]"
      style={{ background: colors[i], color: readableOn(colors[i] ?? "#cccccc") }}
    >
      {i + 1}
    </span>
  );

  return (
    <>
      <DialogHeader>
        <DialogTitle>{f.title}</DialogTitle>
        <DialogDescription>{f.description}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-5">
        <div className="overflow-x-auto rounded-3xl bg-foreground/[0.04] p-5">
          <table className="mx-auto border-separate border-spacing-1.5 text-xs">
            <thead>
              <tr>
                <th className="px-1 text-left font-medium text-muted-foreground">{f.fromTo}</th>
                {colors.map((_, j) => (
                  <th key={j} scope="col" aria-label={f.toSlot(j + 1)}>
                    {swatch(j)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((row, i) => (
                <tr key={i}>
                  <th scope="row" aria-label={f.fromSlot(i + 1)} className="pr-1">
                    {swatch(i)}
                  </th>
                  {row.map((v, j) => (
                    <td key={j}>
                      {i === j ? (
                        <span className="block w-16 text-center text-muted-foreground">—</span>
                      ) : (
                        <Input
                          type="number"
                          min={0}
                          max={MAX_FLUSH}
                          step={10}
                          aria-label={f.cell(i + 1, j + 1)}
                          className="font-num h-9 w-18 rounded-xl px-1.5 text-center"
                          value={v}
                          onChange={(e) => setCell(i, j, e.target.value)}
                        />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            {f.multiplier}
            <Input
              type="number"
              min={0}
              max={3}
              step={0.1}
              className="font-num h-8 w-20 rounded-full text-center"
              value={multiplier}
              onChange={(e) => setMultiplier(Number(e.target.value))}
            />
          </label>
          <Button variant="outline" size="sm" className="rounded-full" onClick={() => setAuto(true)} disabled={auto}>
            <Sparkles />
            {f.auto}
          </Button>
          <span className="text-xs text-muted-foreground">{auto ? f.autoOn : f.manual}</span>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">{f.hint}</p>
        {state.setup?.machine.cloud && <p className="text-xs leading-relaxed text-muted-foreground">{f.printerDecides}</p>}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          {t.flush.cancel}
        </Button>
        <Button className="px-5" onClick={save}>
          {t.flush.save}
        </Button>
      </DialogFooter>
    </>
  );
}
