import { Trash2, TriangleAlert } from "@/components/icons";
import { AnimatePresence, motion } from "motion/react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { plateTitle } from "../../plateNames";
import { bedOf, checkFit } from "../../geometry";
import { useSlicer } from "../../SlicerContext";
import { allPlates, severalFilaments, type ObjectVolume, type PlateObject } from "../../state";
import { VOLUME_COLORS, volumeColor } from "../../volumes";
import { DROP_ATTRIBUTE, useDropPlate } from "../../dropPlate";
import type { ExtrasTarget } from "../ObjectExtras";

const CHIP =
  "flex h-6 items-center gap-1 rounded-full bg-muted px-2 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

/** Parts and modifiers get a row of their own, with their filament; the other volumes print nothing. */
const inkOf = (v: ObjectVolume) => v.kind === "part" || v.kind === "modifier";

export function ObjectsSection({
  onExtras,
  onMenu,
}: {
  onExtras: (target: ExtrasTarget) => void;
  /** Right click on a part: the same menu it has on the plate. */
  onMenu: (id: number, x: number, y: number) => void;
}) {
  const { state, dispatch, actions } = useSlicer();
  const bed = state.setup ? bedOf(state.setup.machine) : ([0, 0] as [number, number]);
  const maxHeight = state.setup?.machine.maxHeight ?? 0;
  const group = (o: { id: number; instanceOf?: number }) => o.instanceOf ?? o.id;
  const copies = (o: { id: number; instanceOf?: number }) => state.objects.filter((x) => group(x) === group(o)).length;
  /** The count goes on the first row of a group only, so ten copies don't all say ×10. */
  const leads = (o: { id: number; instanceOf?: number }) => state.objects.find((x) => group(x) === group(o))?.id === o.id;

  const colors = state.slots.map((s) => s.color);
  const setVolumeSlot = (o: PlateObject, id: number, filament?: number) =>
    dispatch({ type: "setObjectExtras", id: o.id, extras: { volumes: (o.volumes ?? []).map((v) => (v.id === id ? { ...v, filament } : v)) } });

  const list =
    state.objects.length === 0 ? (
      <p className="px-1 text-xs text-muted-foreground">{t.sidebar.noObjects}</p>
    ) : (
      <ul className="-mx-1 flex flex-col gap-0.5">
        <AnimatePresence initial={false}>
          {state.objects.map((o) => {
            const problem = checkFit(o.placement, o.footprint, bed, maxHeight);
            const meshIssue = !o.report.isWatertight;
            const selected = state.selection.includes(o.id);
            return (
              <motion.li
                key={o.id}
                layout="position"
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -6, transition: { duration: 0.1 } }}
                transition={{ duration: 0.16 }}
                className="group flex flex-wrap items-center gap-0.5"
              >
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={(e) => dispatch({ type: "select", id: o.id, additive: e.shiftKey || e.metaKey || e.ctrlKey })}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (!selected) dispatch({ type: "select", id: o.id });
                    onMenu(o.id, e.clientX, e.clientY);
                  }}
                  className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left outline-none transition-colors duration-100 hover:bg-accent/70 focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-accent/90 aria-pressed:text-foreground dark:aria-pressed:bg-white/[0.08]"
                >
                  <span
                    aria-hidden="true"
                    className="size-2.5 shrink-0 rounded-full ring-1 ring-border-strong"
                    style={{ background: state.slots[o.filament - 1]?.color }}
                  />
                  <span className="min-w-0 flex-1 truncate">{o.name}</span>
                  {leads(o) && copies(o) > 1 && (
                    <span aria-label={t.toolbar.instances(copies(o))} className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      ×{copies(o)}
                    </span>
                  )}
                  {(problem || meshIssue) && (
                    <span
                      role="img"
                      aria-label={problem === "outsideBed" ? t.object.outsideBed : problem === "tooTall" ? t.object.tooTall : t.object.meshProblems}
                      className={problem ? "text-destructive" : "text-warning"}
                    >
                      <TriangleAlert className="size-3.5" />
                    </span>
                  )}
                </button>
                <Hint label={t.toolbar.remove} keys="⌫">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`${t.toolbar.remove}: ${o.name}`}
                    onClick={() => actions.remove(o.id)}
                    className="opacity-0 group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100"
                  >
                    <Trash2 />
                  </Button>
                </Hint>
                {(Object.keys(o.settings ?? {}).length > 0 || (o.ranges?.length ?? 0) > 0 || (o.volumes ?? []).some((v) => !inkOf(v)) || o.layerHeights) && (
                  <div className="flex w-full flex-wrap gap-1 pb-1 pl-7">
                    {Object.keys(o.settings ?? {}).length > 0 && (
                      <button type="button" onClick={() => onExtras({ id: o.id, tab: "settings" })} className={CHIP}>
                        {t.extras.ownSettings}
                      </button>
                    )}
                    {o.layerHeights && (
                      <button type="button" onClick={() => onExtras({ id: o.id, tab: "layers" })} className={CHIP}>
                        {t.layers.chip}
                      </button>
                    )}
                    {(o.ranges ?? []).map((r, i) => (
                      <button key={`r${i}`} type="button" onClick={() => onExtras({ id: o.id, tab: "ranges" })} className={CHIP}>
                        {t.extras.rangeLabel(r.from, r.to)}
                      </button>
                    ))}
                    {(o.volumes ?? []).filter((v) => !inkOf(v)).map((v) => (
                      <button key={v.id} type="button" onClick={() => onExtras({ id: o.id, tab: "volumes" })} className={CHIP}>
                        <span aria-hidden="true" className="size-2 rounded-full" style={{ background: VOLUME_COLORS[v.kind] }} />
                        {t.extras.kinds[v.kind]}
                      </button>
                    ))}
                  </div>
                )}
                {(o.volumes ?? []).some(inkOf) && (
                  <ul aria-label={t.extras.tabs.volumes} className="flex w-full flex-col pb-1 pl-5">
                    {(o.volumes ?? []).filter(inkOf).map((v) => (
                      <li key={v.id} className="flex items-center gap-0.5">
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            aria-label={t.extras.filamentOf(v.name)}
                            className="flex size-7 shrink-0 items-center justify-center rounded-lg outline-none transition-colors hover:bg-accent/70 focus-visible:outline-2 focus-visible:outline-ring"
                          >
                            <span aria-hidden="true" className="size-2.5 rounded-full ring-1 ring-border-strong" style={{ background: volumeColor(o, v, colors) }} />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="start">
                            <DropdownMenuRadioGroup value={String(v.filament ?? 0)} onValueChange={(slot) => setVolumeSlot(o, v.id, Number(slot) || undefined)}>
                              <DropdownMenuRadioItem value="0">{t.extras.sameFilament}</DropdownMenuRadioItem>
                              {(severalFilaments(state) ? state.slots : state.slots.slice(0, 1)).map((slot, i) => (
                                <DropdownMenuRadioItem key={i} value={String(i + 1)}>
                                  <span aria-hidden="true" className="size-3 rounded-full ring-1 ring-border-strong" style={{ background: slot.color }} />
                                  {t.partMenu.slot(i + 1, slot.filament.replace(/ @.*$/, ""))}
                                </DropdownMenuRadioItem>
                              ))}
                            </DropdownMenuRadioGroup>
                          </DropdownMenuContent>
                        </DropdownMenu>
                        <button
                          type="button"
                          onClick={() => onExtras({ id: o.id, tab: "volumes" })}
                          className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 text-left text-xs text-muted-foreground outline-none transition-colors hover:bg-accent/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <span className="min-w-0 flex-1 truncate">{v.name}</span>
                          {v.kind === "modifier" && <span className="shrink-0 text-2xs">{t.extras.kinds.modifier}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
    );

  const plates = allPlates(state);
  return (
    <section aria-label={t.sidebar.objects} className="px-4 pt-3 pb-5">
      {plates.length === 1 ? list : (
        <div className="flex flex-col gap-3">
          {plates.map((parts, i) => (
            <PlateGroup key={i} index={i} parts={parts} open={i === state.plate} colors={colors}>
              {list}
            </PlateGroup>
          ))}
        </div>
      )}
    </section>
  );
}

/** One plate of several: its name, which opens it and takes parts dropped on it, over its parts. The open one shows `children`. */
function PlateGroup({ index, parts, open, colors, children }: { index: number; parts: PlateObject[]; open: boolean; colors: string[]; children: ReactNode }) {
  const { state, dispatch } = useSlicer();
  const drop = useDropPlate() === index;
  return (
    <div>
      <button
        type="button"
        {...{ [DROP_ATTRIBUTE]: index }}
        aria-current={open ? "true" : undefined}
        onClick={() => dispatch({ type: "selectPlate", index })}
        className={cn(
          "mb-1 flex h-7 max-w-full items-center gap-1.5 rounded-full px-2.5 text-xs font-medium outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-ring",
          open ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-accent hover:text-foreground",
          drop && "text-foreground ring-2 ring-primary ring-inset",
        )}
      >
        <span className="min-w-0 truncate">{plateTitle(state.plateNames, index)}</span>
        <span className="tabular-nums opacity-75">{parts.length}</span>
      </button>
      {open ? (
        children
      ) : (
        <ul className="-mx-1 flex flex-col">
          {parts.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                onClick={() => dispatch({ type: "selectPlate", index, part: o.id })}
                className="flex h-7 w-full min-w-0 items-center gap-2 rounded-lg px-2 text-left text-muted-foreground outline-none transition-colors duration-100 hover:bg-accent/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full ring-1 ring-border-strong" style={{ background: colors[o.filament - 1] }} />
                <span className="min-w-0 flex-1 truncate">{o.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
