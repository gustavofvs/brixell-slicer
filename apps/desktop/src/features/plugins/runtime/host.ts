import { listen } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { t } from "@/i18n";
import { onLocaleChange } from "@/i18n/language";
import { inDesktopApp } from "@/lib/tauri";
import { getLocale } from "@/lib/locale";
import { api, asAppError } from "../../slicer/api";
import { errorMessage } from "../../slicer/errors";
import { orientMatrix, placementMatrix, type Placement } from "../../slicer/geometry";
import type { Action, PlateObject, SlicerState } from "../../slicer/state";
import { effectiveValues } from "../../slicer/state";
import type { AppError, ModelInfo, SettingValue, SliceResult } from "../../slicer/types";
import { notePrint } from "../../learn/prints";
import { pluginApi } from "../api";
import type { Broken, Installed, PanelNode, Permission, PluginJob, PluginMesh, PrinterStatus, Question } from "../types";
import { inThisLanguage } from "./bundledTexts";
import { changesPrints, fieldValue, isLoose, mesh as readMesh, panelNodes, printerStatus, printSettings, question, text } from "./clean";
import { Moved, Rpc } from "./rpc";
import { startWorker } from "./sandbox";

const MODEL_EXT = ["stl", "3mf", "obj", "amf", "svg", "step", "stp"];
const LOG_LINES = 300;
/** A busy worker that misses this many pulses in a row is stuck in a loop. */
const PULSE_MS = 5_000;
const MISSED_PULSES = 9;
/** After failing this many slices in a row a plugin is turned off. */
const STRIKES = 3;

/** What the slicer lends to plugins. */
export interface Bridge {
  state: () => SlicerState;
  dispatch: (action: Action) => void;
  actions: {
    place: (id: number, placement: Placement) => void;
    duplicate: (id: number) => Promise<void>;
    remove: (id: number) => void;
    arrangeAll: () => void;
    slice: () => Promise<void>;
  };
  /** Puts new parts on the plate, or in place of one (then in plate coordinates). */
  addMeshes: (models: ModelInfo[], replace?: number) => Promise<void>;
}

export interface LogLine {
  n: number;
  at: number;
  level: "info" | "warn" | "error";
  text: string;
}

export interface PrinterView {
  phase: "off" | "connecting" | "ready" | "failed";
  status: PrinterStatus | null;
  error: string | null;
  /** 0 to 1 while a file goes up. */
  upload: number | null;
}

export interface Snapshot {
  /** `null` until the list arrives. */
  plugins: Installed[] | null;
  broken: Broken[];
  error: AppError | null;
  logs: Record<string, LogLine[]>;
  panel: { plugin: string; id: string } | null;
  nodes: PanelNode[] | null;
  asking: { plugin: Installed; question: Question } | null;
  printers: Record<string, PrinterView>;
}

interface Running {
  plugin: Installed;
  rpc: Rpc;
  stop: () => void;
}

export const OFF: PrinterView = { phase: "off", status: null, error: null, upload: null };

type Host = (plugin: Installed, args: unknown[]) => unknown;

function appError(code: string, detail: string): AppError {
  return { code, detail };
}

/**
 * Runs the plugins: starts each one when it is first needed, answers what it
 * asks after checking it may, and passes the app's questions on. One for the
 * whole window, outside React, because a slice must not wait for a screen.
 */
export class PluginHost {
  private snap: Snapshot = { plugins: null, broken: [], error: null, logs: {}, panel: null, nodes: null, asking: null, printers: {} };
  private readonly listeners = new Set<() => void>();
  private readonly running = new Map<string, Promise<Running>>();
  private readonly strikes = new Map<string, number>();
  private readonly cancels = new Set<(e: AppError) => void>();
  private readonly connecting = new Map<string, Promise<void>>();
  private readonly polls = new Map<string, ReturnType<typeof setTimeout>>();
  private bridge: Bridge | null = null;
  private answerQuestion: ((v: Record<string, SettingValue> | null) => void) | null = null;
  private lines = 0;
  private hooking = 0;

  // ---- what the interface reads

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  snapshot = () => this.snap;

  private set(change: Partial<Snapshot>) {
    this.snap = { ...this.snap, ...change };
    for (const l of this.listeners) l();
  }

  get(id: string): Installed | undefined {
    return this.snap.plugins?.find((p) => p.manifest.id === id);
  }

