import type { SettingValue } from "../slicer/types";

/** Types mirrored from crates/plugins. */

export type Permission = "plate.read" | "plate.edit" | "settings.edit" | "toolpaths" | "gcode" | "files";

export interface PrintMode {
  id: string;
  name: string;
  description: string;
  layers: boolean;
}

export interface PluginCommand {
  id: string;
  title: string;
  where: "part"[];
}

export interface PluginSetting {
  key: string;
  type: "text" | "number" | "toggle" | "choice" | "host" | "secret";
  label: string;
  help?: string;
  required: boolean;
  default?: SettingValue;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: { value: string; label: string }[];
  /** Print mode it belongs to. */
  mode?: string;
}

export type PrinterFeature = "pause" | "resume" | "stop" | "setTemperature" | "setLight";

export interface PluginPrinter {
  name: string;
  jobFormat: "gcode" | "gcode.3mf";
  features: PrinterFeature[];
  printOptions: { id: string; label: string; default: boolean }[];
  pollSeconds: number;
}

export interface Manifest {
  id: string;
  name: string;
  version: string;
  description: string;
  /** Still being tried out. */
  beta?: boolean;
  /** What to be careful with. */
  caution?: string;
  author: { name: string; url?: string };
  license: string;
  repository?: string;
  icon?: string;
  permissions: Permission[];
  contributes: {
    printModes: PrintMode[];
    commands: PluginCommand[];
    panels: { id: string; title: string }[];
    importers: { id: string; name: string; extensions: string[] }[];
    hooks: ("beforeSlice" | "gcode" | "afterSlice")[];
    printer?: PluginPrinter;
  };
  settings: PluginSetting[];
}

export type PluginSource =
  | { type: "official" }
  | { type: "file" }
  | { type: "folder"; path: string }
  | { type: "github"; repository: string; path: string | null; commit: string };

export interface Installed {
  manifest: Manifest;
  official: boolean;
  /** One of ours, there to learn from. */
  example: boolean;
  enabled: boolean;
  source: PluginSource;
  /** Everything it asks for: permissions, `net:device`, `net:<site>`, `printer`. */
  grants: string[];
  /** Asked for and not accepted yet; it stays off until then. */
  missing: string[];
  modes: string[];
  settings: Record<string, SettingValue>;
  /** Why the app turned it off. */
  problem: string | null;
  compatible: boolean;
}

export interface Broken {
  id: string;
  code: string;
  detail: string;
}

/** A plugin the person is about to install. */
export interface Offer {
  manifest: Manifest;
  source: PluginSource;
  grants: string[];
  added: string[];
  installed: string | null;
}

export interface Listed {
  id: string;
  name: string;
  description: string;
  author: string;
  /** The author's public name in the community. */
  creator?: string;
  version: string;
  repository: string;
  path: string | null;
  commit: string;
  adds: string[];
  beta?: boolean;
}

export interface Catalog {
  plugins: Listed[];
  blocked: Record<string, string>;
}

/** A sliced plate made ready for a plugin's printer. */
export interface PluginJob {
  id: string;
  fileName: string;
  sizeBytes: number;
  md5: string;
}

/** A shape as plugins give and take it: `x, y, z, …` in mm and corners of triangles. */
export interface PluginMesh {
  name?: string;
  positions: Float32Array;
  triangles: Uint32Array;
}

/** Something a panel shows. Plugins describe panels as data; the app draws them. */
export type PanelNode =
  | { type: "text"; text: string; tone?: "normal" | "muted" | "good" | "warning" | "bad" }
  | { type: "heading"; text: string }
  | { type: "value"; label: string; value: string }
  | { type: "progress"; label?: string; value: number }
  | { type: "row"; children: PanelNode[] }
  | { type: "separator" }
  | { type: "button"; id: string; label: string; primary?: boolean; disabled?: boolean }
  | { type: "field"; id: string; field: AskField; value: SettingValue };

/** A question's field: a setting without the parts that only settings have. */
export type AskField = Pick<PluginSetting, "label" | "help" | "min" | "max" | "step" | "unit" | "options"> & {
  type: "text" | "number" | "toggle" | "choice";
};

export interface Question {
  title: string;
  text?: string;
  button?: string;
  fields: (AskField & { key: string; default?: SettingValue })[];
}

export const PRINTER_STATES = ["offline", "idle", "preparing", "printing", "paused", "finished", "error"] as const;
export type PrinterState = (typeof PRINTER_STATES)[number];

export interface Heat {
  now: number;
  target?: number;
}

export interface PrinterStatus {
  state: PrinterState;
  progress?: number;
  remainingSeconds?: number;
  layer?: number;
  layers?: number;
  nozzle?: Heat;
  bed?: Heat;
  chamber?: Heat;
  light?: boolean;
  job?: string;
  message?: string;
}
