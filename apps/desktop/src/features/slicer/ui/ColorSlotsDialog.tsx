import { AlertTriangle, LoaderCircle } from "@/components/icons";
import { RadioGroup as RadioPrimitive } from "radix-ui";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { readableOn } from "@/lib/color";
import { hexOf, slotsFromAce, useAceSync } from "../../printer/aceSync";
import type { PrinterDetail } from "../../printer/cloudApi";
import { materialOf } from "../../printer/mapping";
import { askColorSlots, choosePlace, guessPlaces, placeCount, slotsInPlaces, spoolsOf, useAskedColors, wrongMaterials, type AskedColor } from "../colorSlots";
import { useSlicer } from "../SlicerContext";

/** Asks where each color of a project is loaded, for projects that say they need it. */
export function ColorSlotsDialog() {
  const colors = useAskedColors();
  return (
    <Dialog open={!!colors} onOpenChange={(open) => !open && askColorSlots(null)}>
      <DialogContent className="w-[min(560px,94vw)]">{colors && <Body colors={colors} />}</DialogContent>
    </Dialog>
  );
}

function Body({ colors }: { colors: AskedColor[] }) {
  const { state, dispatch } = useSlicer();
  const tx = t.colorSlots;
  const machine = state.setup?.machine;
  const [detail, setDetail] = useState<PrinterDetail | null>(null);
  /** What the user picked; until then the guess follows the spools that are read. */
  const [picked, setPicked] = useState<number[] | null>(null);
  const sync = useAceSync(
    useCallback((d: PrinterDetail) => setDetail(d), []),
    machine?.gcode3mf,
  );
  const connected = !!(machine?.cloud || machine?.gcode3mf);
  const { run } = sync;
  useEffect(() => {
    if (connected) void run();
  }, [connected, run]);

  const spools = detail ? spoolsOf(detail) : [];
  const places = picked ?? guessPlaces(colors, spools);
  const count = placeCount(colors, spools);
  const read = detail && state.setup ? slotsFromAce(detail, state.setup.filaments, state.slots, state.setup.defaultFilament) : [];

  const nameOf = (i: number) => colors[i]?.name || tx.color(i + 1);
  const confirm = () => {
    dispatch({ type: "placeSlots", places, slots: slotsInPlaces(colors, places, spools, state.slots, read) });
    askColorSlots(null);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{tx.title}</DialogTitle>
        <DialogDescription>{tx.description}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3">
        <ul className="flex flex-col gap-1.5">
          {colors.map((color, i) => (
            <li key={i} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-foreground/[0.04] p-3">
              <div className="flex min-w-0 items-center gap-3">
                <span aria-hidden="true" className="size-9 shrink-0 rounded-xl shadow-[inset_0_0_0_1px_rgb(128_128_128/0.35)]" style={{ background: color.color }} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{nameOf(i)}</span>
                  <span className="block truncate text-xs text-muted-foreground">{materialOf(color.filament) || color.filament.replace(/ @.*$/, "")}</span>
                </span>
              </div>
              <RadioPrimitive.Root
                aria-label={tx.placeOf(nameOf(i))}
                orientation="horizontal"
                value={String(places[i])}
                onValueChange={(v) => setPicked(choosePlace(places, i, Number(v)))}
                className="flex shrink-0 flex-wrap gap-1 rounded-2xl bg-foreground/[0.05] p-1"
              >
                {Array.from({ length: count }, (_, place) => {
                  const spool = spools[place];
                  const seen = spool?.loaded ? hexOf(spool.color) : undefined;
                  const label = [t.printer.slotN(place + 1, spool?.loaded ? spool.material : ""), spool && !spool.loaded ? t.printer.slotEmpty : ""].filter(Boolean).join(" · ");
                  return (
                    <RadioPrimitive.Item
                      key={place}
                      value={String(place)}
                      aria-label={label}
                      title={label}
                      className="group flex size-10 items-center justify-center rounded-xl outline-none transition-[background-color,transform] duration-150 hover:bg-foreground/[0.08] focus-visible:outline-2 focus-visible:outline-ring active:scale-95 data-[state=checked]:bg-foreground data-[state=checked]:text-background"
                    >
                      <span
                        className="flex size-7 items-center justify-center rounded-full text-sm font-semibold tabular-nums"
                        style={seen ? { background: seen, color: readableOn(seen), boxShadow: "inset 0 0 0 1px rgb(128 128 128 / 0.35)" } : undefined}
                      >
                        {place + 1}
                      </span>
                    </RadioPrimitive.Item>
                  );
                })}
              </RadioPrimitive.Root>
            </li>
          ))}
        </ul>
        {wrongMaterials(colors, places, spools).map((w) => (
          <p key={w.color} role="status" className="flex items-start gap-2 rounded-xl bg-warning/12 px-3 py-2 text-xs text-pretty">
            <AlertTriangle aria-hidden="true" className="mt-px size-3.5 shrink-0 text-warning" />
            <span>{tx.otherMaterial(nameOf(w.color), w.want, w.has)}</span>
          </p>
        ))}
        <p role="status" className="flex items-center gap-2 text-xs text-pretty text-muted-foreground">
          {sync.state.status === "working" && <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 animate-spin" />}
          {sync.state.status === "working" ? tx.reading : spools.length > 0 ? tx.read : tx.notRead}
        </p>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={() => askColorSlots(null)}>
          {tx.later}
        </Button>
        <Button className="px-5" onClick={confirm}>
          {tx.confirm}
        </Button>
      </DialogFooter>
    </>
  );
}