  /** The ones doing something now, official ones first. */
  active(): Installed[] {
    return (this.snap.plugins ?? []).filter((p) => p.enabled);
  }

  // ---- start, list and changes

  attach(bridge: Bridge): () => void {
    this.bridge = bridge;
    return () => {
      if (this.bridge === bridge) this.bridge = null;
    };
  }

  /** Listens to the app's side; call once for the window. */
  connect(): () => void {
    if (!inDesktopApp()) return () => {};
    const stops = [
      listen<{ call: number; plugin: string; kind: "layers" | "gcode"; mode: string | null }>(
        "brixell://plugin-ask",
        ({ payload }) => void this.answerSlice(payload),
      ),
      listen<{ plugin: string; connection: string; topic: string | null; payload: string | null }>(
        "brixell://plugin-mqtt",
        ({ payload }) => void this.heard(payload),
      ),
      listen<{ plugin: string; progress: number }>("brixell://plugin-upload", ({ payload }) => this.seePrinter(payload.plugin, { upload: payload.progress })),
    ];
    void this.load().then(() => this.checkBlocked());
    return () => stops.forEach((s) => void s.then((stop) => stop()));
  }

  async load(reload = false): Promise<void> {
    try {
      const { plugins, broken } = await pluginApi.list(reload);
      if (reload) for (const id of [...this.running.keys()]) this.halt(id);
      this.set({ plugins: sorted(plugins), broken, error: null });
    } catch (e) {
      this.set({ error: asAppError(e) });
    }
  }

  /** Our own plugins, again, after the language changed. They read their words when they start. */
  relabel() {
    for (const id of [...this.running.keys()]) if (this.get(id)?.official) this.halt(id);
    if (this.snap.plugins) this.set({ plugins: sorted(this.snap.plugins) });
  }

  /** Someone else's plugin may have been found to do harm since the last time: Rust turns it off. */
  private async checkBlocked() {
    const others = this.active().filter((p) => !p.official);
    if (others.length === 0) return;
    // Without internet it is checked the next time.
    const blocked = await pluginApi.catalog().then(
      (c) => c.blocked,
      () => ({}),
    );
    if (others.some((p) => Object.hasOwn(blocked, p.manifest.id))) await this.load(true);
  }

  /** Puts a changed plugin in the list and marks what was sliced as out of date. */
  private changed(p: Installed, before = this.get(p.manifest.id)) {
    const others = (this.snap.plugins ?? []).filter((x) => x.manifest.id !== p.manifest.id);
    this.set({ plugins: sorted([...others, p]) });
    if ((before?.enabled && changesPrints(before)) || (p.enabled && changesPrints(p))) this.bridge?.dispatch({ type: "pluginsChanged" });
  }

  async install(id: string, accepted: string[]): Promise<Installed> {
    const p = await pluginApi.install(id, accepted);
    this.halt(id);
    this.set({ broken: this.snap.broken.filter((b) => b.id !== id) });
    this.changed(p);
    return p;
  }

  async remove(id: string): Promise<void> {
    await pluginApi.remove(id);
    this.halt(id);
    const before = this.get(id);
    this.set({ plugins: (this.snap.plugins ?? []).filter((p) => p.manifest.id !== id), broken: this.snap.broken.filter((b) => b.id !== id) });
    if (before?.enabled && changesPrints(before)) this.bridge?.dispatch({ type: "pluginsChanged" });
  }

  async setEnabled(id: string, on: boolean): Promise<void> {
    const p = await pluginApi.setEnabled(id, on);
    if (!on) this.halt(id);
    this.strikes.delete(id);
    this.changed(p);
  }

  async accept(id: string, accepted: string[]): Promise<void> {
    const p = await pluginApi.accept(id, accepted);
    this.changed(p);
  }

  async setMode(id: string, mode: string, on: boolean): Promise<void> {
    this.changed(await pluginApi.setMode(id, mode, on));
  }

  async setSettings(id: string, values: Record<string, SettingValue>): Promise<void> {
    const p = await pluginApi.setSettings(id, values);
    this.changed(p);
    const r = this.running.get(id);
    if (r) await r.then((x) => x.rpc.call("settings", [p.settings])).catch(() => {});
    this.closePrinter(id);
  }

  async setSecret(id: string, key: string, value: string): Promise<void> {
    await pluginApi.setSecret(id, key, value);
    this.closePrinter(id);
  }

