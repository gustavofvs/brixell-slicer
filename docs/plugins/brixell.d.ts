/**
 * Types of the `brixell` object plugins use. For your editor: put this file next
 * to your `main.js` and start it with `/// <reference path="./brixell.d.ts" />`.
 * What each part does is in reference.md.
 */

type BrixellValue = string | number | boolean;
type BrixellMaybe<T> = T | Promise<T>;
/** By the keys in `plugin.json`, without the secrets. */
type BrixellSettings = Readonly<Record<string, any>>;

interface BrixellPlugin {
  /** Runs once, when the plugin is first needed. */
  start?(): BrixellMaybe<void>;
  /** The person changed a setting. `brixell.settings` already has the new values. */
  settingsChanged?(settings: BrixellSettings): BrixellMaybe<void>;

  /** By the id in `contributes.commands`. `part` comes from the right-click menu of a part. */
  commands?: Record<string, (input: { part?: number }) => BrixellMaybe<void>>;

  /** By the id in `contributes.printModes`. */
  printModes?: Record<string, BrixellPrintMode>;

  /** Needs `beforeSlice` in `contributes.hooks`. */
  beforeSlice?(context: BrixellSliceContext): BrixellMaybe<{ settings?: Record<string, BrixellValue>; stop?: string } | void>;
  /** Needs `afterSlice` in `contributes.hooks`. */
  afterSlice?(result: BrixellSliceResult): BrixellMaybe<void>;
  /** Needs `gcode` in `contributes.hooks`. Give back the whole text, or nothing to leave it. */
  gcode?(text: string, context: { settings: BrixellSettings }): BrixellMaybe<string | void>;

  /** By the id in `contributes.panels`. */
  panels?: Record<
    string,
    {
      render(): BrixellMaybe<BrixellNode | BrixellNode[]>;
      /** A button was pressed or a field changed. The panel is drawn again after it. */
      on?(event: { id: string; value?: any }): BrixellMaybe<void>;
    }
  >;

  /** By the id in `contributes.importers`. `name` has no extension. */
  importers?: Record<string, (file: { name: string; bytes: ArrayBuffer }) => BrixellMaybe<BrixellShape | BrixellShape[]>>;

  printer?: {
    connect?(): BrixellMaybe<void>;
    disconnect?(): BrixellMaybe<void>;
    /** Nothing means "no news yet". */
    status(): BrixellMaybe<BrixellPrinterStatus | undefined>;
    /** Sends the file and starts it. */
    print(job: BrixellJob): BrixellMaybe<BrixellPrinterStatus | void>;
    command?(name: "pause" | "resume" | "stop", value?: undefined): BrixellMaybe<BrixellPrinterStatus | void>;
    command?(name: "setTemperature", value: { part: "nozzle" | "bed" | "chamber"; celsius: number }): BrixellMaybe<BrixellPrinterStatus | void>;
    command?(name: "setLight", value: boolean): BrixellMaybe<BrixellPrinterStatus | void>;
    message?(message: BrixellMessage): BrixellMaybe<BrixellPrinterStatus | void>;
  };

  /** MQTT messages, for a plugin that is not a printer. */
  message?(message: BrixellMessage): BrixellMaybe<void>;
}

interface BrixellPrintMode {
  /** Print settings to use while the mode is on. Needs `settings.edit`. */
  settings?(settings: BrixellSettings, context: BrixellSliceContext): BrixellMaybe<Record<string, BrixellValue> | void>;
  /** The lines to print instead, or nothing to leave the layer. Needs `layers: true` and `toolpaths`. */
  layer?(layer: BrixellLayer, context: { print: BrixellPrint; settings: BrixellSettings }): BrixellMaybe<BrixellPath[] | void>;
}

interface BrixellSliceContext {
  /** Print settings by id. Only with `plate.read` or `settings.edit`, like the rest of it. */
  process?: Record<string, BrixellValue>;
  printer?: BrixellPrinterFacts | null;
  /** How many parts are being sliced. */
  parts?: number;
}

