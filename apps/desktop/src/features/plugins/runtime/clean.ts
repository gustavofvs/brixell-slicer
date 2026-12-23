import type { SettingDef, SettingValue } from "../../slicer/types";
import {
  PRINTER_STATES,
  type AskField,
  type Heat,
  type Installed,
  type PanelNode,
  type PluginMesh,
  type PrinterState,
  type PrinterStatus,
  type Question,
} from "../types";

/**
 * Whatever a plugin says is checked here before the app uses it: a plugin may
 * be wrong or mean, and neither may break a screen.
 */

type Loose = Record<string, unknown>;

export const isLoose = (v: unknown): v is Loose => typeof v === "object" && v !== null && !Array.isArray(v);

export function text(v: unknown, max = 200): string {
  return typeof v === "string" || typeof v === "number" ? String(v).slice(0, max) : "";
}

const some = (v: unknown, max?: number) => text(v, max) || undefined;
const finite = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** Changed print settings, refused by name when the app does not have them or the value does not fit. */
export function printSettings(values: unknown, defs: SettingDef[]): Record<string, SettingValue> {
  if (values === undefined || values === null) return {};
  if (!isLoose(values)) throw new Error("print settings have to be an object");
  const out: Record<string, SettingValue> = {};
  for (const [id, value] of Object.entries(values)) {
    const kind = defs.find((d) => d.id === id)?.kind;
    if (!kind) throw new Error(`there is no print setting "${id}"`);
    const fits =
      kind.type === "toggle"
        ? typeof value === "boolean"
        : kind.type === "choice"
          ? typeof value === "string" && kind.options.includes(value)
          : finite(value) !== undefined &&
            (value as number) >= kind.min &&
            (value as number) <= kind.max &&
            (kind.type === "number" || Number.isInteger(value));
    if (!fits) throw new Error(`"${id}" cannot be ${JSON.stringify(value)}`);
    out[id] = value as SettingValue;
  }
  return out;
}

function askField(v: Loose): AskField {
  const type = (["text", "number", "toggle", "choice"] as const).find((k) => k === v.type) ?? "text";
  const options = (Array.isArray(v.options) ? v.options : [])
    .filter(isLoose)
    .slice(0, 100)
    .map((o) => ({ value: text(o.value), label: text(o.label) || text(o.value) }))
    // The menu takes no empty value.
    .filter((o) => o.value !== "");
  return {
    type,
    label: text(v.label, 80),
    help: some(v.help, 300),
    min: finite(v.min),
    max: finite(v.max),
    step: finite(v.step),
    unit: some(v.unit, 12),
    options,
  };
}

/** A value of the kind the field takes. */
export function fieldValue(field: Pick<AskField, "type" | "options" | "min">, v: unknown): SettingValue {
  switch (field.type) {
    case "number":
      return finite(v) ?? field.min ?? 0;
    case "toggle":
      return v === true;
    case "choice":
      return (field.options ?? []).find((o) => o.value === v)?.value ?? field.options?.[0]?.value ?? "";
    default:
      return text(v, 1000);
  }
}

export function question(v: unknown): Question {
  const q = isLoose(v) ? v : {};
  const seen = new Set<string>();
  const fields = (Array.isArray(q.fields) ? q.fields : [])
    .filter(isLoose)
    .slice(0, 30)
    .flatMap((f) => {
      const key = text(f.key, 40);
      if (!key || seen.has(key)) return [];
      seen.add(key);
      const field = askField(f);
      return [{ ...field, key, default: fieldValue(field, f.default) }];
    });
  return { title: text(q.title, 120), text: some(q.text, 1000), button: some(q.button, 40), fields };
}

const TONES = ["normal", "muted", "good", "warning", "bad"] as const;

/** The nodes of a panel; anything unknown is left out. */
export function panelNodes(v: unknown, depth = 0): PanelNode[] {
  const list = Array.isArray(v) ? v : v === undefined || v === null ? [] : [v];
  return list.slice(0, 200).flatMap((n): PanelNode[] => {
    if (typeof n === "string") return [{ type: "text", text: text(n, 2000) }];
    if (!isLoose(n)) return [];
    switch (n.type) {
      case "text":
        return [{ type: "text", text: text(n.text, 2000), tone: TONES.find((t) => t === n.tone) }];
      case "heading":
        return [{ type: "heading", text: text(n.text) }];
      case "value":
        return [{ type: "value", label: text(n.label), value: text(n.value) }];
      case "progress":
        return [{ type: "progress", label: some(n.label), value: Math.min(100, Math.max(0, finite(n.value) ?? 0)) }];
      case "separator":
        return [{ type: "separator" }];
      case "button":
        return n.id ? [{ type: "button", id: text(n.id), label: text(n.label, 60), primary: n.primary === true, disabled: n.disabled === true }] : [];
      case "field": {
        if (!n.id || !isLoose(n.field)) return [];
        const field = askField(n.field);
        return [{ type: "field", id: text(n.id), field, value: fieldValue(field, n.value) }];
      }
      case "row":
        return depth < 3 ? [{ type: "row", children: panelNodes(n.children, depth + 1) }] : [];
      default:
        return [];
    }
  });
}

function heat(v: unknown): Heat | undefined {
  if (typeof v === "number") return finite(v) === undefined ? undefined : { now: v };
  if (!isLoose(v)) return undefined;
  const now = finite(v.now);
  return now === undefined ? undefined : { now, target: finite(v.target) };
}

/** `null` when it says nothing about the printer. */
export function printerStatus(v: unknown): PrinterStatus | null {
  if (!isLoose(v)) return null;
  const state = PRINTER_STATES.find((s) => s === v.state);
  if (!state) throw new Error(`"${text(v.state)}" is not a state of a printer: use ${PRINTER_STATES.join(", ")}`);
  const progress = finite(v.progress);
  return {
    state: state as PrinterState,
    progress: progress === undefined ? undefined : Math.min(100, Math.max(0, progress)),
    remainingSeconds: finite(v.remainingSeconds),
    layer: finite(v.layer),
    layers: finite(v.layers),
    nozzle: heat(v.nozzle),
    bed: heat(v.bed),
    chamber: heat(v.chamber),
    light: typeof v.light === "boolean" ? v.light : undefined,
    job: some(v.job),
    message: some(v.message, 400),
  };
}

export function mesh(v: unknown): PluginMesh {
  const m = isLoose(v) ? v : {};
  if (!(m.positions instanceof Float32Array) || !(m.triangles instanceof Uint32Array)) throw new Error("a shape needs positions and triangles");
  if (m.positions.length % 3 !== 0 || m.triangles.length % 3 !== 0) throw new Error("positions and triangles come in threes");
  if (m.triangles.length === 0) throw new Error("the shape is empty");
  return { name: some(m.name, 80), positions: m.positions, triangles: m.triangles };
}

/** Whether turning it on or off changes what comes out of the slicer. */
export function changesPrints(p: Installed): boolean {
  const c = p.manifest.contributes;
  return p.modes.length > 0 || c.hooks.includes("beforeSlice") || c.hooks.includes("gcode");
}