  /** Reads a folder's plugin again, for its author. */
  async refresh(id: string): Promise<void> {
    await this.load(true);
    this.strikes.delete(id);
    this.log(id, t.plugins.log.reloaded, "info");
  }

  // ---- running code

  private log(id: string, line: string, level: LogLine["level"]) {
    const old = this.snap.logs[id] ?? [];
    this.set({ logs: { ...this.snap.logs, [id]: [...old.slice(1 - LOG_LINES), { n: ++this.lines, at: Date.now(), level, text: line }] } });
  }

  clearLog(id: string) {
    this.set({ logs: { ...this.snap.logs, [id]: [] } });
  }

  private halt(id: string, why: Error = appErrorOf("stopped")) {
    const r = this.running.get(id);
    this.running.delete(id);
    this.closePrinter(id);
    if (this.snap.panel?.plugin === id) this.set({ panel: null, nodes: null });
    if (this.snap.asking?.plugin.manifest.id === id) this.reply(null);
    void r?.then(
      (x) => {
        x.rpc.close(why);
        x.stop();
      },
      () => {},
    );
  }

  private run(id: string): Promise<Running> {
    const known = this.running.get(id);
    if (known) return known;
    const plugin = this.get(id);
    if (!plugin?.enabled) return Promise.reject(appError("pluginOff", plugin?.manifest.name ?? id));
    const begin = async (): Promise<Running> => {
      const code = await pluginApi.code(id);
      let rpc: Rpc | null = null;
      const { port, stop } = await startWorker({ id, code, settings: plugin.settings, language: getLocale() }, (message) => {
        this.log(id, message, "error");
        rpc?.close(new Error(message));
        if (this.running.get(id) === start) this.halt(id, new Error(message));
      });
      rpc = new Rpc(
        port,
        (call, args) => this.serve(id, call, args),
        (line, level) => this.log(id, line, level),
      );
      const running: Running = { plugin, rpc, stop };
      this.watch(id, start, running);
      try {
        await rpc.started;
      } catch (e) {
        stop();
        throw e;
      }
      return running;
    };
    const start = begin();
    this.running.set(id, start);
    start.catch((e: unknown) => {
      // The next try starts it again.
      if (this.running.get(id) === start) this.running.delete(id);
      this.log(id, asAppError(e).detail, "error");
    });
    return start;
  }

  /** Stops a worker stuck in a loop: nothing else can, and a slice may be waiting. */
  private watch(id: string, start: Promise<Running>, { rpc, stop }: Running) {
    let missed = 0;
    let waiting = false;
    let begun = false;
    void rpc.started.then(
      () => (begun = true),
      () => clearInterval(timer),
    );
    const timer = setInterval(() => {
      if (this.running.get(id) !== start) return clearInterval(timer);
      if (waiting) {
        if (++missed < MISSED_PULSES) return;
        clearInterval(timer);
        const why = new Error(t.plugins.stuck);
        this.log(id, why.message, "error");
        rpc.close(why);
        stop();
        if (this.running.get(id) === start) this.halt(id, why);
        return;
      }
      if (begun && !rpc.busy) return;
      missed = 0;
      waiting = true;
      void rpc.call("ping").then(
        () => (waiting = false),
        () => clearInterval(timer),
      );
    }, PULSE_MS);
  }

  /** Asks a plugin something, starting it if needed. */
  async ask<T>(id: string, call: string, args: unknown[] = [], move: Transferable[] = []): Promise<T> {
    const { rpc } = await this.run(id);
    return rpc.call<T>(call, args, move);
  }

  /** Runs something the person asked for and says so when it fails. */
  private async tell(id: string, work: () => Promise<unknown>): Promise<boolean> {
    try {
      await work();
      return true;
    } catch (e) {
      const error = asAppError(e);
      if (error.code === "cancelled") return false;
      const name = this.get(id)?.manifest.name ?? id;
      this.log(id, error.detail || error.code, "error");
      toast.error(t.plugins.failed(name), { description: error.code === "unknown" ? reason(e) : errorMessage(error) });
      return false;
    }
  }

  // ---- what plugins may ask

  private serve(id: string, call: string, args: unknown[]): unknown {
    const plugin = this.get(id);
    const known = Object.hasOwn(HOST, call) ? HOST[call] : undefined;
    if (!plugin?.enabled || !known) throw new Error(`there is no ${call}`);
    const [needs, answer] = known;
    if (needs && !needs.some((n) => plugin.grants.includes(n))) throw new Error(`${call} needs the permission "${needs[0]}" in plugin.json`);
    return answer.call(this, plugin, args);
  }

