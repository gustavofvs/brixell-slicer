import { AlertTriangle, Check, Tag } from "@/components/icons";
import { RadioGroup as RadioPrimitive } from "radix-ui";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { readableOn } from "@/lib/color";
import { cn } from "@/lib/utils";
import { externalShort } from "../workbench/AcePanel";
import type { CloudAceBox, CloudAceSlot } from "../cloudApi";
import { type Feeds, rgbCss, type UsedFilament } from "../mapping";
import { FilamentSpool } from "../workbench/FilamentSpool";
import { formatGrams, type SpoolInventory } from "../workbench/filamentTracker";

interface Props {
  used: UsedFilament[];
  /** With every slot, empty ones too, so they sit where they are on the box. */
  boxes: CloudAceBox[];
  chosen: Record<number, number>;
  onChosen: (chosen: Record<number, number>) => void;
  spools: SpoolInventory;
  /** Material and color each filament was sliced with. */
  plateMaterials: string[];
  plateColors: string[];
  /** Nozzle each was sliced for, 0 the left one, on a printer with two. */
  plateNozzles?: number[];
  /** Whether a slot is on the filament's nozzle. */
  feeds: Feeds;
  /** Slots without enough filament left. */
  low: { slotIndex: number; remaining: number; needed: number }[];
  /** False while two filaments share a slot or one has none. */
  complete: boolean;
  onRefresh: () => void;
}

