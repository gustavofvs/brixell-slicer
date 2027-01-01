import { Box, Cone, Cylinder, Plus, Torus } from "@/components/icons";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { settingTexts, t } from "@/i18n";
import { getLocale } from "@/lib/locale";
import { asAppError } from "../api";
import { errorMessage } from "../errors";
import { useSlicer } from "../SlicerContext";
import { severalFilaments, VOLUME_KINDS, type HeightRange, type ObjectExtras, type ObjectVolume, type PlateObject, type VolumeKind } from "../state";
import type { PrimitiveKind, SettingDef, SettingValue } from "../types";
import { volumeColor } from "../volumes";
import { LayerHeights } from "./LayerHeights";
import { NumberField } from "./NumberField";
import { SlotSelect } from "./SlotSelect";
import { SettingRow } from "./sidebar/SettingRow";

export type ExtrasTab = "settings" | "ranges" | "layers" | "volumes";

export interface ExtrasTarget {
  id: number;
  tab: ExtrasTab;
}

/**
 * Settings one part, a band of its height or a modifier may change: the
 * ones about how its own walls and fill print. Same list as the Brixell
 * engine's REGION_KEYS; the rest belong to the whole plate.
 */
export const OBJECT_SETTINGS = new Set([
  "wall_loops",
  "top_shell_layers",
  "bottom_shell_layers",
  "top_shell_thickness",
  "bottom_shell_thickness",
  "sparse_infill_density",
  "sparse_infill_pattern",
  "infill_direction",
  "solid_infill_direction",
  "top_surface_pattern",
  "bottom_surface_pattern",
  "internal_solid_infill_pattern",
  "infill_wall_overlap",
  "infill_anchor",
  "infill_anchor_max",
  "minimum_sparse_infill_area",
  "ensure_vertical_shell_thickness",
  "bridge_angle",
  "bridge_density",
  "bridge_flow",
  "internal_bridge_angle",
  "internal_bridge_density",
  "internal_bridge_flow",
  "top_solid_infill_flow_ratio",
  "bottom_solid_infill_flow_ratio",
  "print_flow_ratio",
  "outer_wall_speed",
  "inner_wall_speed",
  "sparse_infill_speed",
  "internal_solid_infill_speed",
  "top_surface_speed",
  "gap_infill_speed",
  "bridge_speed",
  "internal_bridge_speed",
  "enable_overhang_speed",
  "overhang_1_4_speed",
  "overhang_2_4_speed",
  "overhang_3_4_speed",
  "overhang_4_4_speed",
  "outer_wall_acceleration",
  "inner_wall_acceleration",
  "sparse_infill_acceleration",
  "internal_solid_infill_acceleration",
  "top_surface_acceleration",
  "bridge_acceleration",
  "ironing_type",
  "ironing_flow",
  "ironing_spacing",
  "ironing_speed",
  "ironing_angle",
  "ironing_inset",
  "fuzzy_skin",
  "fuzzy_skin_thickness",
  "fuzzy_skin_point_distance",
  "fuzzy_skin_first_layer",
  "seam_position",
  "wall_direction",
  "wall_sequence",
  "is_infill_first",
  "gap_fill_target",
  "line_width",
  "outer_wall_line_width",
  "inner_wall_line_width",
  "sparse_infill_line_width",
  "internal_solid_infill_line_width",
  "top_surface_line_width",
  "only_one_wall_first_layer",
  "xy_contour_compensation",
  "xy_hole_compensation",
  "min_bead_width",
  "min_feature_size",
]);