  slicer(): Bridge {
    if (!this.bridge) throw new Error("the slicer is not open");
    return this.bridge;
  }

  part(id: unknown): PlateObject {
    const o = this.slicer()
      .state()
      .objects.find((x) => x.id === id);
    if (!o) throw new Error(`there is no part ${text(id)} on the plate`);
    return o;
  }

  /** Shows a question and waits; one at a time, a new one closes the last. */
  askPerson(plugin: Installed, q: Question): Promise<Record<string, SettingValue> | null> {
    this.reply(null);
    return new Promise((resolve) => {
      this.answerQuestion = resolve;
      this.set({ asking: { plugin, question: q } });
    });
  }

  reply(values: Record<string, SettingValue> | null) {
    const q = this.snap.asking?.question;
    const done = this.answerQuestion;
    this.answerQuestion = null;
    if (this.snap.asking) this.set({ asking: null });
    done?.(values && q ? Object.fromEntries(q.fields.map((f) => [f.key, fieldValue(f, values[f.key])])) : null);
  }

  async sliceNow(): Promise<unknown> {
    if (this.hooking > 0) throw new Error("a plugin cannot slice while a slice is running");
    const { state, actions } = this.slicer();
    await actions.slice();
    const s = state().slice;
    if (s.status === "error") throw new Error(s.error.detail || s.error.code);
    return s.status === "done" ? sliceFacts(s.result) : null;
  }

  // ---- commands and files

  runCommand(id: string, command: string, part?: number): Promise<boolean> {
    const input = part === undefined ? {} : { part };
    return this.tell(id, () => this.ask(id, "command", [command, input]));
  }

  /** File types plugins open, without the dot. */
  importExtensions(): string[] {
    return [...new Set(this.active().flatMap((p) => p.manifest.contributes.importers.flatMap((i) => i.extensions)))].filter((e) => !MODEL_EXT.includes(e));
  }

  private importer(path: string) {
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    if (MODEL_EXT.includes(ext)) return null;
    for (const p of this.active()) {
      const i = p.manifest.contributes.importers.find((x) => x.extensions.includes(ext));
      if (i) return { id: p.manifest.id, importer: i.id };
    }
    return null;
  }

  opens(path: string): boolean {
    return this.importer(path) !== null;
  }

  async importFile(path: string): Promise<void> {
    const by = this.importer(path);
    if (!by) throw appError("unsupportedFormat", path);
    await this.tell(by.id, async () => {
      const bytes = await pluginApi.readFile(path);
      const name = fileName(path);
      const parts = await this.ask<unknown[]>(by.id, "import", [by.importer, { name, bytes }], [bytes]);
      if (parts.length === 0) throw appError("emptyModel", "");
      const models: ModelInfo[] = [];
      for (const part of parts.slice(0, 200)) {
        const m = readMesh(part);
        models.push(await pluginApi.addMesh(m, m.name ?? name));
      }
      await this.slicer().addMeshes(models);
    });
  }

  // ---- slicing

  /** Stops waiting for plugins; the engine is told apart. */
  cancel() {
    for (const c of [...this.cancels]) c(appError("cancelled", "cancelled"));
  }