interface BrixellSliceResult {
  printSeconds: number;
  layerCount: number;
  gramsPerFilament: number[];
  mmPerFilament: number[];
  filamentChanges: number;
  height: number;
}

type BrixellFeature =
  | "outerWall"
  | "innerWall"
  | "overhangWall"
  | "sparseInfill"
  | "solidInfill"
  | "topSurface"
  | "bottomSurface"
  | "bridge"
  | "internalBridge"
  | "gapFill"
  | "ironing"
  | "skirt"
  | "brim"
  | "support"
  | "supportInterface"
  | "primeTower";

interface BrixellPath {
  feature: BrixellFeature;
  /** `x0, y0, x1, y1, …` in mm. A closed loop repeats its first point. */
  points: number[];
  /** Of the line, mm. */
  width: number;
  /** 1 pushes what the engine would. */
  flow?: number;
  /** mm/s. Left out, the feature's own. */
  speed?: number;
  /** Part fan, %. Left out, the layer's. */
  fan?: number;
  /** Height of each point over the layer, mm. */
  z?: number[];
  /** Index in `print.objects`. */
  object: number;
  /** Which line of the layer it was. Keep it on changed lines, leave it out on new ones. */
  from?: number;
}

interface BrixellLayer {
  /** From 0. */
  index: number;
  z: number;
  /** Thickness, mm. */
  height: number;
  /** Borders of the parts at this layer: outer ones counter-clockwise, holes clockwise. */
  outline: number[][];
  /** The same for the layer under it. */
  below: number[][];
  paths: BrixellPath[];
}

interface BrixellPrint {
  layerCount: number;
  nozzle: number;
  /** `[min x, min y, max x, max y]` */
  bed: [number, number, number, number];
  maxHeight: number;
  objects: string[];
}

/** Triangles counter-clockwise seen from outside, in mm. Without `triangles`, every three points are one. */
interface BrixellShape {
  name?: string;
  positions: Float32Array | number[];
  triangles?: Uint32Array | number[];
}

interface BrixellPrinterFacts {
  name: string;
  vendor: string;
  model: string;
  nozzle: number;
  bed: [number, number];
  maxHeight: number;
}

interface BrixellPart {
  id: number;
  name: string;
  x: number;
  y: number;
  rotation: [number, number, number];
  scale: number;
  /** Width, depth and height as it lies on the plate, mm. */
  size: [number, number, number];
  filament: number;
  triangles: number;
  /** mm³ */
  volume: number;
  selected: boolean;
}

interface BrixellField {
  type: "text" | "number" | "toggle" | "choice";
  label: string;
  help?: string;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: { value: string; label: string }[];
}

type BrixellNode =
  | string
  | { type: "text"; text: string; tone?: "normal" | "muted" | "good" | "warning" | "bad" }
  | { type: "heading"; text: string }
  | { type: "value"; label: string; value: string | number }
  /** 0 to 100. */
  | { type: "progress"; label?: string; value: number }
  | { type: "row"; children: BrixellNode[] }
  | { type: "separator" }
  | { type: "button"; id: string; label: string; primary?: boolean; disabled?: boolean }
  | { type: "field"; id: string; field: BrixellField; value: BrixellValue };

interface BrixellPrinterStatus {
  state: "offline" | "idle" | "preparing" | "printing" | "paused" | "finished" | "error";
  /** 0 to 100. */
  progress?: number;
  remainingSeconds?: number;
  layer?: number;
  layers?: number;
  nozzle?: number | { now: number; target?: number };
  bed?: number | { now: number; target?: number };
  chamber?: number | { now: number; target?: number };
  light?: boolean;
  /** Name of what it is printing. */
  job?: string;
  /** Something the person should know. */
  message?: string;
}

/** A sliced plate, ready for the printer. The app holds the file; `upload` and `http` send it. */
interface BrixellJob {
  id: string;
  /** Safe for any printer: plain letters, digits, `-`, `_` and the extension. */
  fileName: string;
  name: string;
  sizeBytes: number;
  md5: string;
  /** Answers to `printOptions`. */
  options: Record<string, boolean>;
  printSeconds: number;
  layerCount: number;
  gramsPerFilament: number[];
}

