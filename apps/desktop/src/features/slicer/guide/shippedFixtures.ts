/** Test helper: every printer in resources/profiles as the app sees it. A new brand's folder joins the tests by being there. */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { FilamentInfo, PrinterSetup, SettingDef, SettingValue, StrengthPreset } from "../types";

const ROOT = resolve(__dirname, "../../../../../..");
const PROFILES = join(ROOT, "resources/profiles");
type Raw = Record<string, unknown>;
type Kind = "machine" | "process" | "filament";

export interface Room {
  id: string;
  kind: "num" | "pct" | "int" | "toggle" | "choice";
  min?: number;
  max?: number;
  options?: string[];
}

/** Every setting with what it takes, from `crates/core/src/settings.rs`. */
export function rooms(): Room[] {
  const source = readFileSync(join(ROOT, "crates/core/src/settings.rs"), "utf8");
  const start = source.indexOf("pub static SETTINGS");
  const table = source.slice(start, source.indexOf("\n];", start));
  return [...table.matchAll(/\b(num|pct|int|toggle|choice)\(\s*"(\w+)",\s*\w+,\s*\w+,?\s*([^()]*)\)/g)].map(([, kind, id, rest]) => {
    const room: Room = { id: id!, kind: kind as Room["kind"] };
    if (kind === "choice") room.options = [...rest!.matchAll(/"([^"]*)"/g)].map((m) => m[1]!);
    else if (kind !== "toggle") [room.min, room.max] = rest!.split(",").map(Number) as [number, number];
    return room;
  });
}

const first = (v: unknown): string | undefined => (Array.isArray(v) ? (v[0] as string | undefined) : typeof v === "string" ? v : undefined);
const number = (v: unknown): number | undefined => {
  const n = parseFloat(first(v) ?? "");
  return Number.isFinite(n) ? n : undefined;
};

function load(dir: string) {
  const read = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Raw | Raw[];
  const all = { machine: new Map<string, Raw>(), process: new Map<string, Raw>(), filament: new Map<string, Raw>() };
  for (const kind of Object.keys(all) as Kind[]) {
    const list = join(dir, `${kind}.json`);
    const items = existsSync(list)
      ? (read(list) as Raw[])
      : readdirSync(join(dir, kind))
          .filter((f) => f.endsWith(".json"))
          .map((f) => read(join(dir, kind, f)) as Raw);
    for (const p of items) all[kind].set(p.name as string, p);
  }
  const whole = (kind: Kind, name: string): Raw => {
    const p = all[kind].get(name);
    if (!p) return {};
    const parents = [p.inherits as string | undefined, ...((p.include as string[] | undefined) ?? [])].filter((x): x is string => !!x);
    return Object.assign({}, ...parents.map((x) => whole(kind, x)), p) as Raw;
  };
  const usable = (kind: Kind) => [...all[kind].values()].filter((p) => p.instantiation !== "false" && existsSync(dir)).map((p) => whole(kind, p.name as string));
  // A model's own file has its photo and nozzles, not a printer to slice for.
  const machines = usable("machine").filter((m) => m.printer_model);
  return { machines, processes: usable("process"), filaments: usable("filament") };
}

const STRENGTHS: StrengthPreset[] = [
  { id: "light", values: { wall_loops: 2, sparse_infill_density: 10, sparse_infill_pattern: "lightning" } },
  { id: "standard", values: { sparse_infill_density: 15, sparse_infill_pattern: "cubic" } },
  { id: "strong", values: { wall_loops: 4, sparse_infill_density: 30, sparse_infill_pattern: "cubic" } },
];

export function shippedPrinters(): PrinterSetup[] {
  const all = rooms();
  const settings = all.map(({ id, kind }) => ({ id, group: "quality", kind: { type: kind } }) as unknown as SettingDef);
  const typed = (p: Raw) => {
    const out: Record<string, SettingValue> = {};
    for (const { id, kind } of all) {
      const text = first(p[id]);
      if (text === undefined || text === "") continue;
      if (kind === "toggle") out[id] = text === "1" || text === "true";
      else if (kind === "choice") out[id] = text;
      // A share of another setting: the app works it out, here it is left out.
      else if (kind !== "num" || !text.endsWith("%")) out[id] = parseFloat(text);
    }
    return out;
  };
  return readdirSync(PROFILES)
    .map((d) => join(PROFILES, d))
    .filter((d) => statSync(d).isDirectory())
    .flatMap((dir) => {
      const { machines, processes, filaments } = load(dir);
      const index = existsSync(join(dir, "printers.json")) ? (JSON.parse(readFileSync(join(dir, "printers.json"), "utf8")) as { models: Raw[] }).models : [];
      return machines.map((m): PrinterSetup => {
        const name = m.name as string;
        const fits = (p: Raw) => {
          const list = (p.compatible_printers as string[] | undefined) ?? [];
          return list.length === 0 || list.includes(name);
        };
        const model = index.find((x) => x.model === m.printer_model);
        const own = processes.filter(fits).map((p) => ({ name: p.name as string, layerHeight: number(p.layer_height) ?? 0.2, user: false, values: typed(p) }));
        const usual = first(m.default_print_profile) ?? "";
        return {
          machine: {
            name,
            model: m.printer_model,
            nozzleDiameter: number(m.nozzle_diameter),
            maxLayerHeight: number(m.max_layer_height),
            minLayerHeight: number(m.min_layer_height),
            maxSpeed: Math.min(number(m.machine_max_speed_x) ?? 0, number(m.machine_max_speed_y) ?? 0),
            maxAcceleration: number(m.machine_max_acceleration_x) ?? 0,
            changer: (model?.changer as string | null | undefined) ?? null,
            enclosed: model ? (model.enclosed as boolean) : m.printer_structure === "i3" ? false : null,
            nozzleHardness: { hardened_steel: 55, stainless_steel: 20, brass: 2 }[first(m.nozzle_type) ?? ""] ?? null,
          } as unknown as PrinterSetup["machine"],
          processes: own,
          defaultProcess: own.some((p) => p.name === usual) ? usual : (own[0]?.name ?? ""),
          filaments: filaments.filter(fits).map((f) => {
            const at = (key: string, below: number, above: number) => {
              const value = number(f[key]);
              return value === undefined ? {} : { [key]: { value, min: value - below, max: value + above } };
            };
            return {
              name: f.name,
              material: first(f.filament_type) ?? "PLA",
              needsHardness: number(f.required_nozzle_HRC) ?? 0,
              forSupports: first(f.filament_is_support) === "1",
              tunables: { ...at("nozzle_temperature", 10, 10), ...at("fan_max_speed", 100, 0), ...at("slow_down_layer_time", 0, 6), ...at("filament_max_volumetric_speed", 0, 0) },
            } as unknown as FilamentInfo;
          }),
          settings,
          strengths: STRENGTHS,
        } as unknown as PrinterSetup;
      });
    });
}