  private orCancel<T>(work: Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      this.cancels.add(reject);
      void work.then(resolve, reject).finally(() => this.cancels.delete(reject));
    });
  }

  /** The settings print modes and hooks change for this slice, on top of the person's. */
  async beforeSlice(state: SlicerState, objects: PlateObject[]): Promise<Record<string, SettingValue>> {
    const defs = state.setup?.settings ?? [];
    let changed: Record<string, SettingValue> = {};
    this.hooking += 1;
    try {
      for (const p of this.active()) {
        const { id, name, contributes } = { ...p.manifest };
        const edits = p.manifest.permissions.includes("settings.edit");
        const reads = edits || p.manifest.permissions.includes("plate.read");
        const modes = p.modes.filter((m) => edits && contributes.printModes.some((x) => x.id === m));
        const hook = contributes.hooks.includes("beforeSlice");
        if (modes.length === 0 && !hook) continue;
        const context = () => (reads ? { process: { ...effectiveValues(state), ...changed }, printer: printerFacts(state), parts: objects.length } : {});
        const take = (values: unknown) => {
          changed = { ...changed, ...printSettings(values, defs) };
        };
        try {
          for (const m of modes) take(await this.orCancel(this.ask(id, "modeSettings", [m, context()])));
          if (hook) {
            const said = await this.orCancel(this.ask(id, "beforeSlice", [context()]));
            if (isLoose(said)) {
              if (said.stop !== undefined) throw appError("pluginStop", `${name}: ${text(said.stop, 400)}`);
              if (said.settings !== undefined) {
                if (!edits) throw new Error('changing print settings needs the permission "settings.edit" in plugin.json');
                take(said.settings);
              }
            }
          }
        } catch (e) {
          const error = asAppError(e);
          if (error.code === "cancelled" || error.code === "pluginStop") throw error;
          this.strike(id, reason(e));
          throw appError("pluginHook", `${name}: ${reason(e)}`);
        }
      }
      return changed;
    } finally {
      this.hooking -= 1;
    }
  }

  /** Whether some plugin now on redraws the lines or rewrites the G-code, which no setting shows. */
  redraws(): boolean {
    return this.active().some(
      (p) => p.manifest.contributes.hooks.includes("gcode") || p.manifest.contributes.printModes.some((m) => m.layers && p.modes.includes(m.id)),
    );
  }

  afterSlice(result: SliceResult) {
    for (const p of this.active()) {
      if (p.manifest.contributes.hooks.includes("afterSlice")) void this.tell(p.manifest.id, () => this.ask(p.manifest.id, "afterSlice", [sliceFacts(result)]));
    }
  }

  /** The engine wants a plugin's part of the slice. */
  private async answerSlice({ call, plugin, kind, mode }: { call: number; plugin: string; kind: "layers" | "gcode"; mode: string | null }) {
    this.hooking += 1;
    try {
      const bytes = await pluginApi.take(call);
      const answer = await this.ask<ArrayBuffer>(plugin, kind, kind === "layers" ? [mode, bytes] : [bytes], [bytes]);
      await pluginApi.answer(call, answer);
      this.strikes.delete(plugin);
    } catch (e) {
      if (asAppError(e).code === "cancelled") return;
      const why = reason(e);
      this.strike(plugin, why);
      await pluginApi.refuse(call, why).catch(() => {});
    } finally {
      this.hooking -= 1;
    }
  }

  /** A plugin that breaks slice after slice is turned off, so the person can go on. */
  private strike(id: string, why: string) {
    this.log(id, why, "error");
    const n = (this.strikes.get(id) ?? 0) + 1;
    this.strikes.set(id, n);
    if (n < STRIKES) return;
    this.strikes.delete(id);
    void pluginApi.stop(id, why).then(
      (p) => {
        this.halt(id);
        this.changed(p);
        toast.warning(t.plugins.turnedOff(p.manifest.name), { description: t.plugins.turnedOffHint });
      },
      () => {},
    );
  }

  // ---- panels

  async openPanel(id: string, panel: string): Promise<void> {
    this.set({ panel: { plugin: id, id: panel }, nodes: null });
    if (!(await this.tell(id, () => this.drawPanel(id, panel)))) this.closePanel();
  }

  closePanel() {
    this.set({ panel: null, nodes: null });
  }

  private async drawPanel(id: string, panel: string) {
    const said = await this.ask(id, "panelRender", [panel]);
    if (this.snap.panel?.plugin === id && this.snap.panel.id === panel) this.set({ nodes: panelNodes(said) });
  }

  async panelEvent(event: { id: string; value?: SettingValue }): Promise<void> {
    const at = this.snap.panel;
    if (!at) return;
    await this.tell(at.plugin, async () => {
      await this.ask(at.plugin, "panelEvent", [at.id, event]);
      if (this.snap.panel === at) await this.drawPanel(at.plugin, at.id);
    });
  }

  async redraw(id: string, panel: string): Promise<void> {
    if (this.snap.panel?.plugin === id && this.snap.panel.id === panel) await this.drawPanel(id, panel);
  }

  // ---- printers

  private seePrinter(id: string, change: Partial<PrinterView>) {
    this.set({ printers: { ...this.snap.printers, [id]: { ...(this.snap.printers[id] ?? OFF), ...change } } });
  }

  private sawStatus(id: string, said: unknown) {
    const status = printerStatus(said);
    if (status) this.seePrinter(id, { phase: "ready", status, error: null });
  }

  /** Connects to a plugin's printer and keeps its status fresh until closed. */
  openPrinter(id: string): Promise<void> {
    const busy = this.connecting.get(id);
    if (busy) return busy;
    this.seePrinter(id, { phase: "connecting", error: null });
    const work = (async () => {
      try {
        await this.ask(id, "printerConnect");
        this.sawStatus(id, await this.ask(id, "printerStatus"));
        // A printer that answers by messages has nothing to say yet.
        this.seePrinter(id, { phase: "ready" });
        this.poll(id);
      } catch (e) {
        this.connecting.delete(id);
        const error = asAppError(e);
        this.log(id, error.detail || error.code, "error");
        this.seePrinter(id, { phase: "failed", error: reason(e) });
        throw e;
      }
    })();
    this.connecting.set(id, work);
    return work;
  }

  private poll(id: string) {
    const seconds = Math.max(2, this.get(id)?.manifest.contributes.printer?.pollSeconds ?? 5);
    clearTimeout(this.polls.get(id));
    const mine = this.connecting.get(id);
    this.polls.set(
      id,
      setTimeout(() => {
        void this.ask(id, "printerStatus")
          .then((s) => {
            if (this.connecting.get(id) !== mine || !mine) return;
            this.sawStatus(id, s);
            this.poll(id);
          })
          .catch((e: unknown) => {
            if (this.connecting.get(id) !== mine || !mine) return;
            this.closePrinter(id);
            this.seePrinter(id, { phase: "failed", error: reason(e) });
          });
      }, seconds * 1000),
    );
  }

  closePrinter(id: string) {
    clearTimeout(this.polls.get(id));
    this.polls.delete(id);
    if (!this.connecting.delete(id)) return;
    void this.running
      .get(id)
      ?.then((r) => r.rpc.call("printerDisconnect"))
      .catch(() => {})
      .finally(() => {
        if (!this.connecting.has(id)) void pluginApi.hangUp(id).catch(() => {});
      });
    this.seePrinter(id, OFF);
  }

  private async heard({ plugin, connection, topic, payload }: { plugin: string; connection: string; topic: string | null; payload: string | null }) {
    if (!this.running.has(plugin)) return;
    if (topic === null) {
      if (!this.connecting.has(plugin)) return;
      this.closePrinter(plugin);
      this.seePrinter(plugin, { phase: "failed", error: t.plugins.printer.dropped });
      return;
    }
    try {
      const said = await this.ask(plugin, "message", [{ connection, topic, payload }]);
      if (this.connecting.has(plugin) && said) this.sawStatus(plugin, said);
    } catch (e) {
      this.log(plugin, reason(e), "error");
    }
  }

  commandPrinter(id: string, command: string, value?: unknown): Promise<boolean> {
    return this.tell(id, async () => {
      await this.openPrinter(id);
      this.sawStatus(id, await this.ask(id, "printerCommand", [command, value]));
    });
  }

  /** Sends a sliced plate and starts it. */
  async print(id: string, what: { result: SliceResult; name: string; pauses: number[]; machine: string; options: Record<string, boolean> }): Promise<void> {
    await this.openPrinter(id);
    this.seePrinter(id, { upload: 0 });
    try {
      const { result } = what;
      const job: PluginJob = await pluginApi.prepareJob(id, result.gcodePath, what.name, what.pauses, what.machine);
      const { printSeconds, gramsPerFilament, layerCount } = result.summary;
      const about = { ...job, name: what.name, options: what.options, printSeconds, gramsPerFilament, layerCount };
      this.sawStatus(id, await this.ask(id, "printerPrint", [about]));
      notePrint(result.gcodePath, null);
    } finally {
      this.seePrinter(id, { upload: null });
    }
  }
}