interface BrixellMessage {
  /** Id of the connection. */
  connection: string;
  topic: string;
  payload: string;
}

interface BrixellAnswer {
  status: number;
  /** The status is from 200 to 299. */
  ok: boolean;
  contentType: string;
  /** Empty when the answer is not text; then it is in `base64`. */
  text: string;
  base64?: string;
  json(): any;
}

declare const brixell: {
  /** Call it once, right away, with everything the plugin does. */
  register(plugin: BrixellPlugin): void;
  /** The person's settings by key, without the secrets. */
  readonly settings: BrixellSettings;
  /** The app's language, such as `en-US` or `pt-BR`. From version 0.5.0. */
  readonly language: string;
  log(...values: unknown[]): void;
  notify(message: string, kind?: "info" | "success" | "warning" | "error"): Promise<void>;
  /** `null` when the person closes it. */
  ask(question: {
    title: string;
    text?: string;
    button?: string;
    fields: (BrixellField & { key: string; default?: BrixellValue })[];
  }): Promise<Record<string, any> | null>;
  confirm(question: string | { title: string; text?: string; button?: string }): Promise<boolean>;

  /** Kept between sessions, up to 1 MB in all. */
  storage: {
    get(key: string): Promise<any>;
    set(key: string, value: unknown): Promise<void>;
    remove(key: string): Promise<void>;
  };

  plate: {
    printer(): Promise<BrixellPrinterFacts | null>;
    parts(): Promise<BrixellPart[]>;
    /** The part's shape where it is on the plate. */
    mesh(id: number): Promise<{ name: string; positions: Float32Array; triangles: Uint32Array }>;
    /** Gives the new part's id. With `replace`, the shape is in plate coordinates and takes that part's place. */
    add(shape: BrixellShape, options?: { name?: string; replace?: number }): Promise<number>;
    move(id: number, to: { x?: number; y?: number; rotation?: [number, number, number]; scale?: number }): Promise<void>;
    duplicate(id: number): Promise<number | null>;
    remove(id: number): Promise<void>;
    arrange(): Promise<void>;
  };
  process: {
    get(): Promise<Record<string, BrixellValue>>;
    set(values: Record<string, BrixellValue>): Promise<void>;
  };
  /** Slices the plate. `null` when there was nothing to slice or the person cancelled. */
  slice(): Promise<BrixellSliceResult | null>;
  /** The G-code of the last slice. */
  gcode(): Promise<string>;

  files: {
    open(options?: { name?: string; extensions?: string[] }): Promise<{ name: string; bytes: ArrayBuffer } | null>;
    /** `false` when the person gives up. */
    save(name: string, data: string | Uint8Array | ArrayBuffer): Promise<boolean>;
  };
  /** Files of the plugin's own package. */
  asset: {
    bytes(path: string): Promise<ArrayBuffer>;
    text(path: string): Promise<string>;
  };

  http(
    connection: string,
    request?: {
      method?: string;
      /** Starts with `/`. */
      path?: string;
      headers?: Record<string, string>;
      body?: string;
      json?: unknown;
      /** A form. `file: "job"` is the print. */
      multipart?: { name: string; value?: string; file?: "job"; fileName?: string }[];
      /** The job, when `multipart` sends it. */
      job?: BrixellJob;
    },
  ): Promise<BrixellAnswer>;
  mqtt: {
    open(connection: string): Promise<void>;
    publish(connection: string, topic: string, payload: string | object): Promise<void>;
  };
  /** Sends the job by FTPS. */
  upload(connection: string, path: string, job: BrixellJob): Promise<void>;

  panel: {
    open(id: string): Promise<void>;
    /** Draws it again, if it is open. */
    update(id: string): Promise<void>;
  };
  geo: {
    length(points: number[]): number;
    /** The same line with points at most `step` mm apart. */
    split(points: number[], step: number): number[];
    inside(loops: number[][], x: number, y: number): boolean;
  };
};
