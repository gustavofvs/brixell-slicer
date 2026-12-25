import {
  ArrowDownToLine,
  Blocks,
  Combine,
  Merge,
  Type,
  FileInput,
  RefreshCw,
  Triangle,
  Copy,
  Crosshair,
  Disc3,
  FileDown,
  FlipHorizontal2,
  Layers,
  PackagePlus,
  SlidersHorizontal,
  Waves,
  LayoutGrid,
  LayoutPanelLeft,
  Maximize2,
  Ruler,
  Scissors,
  Shapes,
  Trash2,
  Wand2,
} from "@/components/icons";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { t } from "@/i18n";
import { modKeyLabel } from "@/lib/platform";
import { asAppError } from "../api";
import { errorMessage } from "../errors";
import { bedOf } from "../geometry";
import { pluginHost } from "../../plugins/runtime/host";
import { usePlugins } from "../../plugins/usePlugins";
import { useSlicer } from "../SlicerContext";
import { allPlates, severalFilaments, type VolumeKind } from "../state";
import type { BoolOp, PrimitiveKind } from "../types";
import type { ExtrasTarget } from "./ObjectExtras";
import { saveWithToast } from "./saveWithToast";
import { splitWithToast } from "./splitWithToast";

export interface PartMenuAt {
  id: number;
  x: number;
  y: number;
}

/** Menu entries that attach a volume, in Orca's order. */
const VOLUME_ENTRIES: { label: "addPart" | "negative" | "modifier" | "blocker" | "enforcer"; kind: VolumeKind }[] = [
  { label: "addPart", kind: "part" },
  { label: "negative", kind: "negative" },
  { label: "modifier", kind: "modifier" },
  { label: "blocker", kind: "supportBlocker" },
  { label: "enforcer", kind: "supportEnforcer" },
];

const VOLUME_SHAPES = ["cube", "cylinder", "sphere", "cone"] as const satisfies PrimitiveKind[];

/** Shares of triangles offered by "Simplificar malha". */
const SIMPLIFY_SHARES = [0.75, 0.5, 0.25, 0.1];

/**
 * Right-click menu on a part, in the order of Anycubic Slicer Next's, plus
 * two of ours: grow it to the biggest size the printer takes, and fill the
 * plate with copies.
 */