const appErrorOf = (why: string) => Object.assign(new Error(why), { code: "cancelled", detail: why });

/** Why something in a plugin failed, short enough for a message. */
export function reason(e: unknown): string {
  const error = asAppError(e);
  const said = error.code === "unknown" ? (e instanceof Error ? e.message : error.detail) : errorMessage(error);
  return said.slice(0, 400);
}

const fileName = (path: string) => (path.split(/[\\/]/).pop() ?? path).replace(/\.[^.]+$/, "");

const sorted = (list: Installed[]) =>
  list.map(inThisLanguage).sort((a, b) => Number(b.official) - Number(a.official) || a.manifest.name.localeCompare(b.manifest.name, getLocale()));

function printerFacts(s: SlicerState) {
  const m = s.setup?.machine;
  if (!m) return null;
  return { name: m.name, vendor: m.vendor ?? "", model: m.model, nozzle: m.nozzleDiameter, bed: m.bedSize, maxHeight: m.maxHeight };
}

function sliceFacts({ summary }: SliceResult) {
  const { printSeconds, layerCount, gramsPerFilament, mmPerFilament, filamentChanges, maxZ } = summary;
  return { printSeconds, layerCount, gramsPerFilament, mmPerFilament, filamentChanges, height: maxZ };
}

function partFacts(o: PlateObject, selection: number[]) {
  const { minX, maxX, minY, maxY, height } = o.footprint;
  const { x, y, rotation, scale } = o.placement;
  return {
    id: o.id,
    name: o.name,
    x,
    y,
    rotation,
    scale,
    size: [maxX - minX, maxY - minY, height],
    filament: o.filament,
    triangles: o.report.triangleCount,
    volume: o.report.volumeMm3 * Math.abs(scale ** 3),
    selected: selection.includes(o.id),
  };
}