/** Of those, what only the walls follow. A modifier changes the fill, so there it has nothing to say (the engine's WALL_KEYS). */
const WALL_SETTINGS = new Set([
  "wall_loops",
  "outer_wall_speed",
  "inner_wall_speed",
  "enable_overhang_speed",
  "overhang_1_4_speed",
  "overhang_2_4_speed",
  "overhang_3_4_speed",
  "overhang_4_4_speed",
  "outer_wall_acceleration",
  "inner_wall_acceleration",
  "fuzzy_skin",
  "fuzzy_skin_thickness",
  "fuzzy_skin_point_distance",
  "fuzzy_skin_first_layer",
  "seam_position",
  "wall_direction",
  "wall_sequence",
  "is_infill_first",
  "outer_wall_line_width",
  "inner_wall_line_width",
  "only_one_wall_first_layer",
  "xy_contour_compensation",
  "xy_hole_compensation",
  "min_bead_width",
  "min_feature_size",
]);

const SHAPES = [
  { kind: "cube", icon: Box },
  { kind: "cylinder", icon: Cylinder },
  { kind: "sphere", icon: Torus },
  { kind: "cone", icon: Cone },
] as const satisfies { kind: PrimitiveKind; icon: typeof Box }[];

/** A part's own settings, height bands and attached volumes, like Orca's object list. */
export function ObjectExtrasDialog({ target, onClose }: { target: ExtrasTarget | null; onClose: () => void }) {
  const { state } = useSlicer();
  const object = target ? state.objects.find((o) => o.id === target.id) : undefined;
  return (
    <Dialog open={object !== undefined} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="h-[min(720px,88vh)] w-[min(760px,94vw)]">
        {object && target && <Editor key={`${object.id}:${target.tab}`} object={object} tab={target.tab} />}
      </DialogContent>
    </Dialog>
  );
}

function Editor({ object, tab: firstTab }: { object: PlateObject; tab: ExtrasTab }) {
  const { state, dispatch } = useSlicer();
  const [tab, setTab] = useState<ExtrasTab>(firstTab);
  const setup = state.setup;
  const process = setup?.processes.find((p) => p.name === state.process);
  const plateValue = (id: string): SettingValue | undefined => state.overrides[id] ?? process?.values[id];
  const defs = (setup?.settings ?? []).filter((d) => OBJECT_SETTINGS.has(d.id));
  const set = (extras: ObjectExtras) => dispatch({ type: "setObjectExtras", id: object.id, extras });

  return (
    <Tabs value={tab} onValueChange={(v) => setTab(v as ExtrasTab)} className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-col gap-3 pt-6 pr-16 pb-3 pl-6">
        <div>
          <DialogTitle className="truncate">{object.name}</DialogTitle>
          <DialogDescription>{t.extras.description}</DialogDescription>
        </div>
        <TabsList className="w-fit">
          <TabsTrigger value="settings" className="px-3">
            {t.extras.tabs.settings}
          </TabsTrigger>
          <TabsTrigger value="ranges" className="px-3">
            {t.extras.tabs.ranges}
          </TabsTrigger>
          <TabsTrigger value="layers" className="px-3">
            {t.extras.tabs.layers}
          </TabsTrigger>
          <TabsTrigger value="volumes" className="px-3">
            {t.extras.tabs.volumes}
            {(object.volumes?.length ?? 0) > 0 && <span className="text-xs tabular-nums">{object.volumes?.length}</span>}
          </TabsTrigger>
        </TabsList>
      </header>
      <ScrollArea className="min-h-0 flex-1">
        <div className="px-6 py-4">
          <TabsContent value="settings">
            <p className="mb-3 text-xs text-muted-foreground">{t.extras.settingsHint}</p>
            <SettingsList defs={defs} values={object.settings ?? {}} base={plateValue} onChange={(settings) => set({ settings })} />
          </TabsContent>
          <TabsContent value="ranges">
            <Ranges object={object} defs={defs} base={(id) => object.settings?.[id] ?? plateValue(id)} onChange={(ranges) => set({ ranges })} />
          </TabsContent>
          <TabsContent value="layers">
            <LayerHeights object={object} />
          </TabsContent>
          <TabsContent value="volumes">
            <Volumes object={object} defs={defs.filter((d) => !WALL_SETTINGS.has(d.id))} base={(id) => object.settings?.[id] ?? plateValue(id)} onChange={(volumes) => set({ volumes })} />
          </TabsContent>
        </div>
      </ScrollArea>
    </Tabs>
  );
}

