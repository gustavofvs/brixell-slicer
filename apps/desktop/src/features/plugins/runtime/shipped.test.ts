// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LOCALES } from "@/lib/locale";
import { mesh, panelNodes, printerStatus } from "./clean";
import { runFolder, runPlugin } from "./testing";

const EXAMPLES = "docs/plugins/examples";
const OFFICIAL = "resources/plugins";
const encode = (v: unknown) => new TextEncoder().encode(typeof v === "string" ? v : JSON.stringify(v)).buffer as ArrayBuffer;
const decode = (b: ArrayBuffer) => new TextDecoder().decode(b);

/** Volume inside a shape; also checks every edge has two faces, one in each direction. */
function volumeOf(shape: unknown): number {
  const { positions: p, triangles: t } = mesh(shape);
  const edges = new Set<string>();
  let six = 0;
  for (let i = 0; i < t.length; i += 3) {
    const at = [t[i]!, t[i + 1]!, t[i + 2]!];
    for (let k = 0; k < 3; k++) edges.add(`${at[k]}>${at[(k + 1) % 3]}`);
    const [a, b, c] = at.map((n) => [p[3 * n]!, p[3 * n + 1]!, p[3 * n + 2]!] as const) as [
      [number, number, number],
      [number, number, number],
      [number, number, number],
    ];
    six += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  expect(edges.size).toBe(t.length);
  expect([...edges].filter((e) => !edges.has(e.split(">").reverse().join(">")))).toEqual([]);
  return six / 6;
}

describe("official plugins", () => {
  it("print without supports turns the engine's own mode on", async () => {
    const { rpc, manifest } = await runFolder(`${OFFICIAL}/supportless`);
    expect(manifest).toMatchObject({ beta: true, caution: expect.any(String) });
    expect(await rpc.call("modeSettings", [manifest.contributes.printModes[0]!.id, {}])).toEqual({
      brixell_supportless: true,
      brixell_supportless_pillars: true,
      enable_support: false,
    });
    const bare = await runFolder(`${OFFICIAL}/supportless`, { settings: { pillars: false } });
    expect(await bare.rpc.call("modeSettings", ["supportless", {}])).toMatchObject({ brixell_supportless_pillars: false });
  });

  const square = [10, 10, 50, 10, 50, 50, 10, 50, 10, 10];
  const layers = (z: number) => [
    { index: 0, z: 0.2, paths: [{ feature: "outerWall", points: square, width: 0.4 }] },
    {
      index: 7,
      z,
      paths: [
        { feature: "innerWall", points: square, width: 0.4 },
        { feature: "outerWall", points: square, width: 0.4 },
      ],
    },
  ];
  type Changed = { index: number; paths: { feature: string; points: number[]; from: number }[] }[];
  const wavy = async (settings: Record<string, unknown>, z = 1.6, bed = [0, 0, 220, 220]) => {
    const { rpc } = await runFolder(`${OFFICIAL}/wavy-walls`, { settings });
    return JSON.parse(decode(await rpc.call<ArrayBuffer>("layers", ["waves", encode({ print: { bed }, layers: layers(z) })]))) as Changed;
  };

  it("waves move only the outer wall, no further than asked, and close the loop", async () => {
    const [layer, ...rest] = await wavy({ depth: 0.5 });
    expect(rest).toEqual([]);
    expect(layer!.index).toBe(7);
    expect(layer!.paths[0]!.points).toEqual(square);
    const { points, from } = layer!.paths[1]!;
    expect(from).toBe(1);
    expect(points.slice(0, 2)).toEqual(points.slice(-2));
    let deepest = 0;
    for (let i = 0; i < points.length; i += 2) {
      const [x, y] = [points[i]!, points[i + 1]!];
      const off = Math.min(Math.abs(x - 10), Math.abs(x - 50), Math.abs(y - 10), Math.abs(y - 50));
      deepest = Math.max(deepest, off);
    }
    expect(deepest).toBeGreaterThan(0.4);
    expect(deepest).toBeLessThanOrEqual(0.5);
  });

  it("waves line up from layer to layer, and a weave changes sides", async () => {
    const at = async (pattern: string, z: number) => (await wavy({ pattern }, z))[0]!.paths[1]!.points;
    expect(await at("waves", 1.6)).toEqual(await at("waves", 9));
    expect(await at("weave", 0.6)).not.toEqual(await at("weave", 1.6));
  });

  it("waves never leave the bed", async () => {
    const points = (await wavy({ depth: 0.8 }, 1.6, [10, 10, 50, 50]))[0]!.paths[1]!.points;
    expect(Math.min(...points)).toBeGreaterThanOrEqual(10);
    expect(Math.max(...points)).toBeLessThanOrEqual(50);
  });
});

describe("examples of the docs", () => {
  it("speaks every language of the app, with the same words in each", () => {
    for (const id of ["box-with-lid", "open-off-files", "print-price", "tall-parts", "twisted-vase"]) {
      const words = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../../../..", EXAMPLES, id, "words.json"), "utf8")) as Record<string, object>;
      expect(Object.keys(words).sort()).toEqual(LOCALES.map((l) => l.id.slice(0, 2)).sort());
      for (const w of Object.values(words)) expect(Object.keys(w)).toEqual(Object.keys(words.en!));
    }
  });

  it("starts gently, and never speeds a line up", async () => {
    const { rpc } = await runFolder(`${EXAMPLES}/gentle-start`);
    const paths = [200, 10].map((speed) => ({ feature: "innerWall", points: [0, 0, 9, 0], width: 0.4, speed }));
    const layers = [0, 2, 3].map((index) => ({ index, z: 0.2, paths }));
    const changed = JSON.parse(decode(await rpc.call<ArrayBuffer>("layers", ["gentle", encode({ print: {}, layers })]))) as { index: number; paths: { speed: number }[] }[];
    expect(changed.map((l) => [l.index, ...l.paths.map((p) => p.speed)])).toEqual([[0, 25, 10], [2, 25, 10]]);
  });

  it("holds tall parts, or stops, and leaves the rest alone", async () => {
    const parts = [{ name: "Torre", size: [10, 40, 60] }, { name: "Cubo", size: [20, 20, 20] }];
    const ask = async (settings: object, process: object, list = parts) => {
      const { rpc, calls } = await runFolder(`${EXAMPLES}/tall-parts`, { language: "pt-BR", settings: { ...settings }, host: { "plate.parts": () => list } });
      return { said: await rpc.call("beforeSlice", [{ process }]), told: calls.filter(([c]) => c === "notify").map((c) => c[1]) };
    };
    const auto = { brim_type: "auto_brim", brim_width: 5 };
    expect(await ask({}, auto)).toEqual({ said: { settings: { brim_type: "outer_only", brim_width: 8 } }, told: ["Pus uma borda para segurar: Torre"] });
    expect((await ask({ action: "stop" }, auto)).said).toEqual({ stop: expect.stringContaining("Torre: alta e fina") });
    expect((await ask({}, { brim_type: "outer_only", brim_width: 5 })).said).toBeUndefined();
    expect((await ask({}, auto, parts.slice(1))).said).toBeUndefined();
    expect((await ask({}, auto, [])).said).toBeUndefined();
  });

  it("draws a closed vase at any size, and a cancelled question adds nothing", async () => {
    let size: object | null = null;
    const { rpc, calls } = await runFolder(`${EXAMPLES}/twisted-vase`, { host: { "storage.get": () => ({}), ask: () => size } });
    await rpc.call("command", ["new-vase", {}]);
    expect(calls.map(([c]) => c)).not.toContain("plate.add");
    const base = { height: 120, width: 80, ripples: 8, depth: 5, twist: 90, single: true };
    for (const other of [{}, { height: 20, width: 20, depth: 20, ripples: 24, twist: -360 }, { ripples: 0, depth: 0, twist: 0 }]) {
      calls.length = 0;
      size = { ...base, ...other };
      await rpc.call("command", ["new-vase", {}]);
      const shape = calls.find(([c]) => c === "plate.add")![1];
      expect(volumeOf(shape)).toBeGreaterThan(500);
      expect(Math.max(...mesh(shape).positions.filter((_, i) => i % 3 === 2))).toBeCloseTo((size as typeof base).height);
      expect(calls.find(([c]) => c === "process.set")![1]).toMatchObject({ spiral_mode: true });
    }
    calls.length = 0;
    size = { ...base, single: false };
    await rpc.call("command", ["new-vase", {}]);
    expect(calls.map(([c]) => c)).not.toContain("process.set");
  });

  it("makes a closed box and a lid that goes around it", async () => {
    const size = { width: 60, depth: 40, height: 25, wall: 2, gap: 0.25 };
    const { rpc, calls } = await runFolder(`${EXAMPLES}/box-with-lid`, { host: { "storage.get": () => ({}), ask: () => size } });
    await rpc.call("command", ["new-box", {}]);
    const added = calls.filter(([c]) => c === "plate.add");
    expect(added.map((a) => (a[2] as { name: string }).name)).toEqual(["Box", "Lid"]);
    expect(volumeOf(added[0]![1])).toBeCloseTo(64 * 44 * 27 - 60 * 40 * 25, 0);
    expect(volumeOf(added[1]![1])).toBeCloseTo(68.5 * 48.5 * 10 - 64.5 * 44.5 * 8, 0);
  });

  it("works out a price without any permission", async () => {
    const { rpc, manifest } = await runFolder(`${EXAMPLES}/print-price`);
    expect(manifest.permissions).toBeUndefined();
    await rpc.call("afterSlice", [{ gramsPerFilament: [40, 10], printSeconds: 7200 }]);
    await rpc.call("panelEvent", ["price", { id: "copies", value: 3 }]);
    const nodes = panelNodes(await rpc.call("panelRender", ["price"]));
    // (50 g at 20 a kilo + 2 h at 0.50) doubled, three times.
    expect(nodes.at(-1)).toEqual({ type: "value", label: "Charge", value: "12.00" });
  });

  it("writes the layer on the screen and leaves the rest alone", async () => {
    const { rpc } = await runFolder(`${EXAMPLES}/layer-on-screen`);
    const run = async (g: string) => decode(await rpc.call<ArrayBuffer>("gcode", [encode(g)]));
    expect(await run("G28\n;LAYER_CHANGE\nG1 X1\n;LAYER_CHANGE\nG1 X2\n")).toBe(
      "G28\n;LAYER_CHANGE\nM117 Layer 1/2\nG1 X1\n;LAYER_CHANGE\nM117 Layer 2/2\nG1 X2\n",
    );
    expect(await run("G28\n")).toBe("");
  });

  it("opens an OFF model", async () => {
    const { rpc } = await runFolder(`${EXAMPLES}/open-off-files`);
    const cube = `OFF # a cube
8 6 12
0 0 0  10 0 0  10 10 0  0 10 0  0 0 10  10 0 10  10 10 10  0 10 10
4 0 3 2 1  4 4 5 6 7  4 0 1 5 4  4 1 2 6 5  4 2 3 7 6  4 3 0 4 7`;
    const [part] = await rpc.call<unknown[]>("import", ["off", { name: "cube", bytes: encode(cube) }]);
    expect(volumeOf(part)).toBeCloseTo(1000);
    await expect(rpc.call("import", ["off", { name: "x", bytes: encode("solid x") }])).rejects.toThrow("not an OFF file");
  });

  it("follows and drives a Bambu A1 mini", async () => {
    const { rpc, calls } = await runFolder(`${EXAMPLES}/bambu-a1-mini`, { settings: { serial: "0309" } });
    const hear = async (print: object) => printerStatus(await rpc.call("message", [{ connection: "printer", payload: JSON.stringify({ print }) }]));
    await rpc.call("printerConnect");
    expect(calls.map(([c]) => c)).toEqual(["mqtt.open", "mqtt.publish"]);
    expect(await rpc.call("printerStatus")).toBeUndefined();

    await hear({ gcode_state: "IDLE", nozzle_temper: 25, nozzle_target_temper: 0, lights_report: [{ node: "chamber_light", mode: "on" }] });
    expect(await hear({ nozzle_temper: 26 })).toMatchObject({ state: "idle", nozzle: { now: 26, target: 0 }, light: true });

    calls.length = 0;
    const job = { id: "j1", fileName: "vase.gcode.3mf", name: "vase", options: { leveling: true, ams: true }, gramsPerFilament: [3, 4] };
    await rpc.call("printerPrint", [job]);
    expect(calls[0]).toEqual(["upload", "files", "/vase.gcode.3mf", job]);
    expect(calls[1]!.slice(0, 3)).toEqual(["mqtt.publish", "printer", "device/0309/request"]);
    expect(JSON.parse(calls[1]![3] as string)).toMatchObject({
      print: { command: "project_file", url: "file:///sdcard/vase.gcode.3mf", bed_leveling: true, use_ams: true, ams_mapping: [0, 1] },
    });

    expect(await hear({ gcode_state: "RUNNING", mc_percent: 12, mc_remaining_time: 30 })).toMatchObject({
      state: "printing",
      progress: 12,
      remainingSeconds: 1800,
    });
    await expect(rpc.call("printerPrint", [job])).rejects.toThrow("busy");
    await rpc.call("printerCommand", ["setTemperature", { part: "bed", celsius: 60 }]);
    expect(JSON.parse(calls.at(-1)![3] as string)).toMatchObject({ print: { command: "gcode_line", param: "M140 S60\n" } });
  });
});

describe("starters for someone's idea", () => {
  const STARTERS = "resources/plugin-starters";

  it("print mode slows down the outer wall and nothing else", async () => {
    const { rpc } = await runFolder(`${STARTERS}/print-mode`);
    const paths = ["innerWall", "outerWall"].map((feature) => ({ feature, points: [0, 0, 9, 0], width: 0.4, speed: 200 }));
    const layers = [0, 1].map((index) => ({ index, z: 0.2, paths }));
    const [changed, ...rest] = JSON.parse(decode(await rpc.call<ArrayBuffer>("layers", ["mode", encode({ print: {}, layers })]))) as {
      index: number;
      paths: { speed: number }[];
    }[];
    expect(rest).toEqual([]);
    expect(changed!.index).toBe(1);
    expect(changed!.paths.map((p) => p.speed)).toEqual([200, 40]);
  });

  it("command puts a closed box of the size asked for on the plate, and nothing when given up", async () => {
    let size: object | undefined = { width: 30, depth: 20, height: 10 };
    const { rpc, calls } = await runFolder(`${STARTERS}/command`, { host: { ask: () => size } });
    await rpc.call("command", ["run", {}]);
    expect(volumeOf(calls.find(([c]) => c === "plate.add")![1])).toBeCloseTo(6000);
    calls.length = 0;
    size = undefined;
    await rpc.call("command", ["run", {}]);
    expect(calls.map(([c]) => c)).toEqual(["ask"]);
  });

  it("panel shows the time and the plastic of the last slice", async () => {
    const { rpc, manifest } = await runFolder(`${STARTERS}/panel`);
    expect(manifest.permissions).toBeUndefined();
    expect(panelNodes(await rpc.call("panelRender", ["panel"]))).toHaveLength(1);
    await rpc.call("afterSlice", [{ gramsPerFilament: [40, 10.04], printSeconds: 7200 }]);
    expect(panelNodes(await rpc.call("panelRender", ["panel"])).map((n) => "value" in n && n.value)).toEqual(["120 min", "50.0 g"]);
  });

  it("importer reads its format and explains a wrong line", async () => {
    const { rpc } = await runFolder(`${STARTERS}/importer`);
    const read = (text: string) => rpc.call<unknown[]>("import", ["points", { name: "x", bytes: encode(text) }]);
    expect(mesh((await read("0 0 0 1 0 0 0 1 0\n0 0 0 0 1 0 0 0 1\n"))[0]).triangles).toHaveLength(6);
    await expect(read("0 0 0")).rejects.toThrow("9 números");
  });

  it("hook writes its message before the first layer only", async () => {
    const { rpc } = await runFolder(`${STARTERS}/hook`, { settings: { message: "Oi" } });
    const run = async (g: string) => decode(await rpc.call<ArrayBuffer>("gcode", [encode(g)]));
    expect(await run("G28\n;LAYER_CHANGE\nG1 X1\n;LAYER_CHANGE\n")).toBe("G28\nM117 Oi\n;LAYER_CHANGE\nG1 X1\n;LAYER_CHANGE\n");
    expect(await run("G28\n")).toBe("");
  });
});

it("the plugin of the guide does what the guide says", async () => {
  const guide = readFileSync(resolve(import.meta.dirname, "../../../../../../docs/plugins/build-a-plugin.md"), "utf8");
  const code = /```js\n([^]*?)```/.exec(guide)![1]!;
  const { rpc } = await runPlugin(code, { settings: { layers: 1, speed: 25 } });
  const paths = [{ feature: "outerWall", points: [0, 0, 9, 0], width: 0.4 }];
  const layers = [0, 1].map((index) => ({ index, z: 0.2, paths }));
  const changed = JSON.parse(decode(await rpc.call<ArrayBuffer>("layers", ["gentle", encode({ print: {}, layers })]))) as unknown;
  expect(changed).toEqual([{ index: 0, paths: [{ ...paths[0], from: 0, speed: 25 }] }]);
});