const READ: Permission[] = ["plate.read"];
const EDIT: Permission[] = ["plate.edit"];
const FILES: Permission[] = ["files"];

const extensionsOf = (v: unknown) => (Array.isArray(v) ? v : []).map((e) => text(e, 12).replace(/[^a-z0-9.]/gi, "")).filter(Boolean);

/** Everything a plugin may ask, and the permissions of which it needs one. */
const HOST: Record<string, [Permission[] | null, (this: PluginHost, ...args: Parameters<Host>) => unknown]> = {
  notify: [
    null,
    (p, [message, kind]) => {
      const show = kind === "success" ? toast.success : kind === "warning" ? toast.warning : kind === "error" ? toast.error : toast;
      show(text(message, 300), { description: p.manifest.name });
    },
  ],
  ask: [
    null,
    function (p, [q]) {
      return this.askPerson(p, question(q));
    },
  ],
  confirm: [
    null,
    async function (p, [q]) {
      return (await this.askPerson(p, { ...question(q), fields: [] })) !== null;
    },
  ],
  "storage.get": [null, (p) => pluginApi.storage(p.manifest.id)],
  "storage.set": [null, (p, [key, value]) => pluginApi.setStorage(p.manifest.id, text(key, 100), value ?? null)],
  asset: [
    null,
    async (p, [path]) => {
      const bytes = await pluginApi.file(p.manifest.id, text(path));
      return new Moved(bytes, [bytes]);
    },
  ],
  "panel.open": [
    null,
    function (p, [id]) {
      if (!p.manifest.contributes.panels.some((x) => x.id === id)) throw new Error(`there is no panel "${text(id)}"`);
      // It answers at once: drawing asks the plugin, which may be waiting here.
      void this.openPanel(p.manifest.id, text(id));
    },
  ],
  "panel.update": [
    null,
    function (p, [id]) {
      void this.redraw(p.manifest.id, text(id)).catch(() => {});
    },
  ],

  "plate.printer": [
    ["plate.read", "plate.edit", "settings.edit"],
    function () {
      return printerFacts(this.slicer().state());
    },
  ],
  "plate.parts": [
    READ,
    function () {
      const s = this.slicer().state();
      return s.objects.map((o) => partFacts(o, s.selection));
    },
  ],
  "plate.mesh": [
    READ,
    async function (_, [id]) {
      const o = this.part(id);
      const data = await api.mesh(o.id);
      const m = placementMatrix(orientMatrix(o.report, o.placement), o.placement, o.footprint).elements;
      const from = data.positions;
      const positions = new Float32Array(from.length);
      for (let i = 0; i < from.length; i += 3) {
        const [x, y, z] = [from[i]!, from[i + 1]!, from[i + 2]!];
        for (let k = 0; k < 3; k++) positions[i + k] = m[k]! * x + m[4 + k]! * y + m[8 + k]! * z + m[12 + k]!;
      }
      const triangles = data.indices.slice();
      return new Moved({ name: o.name, positions, triangles }, [positions.buffer, triangles.buffer]);
    },
  ],
  "plate.add": [
    EDIT,
    async function (p, [shape, options]) {
      const o = isLoose(options) ? options : {};
      const replace = o.replace === undefined ? undefined : this.part(o.replace).id;
      const m: PluginMesh = readMesh(shape);
      const model = await pluginApi.addMesh(m, text(o.name, 80) || m.name || p.manifest.name);
      await this.slicer().addMeshes([model], replace);
      return model.id;
    },
  ],
  "plate.move": [
    EDIT,
    function (_, [id, to]) {
      const { placement } = this.part(id);
      const v = isLoose(to) ? to : {};
      const number = (x: unknown, old: number) => (typeof x === "number" && Number.isFinite(x) ? x : old);
      const turn = Array.isArray(v.rotation) ? v.rotation : placement.rotation;
      const scale = number(v.scale, placement.scale);
      if (scale <= 0 || scale > 1000) throw new Error("scale goes from 0 to 1000, and 1 is the real size");
      this.slicer().actions.place(id as number, {
        ...placement,
        x: number(v.x, placement.x),
        y: number(v.y, placement.y),
        rotation: [0, 1, 2].map((i) => number(turn[i], placement.rotation[i]!)) as Placement["rotation"],
        scale,
      });
    },
  ],
  "plate.duplicate": [
    EDIT,
    async function (_, [id]) {
      const part = this.part(id);
      const { state, actions } = this.slicer();
      const before = new Set(state().objects.map((o) => o.id));
      await actions.duplicate(part.id);
      return state().objects.find((o) => !before.has(o.id))?.id ?? null;
    },
  ],
  "plate.remove": [
    EDIT,
    function (_, [id]) {
      this.slicer().actions.remove(this.part(id).id);
    },
  ],
  "plate.arrange": [
    EDIT,
    function () {
      this.slicer().actions.arrangeAll();
    },
  ],
  "process.get": [
    ["plate.read", "settings.edit"],
    function () {
      return effectiveValues(this.slicer().state());
    },
  ],
  "process.set": [
    ["settings.edit"],
    function (_, [values]) {
      const { state, dispatch } = this.slicer();
      dispatch({ type: "setOverrides", values: printSettings(values, state().setup?.settings ?? []) });
    },
  ],
  slice: [
    EDIT,
    function () {
      return this.sliceNow();
    },
  ],
  gcode: [
    ["gcode"],
    async function (p) {
      const s = this.slicer().state().slice;
      if (s.status !== "done") throw new Error("nothing is sliced yet");
      const bytes = await pluginApi.gcode(p.manifest.id, s.result.gcodePath);
      return new Moved(bytes, [bytes]);
    },
  ],
  "files.open": [
    FILES,
    async (p, [options]) => {
      const o = isLoose(options) ? options : {};
      const extensions = extensionsOf(o.extensions);
      const path = await open({
        multiple: false,
        title: p.manifest.name,
        ...(extensions.length > 0 ? { filters: [{ name: text(o.name, 60) || p.manifest.name, extensions }] } : {}),
      });
      if (typeof path !== "string") return null;
      const bytes = await pluginApi.readFile(path);
      return new Moved({ name: path.split(/[\\/]/).pop() ?? path, bytes }, [bytes]);
    },
  ],
  "files.save": [
    FILES,
    async (p, [name, data]) => {
      const bytes = data instanceof Uint8Array ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : null;
      if (!bytes) throw new Error("files.save needs text or bytes");
      const path = await save({ title: p.manifest.name, defaultPath: text(name, 120).replace(/[/\\:*?"<>|]/g, "_") });
      if (!path) return false;
      await pluginApi.writeFile(path, bytes);
      return true;
    },
  ],

  // Rust checks these against the connections the person accepted.
  http: [null, (p, [connection, request, job]) => pluginApi.http(p.manifest.id, text(connection), isLoose(request) ? request : {}, jobId(job))],
  "mqtt.open": [null, (p, [connection]) => pluginApi.mqttOpen(p.manifest.id, text(connection))],
  "mqtt.publish": [
    null,
    (p, [connection, topic, payload]) => pluginApi.mqttPublish(p.manifest.id, text(connection), text(topic, 1000), typeof payload === "string" ? payload : ""),
  ],
  upload: [null, (p, [connection, path, job]) => pluginApi.upload(p.manifest.id, text(connection), text(path, 1000), jobId(job) ?? "")],
};

function jobId(job: unknown): string | undefined {
  return typeof job === "string" ? job : isLoose(job) ? text(job.id) : undefined;
}

export const pluginHost = new PluginHost();
onLocaleChange(() => pluginHost.relabel());