/** Changed settings, each with its explanation, and a picker to change one more. */
function SettingsList({
  defs,
  values,
  base,
  onChange,
}: {
  defs: SettingDef[];
  values: Record<string, SettingValue>;
  base: (id: string) => SettingValue | undefined;
  onChange: (values: Record<string, SettingValue>) => void;
}) {
  const shown = defs.filter((d) => d.id in values);
  const left = defs.filter((d) => !(d.id in values));
  const label = (id: string) => settingTexts[id]?.label ?? id;
  return (
    <div className="flex flex-col gap-2">
      {shown.length > 0 && (
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
          {shown.map((d) => (
            <SettingRow
              key={d.id}
              def={d}
              value={values[d.id]}
              modified
              onChange={(v) => onChange({ ...values, [d.id]: v })}
              onReset={() => {
                const next = { ...values };
                delete next[d.id];
                onChange(next);
              }}
            />
          ))}
        </div>
      )}
      <Select
        value=""
        onValueChange={(id) => {
          const start = base(id);
          if (start !== undefined) onChange({ ...values, [id]: start });
        }}
      >
        <SelectTrigger aria-label={t.extras.addSetting} className="w-fit gap-2">
          <Plus className="size-4" />
          <SelectValue placeholder={t.extras.addSetting} />
        </SelectTrigger>
        <SelectContent className="max-h-80">
          {left
            .slice()
            .sort((a, b) => label(a.id).localeCompare(label(b.id), getLocale()))
            .map((d) => (
              <SelectItem key={d.id} value={d.id}>
                {label(d.id)}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function Ranges({
  object,
  defs,
  base,
  onChange,
}: {
  object: PlateObject;
  defs: SettingDef[];
  base: (id: string) => SettingValue | undefined;
  onChange: (ranges: HeightRange[]) => void;
}) {
  const ranges = object.ranges ?? [];
  const height = Math.round(object.footprint.height * 100) / 100;
  const put = (i: number, patch: Partial<HeightRange>) => onChange(ranges.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const add = () => {
    const from = ranges.at(-1)?.to ?? 0;
    const to = Math.min(height, from + Math.max(1, Math.round(height / 4)));
    onChange([...ranges, { from: Math.min(from, height), to, settings: {} }]);
  };
  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-muted-foreground">{t.extras.rangesHint}</p>
      {ranges.map((r, i) => (
        <section key={i} aria-label={t.extras.rangeLabel(r.from, r.to)} className="flex flex-col gap-3 rounded-3xl bg-foreground/[0.04] p-4">
          <div className="flex flex-wrap items-end gap-3">
            <NumberField label={t.extras.from} value={r.from} min={0} max={height} step={0.2} unit="mm" onCommit={(v) => put(i, { from: Math.min(v, r.to) })} />
            <NumberField label={t.extras.to} value={r.to} min={0} max={height} step={0.2} unit="mm" onCommit={(v) => put(i, { to: Math.max(v, r.from) })} />
            <Button variant="ghost" size="sm" className="ml-auto hover:text-destructive" onClick={() => onChange(ranges.filter((_, k) => k !== i))}>
              {t.extras.remove}
            </Button>
          </div>
          <SettingsList defs={defs} values={r.settings} base={base} onChange={(settings) => put(i, { settings })} />
        </section>
      ))}
      <Button variant="secondary" size="sm" className="w-fit" onClick={add}>
        {t.extras.addRange}
      </Button>
    </div>
  );
}

function Volumes({
  object,
  defs,
  base,
  onChange,
}: {
  object: PlateObject;
  defs: SettingDef[];
  base: (id: string) => SettingValue | undefined;
  onChange: (volumes: ObjectVolume[]) => void;
}) {
  const { state } = useSlicer();
  const several = severalFilaments(state);
  const volumes = object.volumes ?? [];
  const put = (i: number, patch: Partial<ObjectVolume>) => onChange(volumes.map((v, k) => (k === i ? { ...v, ...patch } : v)));
  const axes = ["X", "Y", "Z"] as const;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-muted-foreground">{t.extras.volumesHint}</p>
      {volumes.map((v, i) => (
        <section key={v.id} aria-label={v.name} className="flex flex-col gap-3 rounded-3xl bg-foreground/[0.04] p-4">
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className="size-2.5 rounded-full" style={{ background: volumeColor(object, v, state.slots.map((s) => s.color)) }} />
            <Select value={v.kind} onValueChange={(kind) => put(i, { kind: kind as VolumeKind, settings: kind === "modifier" ? v.settings : {} })}>
              <SelectTrigger aria-label={t.extras.kindLabel} className="w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {VOLUME_KINDS.map((k) => (
                  <SelectItem key={k} value={k}>
                    {t.extras.kinds[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{v.name}</span>
            <Button variant="ghost" size="sm" className="hover:text-destructive" onClick={() => onChange(volumes.filter((_, k) => k !== i))}>
              {t.extras.remove}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t.extras.kindHelp[v.kind]}</p>
          {several && (v.kind === "part" || v.kind === "modifier") && (
            <div className="flex items-center gap-3">
              <span className="text-xs font-medium text-muted-foreground">{t.extras.filament}</span>
              <SlotSelect value={v.filament} own={object.filament} slots={state.slots} label={t.extras.filamentOf(v.name)} onChange={(filament) => put(i, { filament })} />
            </div>
          )}
          <div className="grid grid-cols-3 gap-2">
            {axes.map((a, k) => (
              <NumberField
                key={`o${a}`}
                label={t.extras.offset(a)}
                value={v.offset[k]!}
                step={1}
                unit="mm"
                onCommit={(n) => put(i, { offset: v.offset.map((x, j) => (j === k ? n : x)) as [number, number, number] })}
              />
            ))}
            {axes.map((a, k) => (
              <NumberField
                key={`r${a}`}
                label={t.extras.rotation(a)}
                value={v.rotation[k]!}
                step={15}
                unit="°"
                onCommit={(n) => put(i, { rotation: v.rotation.map((x, j) => (j === k ? n : x)) as [number, number, number] })}
              />
            ))}
            {axes.map((a, k) => (
              <NumberField
                key={`s${a}`}
                label={t.extras.size(a)}
                value={Math.round(v.scale[k]! * 1000) / 10}
                min={1}
                max={10000}
                step={10}
                unit="%"
                onCommit={(n) => put(i, { scale: v.scale.map((x, j) => (j === k ? n / 100 : x)) as [number, number, number] })}
              />
            ))}
          </div>
          {v.kind === "modifier" && <SettingsList defs={defs} values={v.settings} base={base} onChange={(settings) => put(i, { settings })} />}
        </section>
      ))}
      <AddVolume object={object} />
    </div>
  );
}

function AddVolume({ object }: { object: PlateObject }) {
  const { actions } = useSlicer();
  const [kind, setKind] = useState<VolumeKind>("modifier");
  const add = (shape: PrimitiveKind | "file") =>
    void actions.addVolume(object.id, kind, shape).catch((e: unknown) => toast.error(errorMessage(asAppError(e))));
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-dashed border-border p-3">
      <Select value={kind} onValueChange={(k) => setKind(k as VolumeKind)}>
        <SelectTrigger aria-label={t.extras.kindLabel} className="w-56">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {VOLUME_KINDS.map((k) => (
            <SelectItem key={k} value={k}>
              {t.extras.kinds[k]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {SHAPES.map(({ kind: shape, icon: Icon }) => (
        <Button key={shape} variant="secondary" size="sm" onClick={() => add(shape)}>
          <Icon />
          {t.extras.shapes[shape]}
        </Button>
      ))}
      <Button variant="secondary" size="sm" onClick={() => add("file")}>
        {t.extras.fromFile}
      </Button>
    </div>
  );
}
