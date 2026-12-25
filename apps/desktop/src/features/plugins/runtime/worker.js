/**
 * What runs around a plugin, inside its worker: takes away every way out,
 * builds the `brixell` object and answers the app's questions. Plain JavaScript
 * on purpose: it is sent to the worker as text. The types plugin authors see
 * are in docs/plugins/brixell.d.ts; the app's side is host.ts.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- boot.js calls it
function brixellWorker(self, load) {
  "use strict";

  // The page's rules already block these; a plugin that tries gets a clear error.
  const GONE = [
    "fetch",
    "XMLHttpRequest",
    "WebSocket",
    "WebSocketStream",
    "WebTransport",
    "EventSource",
    "Worker",
    "SharedWorker",
    "BroadcastChannel",
    "importScripts",
    "indexedDB",
    "caches",
  ];

  let port;
  let next = 0;
  let plugin = {};
  let registered = false;
  let settings = Object.freeze({});
  let language = "en-US";
  const waiting = new Map();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const text = (e) => (e instanceof Error ? e.message : String(e?.message ?? e));

  /** Asks the app for something. */
  const host = (call, ...args) =>
    new Promise((resolve, reject) => {
      const id = ++next;
      waiting.set(id, { resolve, reject });
      try {
        port.postMessage({ id, call, args });
      } catch (e) {
        waiting.delete(id);
        reject(new Error(`${call}: ${text(e)}`));
      }
    });

  const show = (value) => {
    if (typeof value === "string") return value;
    if (value instanceof Error) return value.stack || value.message;
    try {
      return JSON.stringify(value) ?? String(value);
    } catch {
      return String(value);
    }
  };
  const log = (level, values) => port.postMessage({ log: values.map(show).join(" ").slice(0, 4000), level });

  const flat = (list, Type) => (list instanceof Type ? list : new Type(list ?? []));
  const shape = (mesh) => {
    const positions = flat(mesh?.positions, Float32Array);
    // Without triangles, every three points are one.
    const triangles = mesh?.triangles ? flat(mesh.triangles, Uint32Array) : Uint32Array.from({ length: positions.length / 3 }, (_, i) => i);
    return { name: mesh?.name, positions, triangles };
  };

  const geo = {
    /** Length of a line `x0, y0, x1, y1, …`. */
    length(points) {
      let sum = 0;
      for (let i = 2; i < points.length; i += 2) sum += Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1]);
      return sum;
    },
    /** The same line with points at most `step` mm apart. */
    split(points, step) {
      const out = points.slice(0, 2);
      for (let i = 2; i < points.length; i += 2) {
        const [x0, y0, x1, y1] = [points[i - 2], points[i - 1], points[i], points[i + 1]];
        const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / Math.max(step, 0.05)));
        for (let k = 1; k <= n; k++) out.push(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n);
      }
      return out;
    },
    /** Whether a point is inside the loops: parts and their holes. */
    inside(loops, x, y) {
      let odd = false;
      for (const loop of loops) {
        for (let i = 0, j = loop.length - 2; i < loop.length; j = i, i += 2) {
          const [xi, yi, xj, yj] = [loop[i], loop[i + 1], loop[j], loop[j + 1]];
          if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
        }
      }
      return odd;
    },
  };

  const brixell = {
    register(definition) {
      plugin = definition ?? {};
      registered = true;
    },
    get settings() {
      return settings;
    },
    get language() {
      return language;
    },
    log: (...values) => log("info", values),
    notify: (message, kind = "info") => host("notify", String(message), kind),
    ask: (question) => host("ask", question),
    confirm: (question) => host("confirm", typeof question === "string" ? { title: question } : question),
    storage: {
      get: async (key) => (await host("storage.get"))[key],
      set: (key, value) => host("storage.set", key, value ?? null),
      remove: (key) => host("storage.set", key, null),
    },
    plate: {
      printer: () => host("plate.printer"),
      parts: () => host("plate.parts"),
      mesh: (id) => host("plate.mesh", id),
      add: (mesh, options = {}) => host("plate.add", shape(mesh), options),
      move: (id, to) => host("plate.move", id, to),
      duplicate: (id) => host("plate.duplicate", id),
      remove: (id) => host("plate.remove", id),
      arrange: () => host("plate.arrange"),
    },
    process: {
      get: () => host("process.get"),
      set: (values) => host("process.set", values),
    },
    slice: () => host("slice"),
    gcode: async () => decoder.decode(await host("gcode")),
    files: {
      open: (options = {}) => host("files.open", options),
      save: (name, data) => host("files.save", String(name), typeof data === "string" ? encoder.encode(data) : data),
    },
    asset: {
      bytes: (path) => host("asset", path),
      text: async (path) => decoder.decode(await host("asset", path)),
    },
    http: async (connection, request = {}) => {
      const { json, job, ...rest } = request;
      if (json !== undefined) {
        rest.body = JSON.stringify(json);
        rest.headers = { "Content-Type": "application/json", ...rest.headers };
      }
      const a = await host("http", connection, rest, job);
      return {
        status: a.status,
        ok: a.status >= 200 && a.status < 300,
        contentType: a.contentType,
        text: a.text ?? "",
        base64: a.base64,
        json: () => JSON.parse(a.text ?? "null"),
      };
    },
    mqtt: {
      open: (connection) => host("mqtt.open", connection),
      publish: (connection, topic, payload) => host("mqtt.publish", connection, topic, typeof payload === "string" ? payload : JSON.stringify(payload)),
    },
    upload: (connection, path, job) => host("upload", connection, path, job),
    panel: {
      open: (id) => host("panel.open", id),
      update: (id) => host("panel.update", id),
    },
    geo,
  };

  const need = (value, what) => {
    if (value === undefined || value === null) throw new Error(`the plugin does not have ${what}`);
    return value;
  };
  const mode = (id) => need(plugin.printModes?.[id], `the print mode "${id}"`);
  const printer = (call) => need(plugin.printer?.[call], `printer.${call}`).bind(plugin.printer);

  /** What the app may ask. An answer in `moved` goes without a copy. */
  const moved = (value) => ({ moved: value });
  const answers = {
    ping: () => true,
    settings: (values) => {
      settings = Object.freeze(values);
      return plugin.settingsChanged?.(settings);
    },
    command: (id, input) => need(plugin.commands?.[id], `the command "${id}"`).call(plugin.commands, input),
    beforeSlice: (context) => plugin.beforeSlice?.(context),
    afterSlice: (result) => plugin.afterSlice?.(result),
    modeSettings: (id, context) => mode(id).settings?.(settings, context),
    async layers(id, bytes) {
      const m = mode(id);
      const change = need(m.layer, `printModes.${id}.layer`);
      const { print, layers } = JSON.parse(decoder.decode(bytes));
      const context = { print, settings };
      const changed = [];
      for (const layer of layers) {
        layer.paths.forEach((p, i) => {
          p.from = i;
        });
        let paths;
        try {
          paths = await change.call(m, layer, context);
        } catch (e) {
          throw new Error(`layer ${layer.index + 1}: ${text(e)}`, { cause: e });
        }
        if (paths !== undefined && paths !== null) changed.push({ index: layer.index, paths });
      }
      return moved(encoder.encode(JSON.stringify(changed)).buffer);
    },
    async gcode(bytes) {
      const changed = await need(plugin.gcode, "gcode").call(plugin, decoder.decode(bytes), { settings });
      if (changed !== undefined && changed !== null && typeof changed !== "string") throw new Error("gcode has to give back text");
      return moved(encoder.encode(changed ?? "").buffer);
    },
    panelRender: (id) => need(plugin.panels?.[id]?.render, `the panel "${id}"`).call(plugin.panels[id]),
    panelEvent: (id, event) => plugin.panels?.[id]?.on?.(event),
    async import(id, file) {
      const parts = await need(plugin.importers?.[id], `the importer "${id}"`).call(plugin.importers, file);
      return (Array.isArray(parts) ? parts : [parts]).filter(Boolean).map(shape);
    },
    printerConnect: () => plugin.printer?.connect?.(),
    printerDisconnect: () => plugin.printer?.disconnect?.(),
    printerStatus: () => printer("status")(),
    printerPrint: (job) => printer("print")(job),
    printerCommand: (name, value) => printer("command")(name, value),
    message: (m) => (plugin.message ? plugin.message(m) : plugin.printer?.message?.(m)),
  };

  const answer = async ({ id, call, args }) => {
    try {
      const value = await need(answers[call], call)(...args);
      if (value?.moved) port.postMessage({ id, value: value.moved }, [value.moved]);
      else port.postMessage({ id, value });
    } catch (e) {
      port.postMessage({ id, error: text(e).slice(0, 500), stack: e instanceof Error ? e.stack : undefined });
    }
  };

  return async function start(line, boot) {
    port = line;
    settings = Object.freeze(boot.settings ?? {});
    language = boot.language ?? language;
    for (const name of GONE) {
      for (let o = self; o; o = Object.getPrototypeOf(o)) {
        try {
          delete o[name];
        } catch {
          // Fixed by the browser: covered below.
        }
      }
      try {
        Object.defineProperty(self, name, { value: undefined, configurable: false, writable: false });
      } catch {
        // Fixed by the browser, and blocked by the page's rules anyway.
      }
    }
    Object.defineProperty(self, "brixell", { value: Object.freeze(brixell) });
    self.console = Object.fromEntries(
      ["log", "info", "debug", "warn", "error"].map((name) => [name, (...values) => log(name === "warn" || name === "error" ? name : "info", values)]),
    );
    port.onmessage = (e) => {
      const m = e.data;
      if (m.call) {
        // Questions wait for the plugin's own start; the pulse never does.
        if (m.call === "ping") void answer(m);
        else
          void ready.then(
            () => answer(m),
            () => {},
          );
        return;
      }
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (!w) return;
      if (m.error === undefined) w.resolve(m.value);
      else w.reject(Object.assign(new Error(m.error), { code: m.code }));
    };
    const ready = (async () => {
      load(`${boot.code}\n//# sourceURL=${boot.id}.js`);
      if (!registered) throw new Error("the plugin never called brixell.register");
      await plugin.start?.();
    })();
    try {
      await ready;
      port.postMessage({ started: true });
    } catch (e) {
      port.postMessage({ started: false, error: text(e).slice(0, 500), stack: e instanceof Error ? e.stack : undefined });
    }
  };
}