export function PartMenu({
  at,
  onClose,
  onExtras,
  onText,
}: {
  at: PartMenuAt | null;
  onClose: () => void;
  onExtras: (target: ExtrasTarget) => void;
  onText: (id: number) => void;
}) {
  const { state, dispatch, actions } = useSlicer();
  const object = at ? state.objects.find((o) => o.id === at.id) : undefined;
  const open = at !== null && object !== undefined;
  const mod = modKeyLabel();
  const plates = allPlates(state).length;

  const addVolume = (kind: VolumeKind, shape: PrimitiveKind | "file") => {
    if (!object) return;
    const id = object.id;
    void actions
      .addVolume(id, kind, shape)
      .then((v) => v && onExtras({ id, tab: "volumes" }))
      .catch((e: unknown) => toast.error(errorMessage(asAppError(e))));
  };

  // The part clicked first, then the rest of the selection.
  const group = object ? [object.id, ...state.selection.filter((id) => id !== object.id)] : [];
  // Clicked inside a selection, what works on many parts works on all of it.
  const ids = object && !state.selection.includes(object.id) ? [object.id] : state.selection;
  const solidVolumes = (object?.volumes ?? []).some((v) => v.kind === "part" || v.kind === "negative");
  const fail = (e: unknown) => toast.error(errorMessage(asAppError(e)));
  const runBoolean = (op: BoolOp) =>
    void actions
      .boolean(group, op)
      .then(() => toast.success(t.partMenu.booleanDone))
      .catch(fail);

  const mirror = (i: number) => {
    if (!object) return;
    const axes = [...(object.placement.axes ?? [1, 1, 1])] as [number, number, number];
    axes[i] = -axes[i]!;
    actions.place(object.id, { ...object.placement, axes });
  };

  return (
    <DropdownMenu open={open} onOpenChange={(o) => !o && onClose()} modal={false}>
      {/* The anchor goes on the body: a transformed parent would otherwise move a fixed element. */}
      {createPortal(
        <DropdownMenuTrigger asChild>
          <span aria-hidden="true" className="pointer-events-none fixed size-px" style={{ left: at?.x ?? 0, top: at?.y ?? 0 }} />
        </DropdownMenuTrigger>,
        document.body,
      )}
      {object && (
        <DropdownMenuContent
          align="start"
          side="right"
          sideOffset={2}
          collisionPadding={8}
          aria-label={t.partMenu.label(object.name)}
          className="max-h-(--radix-dropdown-menu-content-available-height) w-72 overflow-y-auto"
        >
          <DropdownMenuLabel className="truncate">{ids.length > 1 ? t.partMenu.several(object.name, ids.length - 1) : object.name}</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => void actions.duplicateMany(ids)}>
            <Copy />
            {t.partMenu.clone}
            <DropdownMenuShortcut>{mod}D</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void actions.fillPlate(object.id).then((n) => toast(t.partMenu.filled(n)))}>
            <LayoutGrid />
            {t.partMenu.fill}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => actions.fitToBed(object.id)}>
            <Maximize2 />
            {t.partMenu.fit}
          </DropdownMenuItem>

          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              const bed = state.setup ? bedOf(state.setup.machine) : ([0, 0] as [number, number]);
              actions.place(object.id, { ...object.placement, x: bed[0] / 2, y: bed[1] / 2 });
            }}
          >
            <Crosshair />
            {t.partMenu.center}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => toast.success(t.assistant.toasts.oriented(actions.autoOrient(ids)))}>
            <Wand2 />
            {t.partMenu.orient}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => dispatch({ type: "setTool", tool: "layFace" })}>
            <ArrowDownToLine />
            {t.partMenu.layFace}
            <DropdownMenuShortcut>F</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => dispatch({ type: "setTool", tool: "cut" })}>
            <Scissors />
            {t.partMenu.cut}
            <DropdownMenuShortcut>C</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void splitWithToast(object, actions.split)}>
            <Shapes />
            {t.partMenu.split}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() =>
              void actions
                .splitToParts(object.id)
                .then((n) => n > 1 && toast.success(t.partMenu.splitPartsDone(n)))
                .catch((e: unknown) => (asAppError(e).code === "splitOnePiece" ? toast(t.split.onePiece) : fail(e)))
            }
          >
            <Shapes />
            {t.partMenu.splitParts}
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Combine />
              {t.partMenu.boolean}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-72">
              {group.length < 2 ? (
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{t.partMenu.booleanNeedsTwo}</DropdownMenuLabel>
              ) : (
                <>
                  <DropdownMenuItem onSelect={() => runBoolean("union")}>{t.partMenu.booleanOps.union}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => runBoolean("subtract")}>{t.partMenu.booleanOps.subtract(object.name)}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => runBoolean("intersect")}>{t.partMenu.booleanOps.intersect}</DropdownMenuItem>
                </>
              )}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {solidVolumes && (
            <DropdownMenuItem
              title={t.partMenu.applyVolumesHint}
              onSelect={() =>
                void actions
                  .applyVolumes(object.id)
                  .then(() => toast.success(t.partMenu.volumesApplied))
                  .catch(fail)
              }
            >
              <Merge />
              {t.partMenu.applyVolumes}
            </DropdownMenuItem>
          )}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <FlipHorizontal2 />
              {t.partMenu.mirror}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {(["X", "Y", "Z"] as const).map((axis, i) => (
                <DropdownMenuItem key={axis} onSelect={() => mirror(i)}>
                  {t.partMenu.mirrorAxis(axis)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem onSelect={() => dispatch({ type: "removeMany", ids })}>
            <Trash2 />
            {t.partMenu.delete}
            <DropdownMenuShortcut>⌫</DropdownMenuShortcut>
          </DropdownMenuItem>

          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem
            checked={object.printable !== false}
            onCheckedChange={(on) => dispatch({ type: "setPrintable", ids, printable: on === true })}
          >
            {t.partMenu.printable}
          </DropdownMenuCheckboxItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Disc3 />
              {t.partMenu.filament}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {(severalFilaments(state) ? state.slots : state.slots.slice(0, 1)).map((slot, i) => (
                <DropdownMenuItem key={i} onSelect={() => dispatch({ type: "setObjectFilament", ids, filament: i + 1 })}>
                  <span aria-hidden="true" className="size-3 rounded-full ring-1 ring-border-strong" style={{ background: slot.color }} />
                  {t.partMenu.slot(i + 1, slot.filament.replace(/ @.*$/, ""))}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <LayoutPanelLeft />
              {t.partMenu.plate}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {Array.from({ length: plates }, (_, i) => (
                <DropdownMenuItem key={i} disabled={i === state.plate} onSelect={() => dispatch({ type: "moveToPlate", ids, plate: i })}>
                  {t.partMenu.plateN(i + 1)}
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem onSelect={() => dispatch({ type: "moveToPlate", ids, plate: plates })}>{t.partMenu.newPlate}</DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>

          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => actions.convertUnits(object.id, 25.4)}>
            <Ruler />
            {t.partMenu.inches}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => actions.convertUnits(object.id, 1000)}>
            <Ruler />
            {t.partMenu.meters}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void saveWithToast(() => actions.exportPlate(ids), t.partMenu.exported)}>
            <FileDown />
            {t.partMenu.exportStl}
          </DropdownMenuItem>

          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Triangle />
              {t.partMenu.simplify}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{t.partMenu.simplifyHint(object.report.triangleCount)}</DropdownMenuLabel>
              {SIMPLIFY_SHARES.map((share) => (
                <DropdownMenuItem
                  key={share}
                  onSelect={() =>
                    void actions
                      .simplifyModel(object.id, share)
                      .then((r) => r && toast.success(t.partMenu.simplified(r[0], r[1])))
                      .catch((e: unknown) => toast.error(errorMessage(asAppError(e))))
                  }
                >
                  {t.partMenu.keepShare(Math.round(share * 100))}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem
            disabled={!object.source}
            onSelect={() =>
              void actions
                .reloadModel(object.id)
                .then(() => toast.success(t.partMenu.reloaded))
                .catch((e: unknown) => toast.error(errorMessage(asAppError(e))))
            }
          >
            <RefreshCw />
            {t.partMenu.reload}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() =>
              void actions
                .replaceModel(object.id)
                .then((done) => done && toast.success(t.partMenu.replaced))
                .catch((e: unknown) => toast.error(errorMessage(asAppError(e))))
            }
          >
            <FileInput />
            {t.partMenu.replace}
          </DropdownMenuItem>

          <DropdownMenuSeparator />
          {VOLUME_ENTRIES.map(({ label, kind }) => (
            <DropdownMenuSub key={kind}>
              <DropdownMenuSubTrigger>
                <PackagePlus />
                {t.partMenu[label]}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {VOLUME_SHAPES.map((shape) => (
                  <DropdownMenuItem key={shape} onSelect={() => addVolume(kind, shape)}>
                    {t.extras.shapes[shape]}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuItem onSelect={() => addVolume(kind, "file")}>{t.extras.fromFile}</DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ))}
          <DropdownMenuItem onSelect={() => onText(object.id)}>
            <Type />
            {t.partMenu.text}
            <DropdownMenuShortcut>T</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onExtras({ id: object.id, tab: "ranges" })}>
            <Layers />
            {t.partMenu.heightRange}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onExtras({ id: object.id, tab: "layers" })}>
            <Waves />
            {t.partMenu.variableLayer}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onExtras({ id: object.id, tab: "settings" })}>
            <SlidersHorizontal />
            {t.partMenu.process}
          </DropdownMenuItem>
          <PluginEntries part={object.id} />
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  );
}

/** What plugins do with one part. */
function PluginEntries({ part }: { part: number }) {
  const entries = (usePlugins().plugins ?? []).flatMap((p) =>
    p.enabled ? p.manifest.contributes.commands.filter((c) => c.where.includes("part")).map((command) => ({ plugin: p.manifest, command })) : [],
  );
  if (entries.length === 0) return null;
  return (
    <>
      <DropdownMenuSeparator />
      {entries.map(({ plugin, command }) => (
        <DropdownMenuItem key={`${plugin.id}:${command.id}`} onSelect={() => void pluginHost.runCommand(plugin.id, command.id, part)}>
          <Blocks />
          {command.title}
        </DropdownMenuItem>
      ))}
    </>
  );
}