const hex = ([r, g, b]: [number, number, number]) => `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;

/** Which spool of the ACE feeds each filament: the spools themselves, to be picked by looking. */
export function FilamentPicker({ used, boxes, chosen, onChosen, spools, plateMaterials, plateColors, plateNozzles, feeds, low, complete, onRefresh }: Props) {
  const tx = t.printer;
  const slots = boxes.flatMap((b) => b.slots);
  const outside = new Map(boxes.filter((b) => b.external).flatMap((b) => b.slots.map((s) => [s.index, externalShort(b)] as const)));
  const short = (s: CloudAceSlot) => outside.get(s.index) ?? tx.slotShort(s.index + 1);
  const loaded = slots.filter((s) => s.loaded);
  const only = used.length === 1;

  const choose = (filament: number, slot: number) => {
    const next = { ...chosen, [filament]: slot };
    // Two filaments cannot share a spool: the other one takes the spool this one leaves.
    const other = used.find((u) => u.filament !== filament && chosen[u.filament] === slot);
    if (other) {
      const left = chosen[filament];
      const spare = slots.find((s) => s.index === left);
      if (left === undefined || !spare || !feeds(other.filament, spare)) delete next[other.filament];
      else next[other.filament] = left;
    }
    onChosen(next);
  };

  const details = (s: CloudAceSlot) => [outside.has(s.index) ? [short(s), s.material].filter(Boolean).join(" · ") : tx.slotN(s.index + 1, s.material), spools[String(s.index)] && formatGrams(spools[String(s.index)]!.remainingGrams)].filter(Boolean).join(" · ");
  /** The nozzle's name, on a printer with two. */
  const nozzle = (filament: number) => {
    const n = plateNozzles?.[filament];
    return n === undefined ? undefined : t.bambu.nozzle[1 - n];
  };
  const unfed = used.filter(({ filament }) => loaded.length > 0 && !loaded.some((s) => feeds(filament, s)));
  const mismatches = used.flatMap(({ filament }) => {
    const slot = loaded.find((s) => s.index === chosen[filament]);
    const want = plateMaterials[filament] ?? "";
    // "PLA+" and "PLA Silk" are still PLA.
    return slot && want && slot.material && !slot.material.toUpperCase().startsWith(want) ? [{ filament, want, has: slot.material }] : [];
  });

  return (
    <section className="flex flex-col gap-3 rounded-3xl bg-foreground/[0.04] p-4">
      <div className="-my-1 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{only ? tx.chooseSlot : tx.chooseSlots}</h3>
        <Button variant="ghost" size="sm" className="-mr-2 text-muted-foreground" onClick={onRefresh}>
          {tx.refresh}
        </Button>
      </div>

      {loaded.length === 0 ? (
        <p className="text-sm text-muted-foreground">{tx.noLoadedSlots}</p>
      ) : (
        used.map(({ filament, grams }) => {
          const value = chosen[filament];
          const slot = loaded.find((s) => s.index === value);
          const group = {
            "aria-label": tx.slotFor(filament + 1),
            value: value === undefined ? "" : String(value),
            onValueChange: (v: string) => choose(filament, Number(v)),
          };
          const name = (
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                aria-hidden="true"
                className="size-8 shrink-0 rounded-xl shadow-[inset_0_0_0_1px_rgb(128_128_128/0.3)]"
                style={{ background: plateColors[filament] ?? (slot && rgbCss(slot.color)) }}
              />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{tx.filamentN(filament + 1, formatGrams(grams))}</span>
                <span className="block truncate text-xs text-muted-foreground">{[nozzle(filament), only ? plateMaterials[filament] : slot ? details(slot) : tx.guided.filamentSlots].filter(Boolean).join(" · ")}</span>
              </span>
            </div>
          );
          return only ? (
            <div key={filament} className="flex flex-col gap-3">
              {name}
              <RadioPrimitive.Root {...group} className="grid grid-cols-4 gap-2">
                {slots.map((s) => (
                  <RadioPrimitive.Item
                    key={s.index}
                    value={String(s.index)}
                    disabled={!s.loaded || !feeds(filament, s)}
                    aria-label={s.loaded ? details(s) : `${short(s)} · ${tx.slotEmpty}`}
                    className="group relative flex min-w-0 flex-col items-center gap-0.5 rounded-2xl px-1.5 pt-2.5 pb-2 text-center outline-none transition-[background-color,transform] duration-150 hover:bg-foreground/[0.06] focus-visible:outline-2 focus-visible:outline-ring active:scale-[0.98] disabled:pointer-events-none data-[state=checked]:bg-foreground/[0.12] data-[loaded]:disabled:opacity-35"
                    data-loaded={s.loaded ? "" : undefined}
                  >
                    <FilamentSpool
                      color={s.color}
                      material={s.material}
                      loaded={s.loaded}
                      remainingGrams={spools[String(s.index)]?.remainingGrams}
                      capacityGrams={spools[String(s.index)]?.capacityGrams}
                      interactive={false}
                      size={64}
                    />
                    <span className={cn("mt-1 max-w-full truncate text-xs font-medium", !s.loaded && "text-muted-foreground")}>{s.loaded ? s.material || (outside.has(s.index) ? t.bambu.external : short(s)) : tx.slotEmpty}</span>
                    <span className="flex max-w-full items-center gap-1 text-2xs text-muted-foreground tabular-nums">
                      <span className="truncate">
                        {s.loaded && spools[String(s.index)] ? formatGrams(spools[String(s.index)]!.remainingGrams) : short(s)}
                      </span>
                      {s.rfid && s.loaded && <Tag aria-hidden="true" className="size-2.5 shrink-0" />}
                    </span>
                    <RadioPrimitive.Indicator className="absolute top-2 right-2 flex size-5 items-center justify-center rounded-full bg-foreground text-background">
                      <Check aria-hidden="true" className="size-3" strokeWidth={3} />
                    </RadioPrimitive.Indicator>
                  </RadioPrimitive.Item>
                ))}
              </RadioPrimitive.Root>
            </div>
          ) : (
            <div key={filament} className={cn("flex gap-3", slots.length > 6 ? "flex-col gap-2" : "items-center justify-between")}>
              {name}
              <RadioPrimitive.Root {...group} orientation="horizontal" className="flex w-fit shrink-0 flex-wrap gap-1 rounded-2xl bg-foreground/[0.05] p-1">
                {slots.map((s) => (
                  <RadioPrimitive.Item
                    key={s.index}
                    value={String(s.index)}
                    disabled={!s.loaded || !feeds(filament, s)}
                    aria-label={s.loaded ? details(s) : `${short(s)} · ${tx.slotEmpty}`}
                    title={s.loaded ? details(s) : `${short(s)} · ${tx.slotEmpty}`}
                    className="group flex size-10 items-center justify-center rounded-xl outline-none transition-[background-color,transform] duration-150 hover:bg-foreground/[0.08] focus-visible:outline-2 focus-visible:outline-ring active:scale-95 disabled:pointer-events-none disabled:opacity-35 data-[state=checked]:bg-foreground/[0.16]"
                  >
                    <span
                      className="flex size-6 items-center justify-center rounded-full text-2xs font-semibold shadow-[inset_0_0_0_1px_rgb(128_128_128/0.35)] transition-transform duration-150 group-data-[state=checked]:scale-120"
                      style={s.loaded ? { background: rgbCss(s.color), color: readableOn(hex(s.color)) } : undefined}
                    >
                      <RadioPrimitive.Indicator>
                        <Check aria-hidden="true" className="size-3.5" strokeWidth={3} />
                      </RadioPrimitive.Indicator>
                      <span className="group-data-[state=checked]:hidden">{s.index + 1}</span>
                    </span>
                  </RadioPrimitive.Item>
                ))}
              </RadioPrimitive.Root>
            </div>
          );
        })
      )}

      {unfed.map(({ filament }) => (
        <Warning key={`n${filament}`}>{t.bambu.send.wrongNozzle(filament + 1, nozzle(filament) ?? "")}</Warning>
      ))}
      {loaded.length > 0 && !complete && unfed.length === 0 && <p className="text-xs text-destructive">{tx.duplicateSlot}</p>}
      {mismatches.map((m) => (
        <Warning key={`m${m.filament}`}>{tx.otherMaterial(m.filament + 1, m.want, m.has)}</Warning>
      ))}
      {low.map((w) => (
        <Warning key={w.slotIndex}>{tx.lowFilamentWarning(w.slotIndex + 1, formatGrams(w.remaining), formatGrams(w.needed))}</Warning>
      ))}
    </section>
  );
}

function Warning({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="flex items-start gap-2 rounded-xl bg-warning/12 px-3 py-2 text-xs text-pretty">
      <AlertTriangle aria-hidden="true" className="mt-px size-3.5 shrink-0 text-warning" />
      <span>{children}</span>
    </p>
  );
}
