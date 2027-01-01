import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { allPrints } from "../learn/prints";
import type { GuidePlan } from "./guide/plan";
import type { Recipe } from "./guide/recipe";
import { meshCache } from "./meshCache";
import { SlicerProvider, useSlicer } from "./SlicerContext";
import { allPlates } from "./state";
import type { ModelInfo, PrinterSetup, SliceResult } from "./types";

const invoke = vi.hoisted(() => vi.fn());
const confirm = vi.hoisted(() => vi.fn());
const saveDialog = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: saveDialog, open: vi.fn() }));
vi.mock("@/components/ui/confirm", () => ({ confirm }));

const setup = {
  machine: { name: "Kobra 4", bedSize: [250, 250], maxHeight: 250 },
  processes: [{ name: "0.20", layerHeight: 0.2, values: {}, user: false }],
  defaultProcess: "0.20",
  filaments: [],
  defaultFilament: "PLA",
  settings: [],
  strengths: [],
} as unknown as PrinterSetup;

/** A 20 mm cube's corners, packed as Rust sends a mesh. */
function cubeBytes(): ArrayBuffer {
  const bytes = new ArrayBuffer(8 + 8 * 16 + 12);
  const view = new DataView(bytes);
  view.setUint32(0, 8, true);
  view.setUint32(4, 1, true);
  for (let i = 0; i < 8; i++) for (let k = 0; k < 3; k++) view.setFloat32(8 + i * 12 + k * 4, (i >> k) & 1 ? 20 : 0, true);
  for (let k = 0; k < 3; k++) view.setUint32(104 + k * 4, k, true);
  return bytes;
}

let nextId = 0;
const model = (name: string): ModelInfo =>
  ({
    id: ++nextId,
    name,
    source: `/tmp/${name}`,
    report: {
      bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 20 } },
      triangleCount: 12,
      openEdges: 0,
      isWatertight: true,
      isInverted: false,
    },
  }) as unknown as ModelInfo;

const calls = (command: string) => invoke.mock.calls.filter(([name]) => name === command).map(([, args]) => args as Record<string, unknown>);

async function start() {
  const { result } = renderHook(() => useSlicer(), { wrapper: ({ children }) => <SlicerProvider setup={setup}>{children}</SlicerProvider> });
  await act(async () => {});
  const add = () => act(() => result.current.actions.addPrimitive("cube"));
  return { slicer: result, add };
}

beforeEach(() => {
  meshCache.clear();
  localStorage.clear();
  vi.clearAllMocks();
  invoke.mockImplementation(async (command: string) => {
    switch (command) {
      case "add_primitive":
      case "duplicate_model":
        return model("cube.stl");
      case "simplify_model":
        return model("simple.stl");
      case "get_mesh":
        return cubeBytes();
      case "get_printer_setup":
      case "printer_setup":
        return setup;
      case "list_printers":
        return [setup.machine];
      default:
        return undefined;
    }
  });
});

describe("SlicerProvider", () => {
  it("asks about one import at a time, so files opened meanwhile are not dropped", async () => {
    const { slicer, add } = await start();
    await add();
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args: { paths?: string[] }) =>
      command === "open_models" ? { models: args.paths!.map((p) => model(p.split("/").pop()!)), errors: [], details: [] } : base(command, args),
    );
    const answers: ((id: string) => void)[] = [];
    confirm.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    await act(async () => {
      void slicer.current.actions.openFiles(["/tmp/a.stl"]);
      void slicer.current.actions.openFiles(["/tmp/b.stl"]);
    });
    expect(answers).toHaveLength(1);
    await act(async () => answers[0]!("__cancel__"));
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    expect(calls("open_models")).toHaveLength(0);
    await act(async () => answers[1]!("__new__"));
    await vi.waitFor(() => expect(calls("open_models").map((c) => c.paths)).toEqual([["/tmp/b.stl"]]));
    confirm.mockReset();
  });

  it("saves a tab being closed in its own file, not in the open tab's", async () => {
    const { slicer, add } = await start();
    await add();
    saveDialog.mockResolvedValueOnce("/tmp/a.3mf");
    await act(() => slicer.current.actions.saveProject());
    const first = slicer.current.activeProjectTabId;
    await add();

    act(() => slicer.current.actions.newProjectTab());
    await add();
    saveDialog.mockResolvedValueOnce("/tmp/b.3mf");
    await act(() => slicer.current.actions.saveProject());

    confirm.mockResolvedValueOnce("save");
    await act(() => slicer.current.actions.closeProjectTab(first));
    const saves = calls("save_project");
    expect(saves.map((c) => c.path)).toEqual(["/tmp/a.3mf", "/tmp/b.3mf", "/tmp/a.3mf"]);
    expect((saves[2]!.objects as unknown[]).length).toBe(2);
    expect(slicer.current.projectTabs.map((tab) => tab.path)).toEqual(["/tmp/b.3mf"]);
  });

  it("puts made pieces in a project of their own, with the feet on another plate", async () => {
    const { slicer, add } = await start();
    await add();
    const [sign, letters, foot] = ["Ana", "Ana", "Ana foot"].map((name) => ({ ...model(name), source: "" })) as [ModelInfo, ModelInfo, ModelInfo];
    const plain = invoke.getMockImplementation()!;
    const own = { settings: {}, paint: { support: [], seam: [], fuzzy: [], color: [] } };
    invoke.mockImplementation(async (command: string, args: unknown) =>
      command === "make_pieces"
        ? {
            models: [sign, foot],
            details: [
              { id: sign.id, filament: 1, ...own, volumes: [{ model: letters, kind: "part", filament: 2, settings: {} }] },
              { id: foot.id, filament: 1, ...own, volumes: [] },
            ],
            feet: [foot.id],
          }
        : plain(command, args),
    );
    const piece = { kind: "deskSign", text: "Ana", second: "", font: "Fredoka", size: 150, holes: true } as const;
    let done = false;
    await act(async () => {
      done = await slicer.current.actions.addPieces([piece], { base: "#1f5fd0", letters: "#f4f4f2" }, false);
    });
    expect(done).toBe(true);
    expect(slicer.current.projectTabs).toHaveLength(2);
    // No ACE here: the two colours are swapped by hand.
    expect(slicer.current.state.manualSwap).toBe(true);
    const plates = allPlates(slicer.current.state);
    expect(plates.map((p) => p.map((o) => o.name))).toEqual([["Ana"], ["Ana foot"]]);
    expect(plates[0]![0]!.volumes?.[0]?.filament).not.toBe(plates[0]![0]!.filament);
    expect(slicer.current.state.slots.slice(0, 2).map((s) => s.color)).toEqual(["#1f5fd0", "#f4f4f2"]);
  });

  it("opens the project of a site in a tab of its own, not saved yet", async () => {
    const { slicer, add } = await start();
    await add();
    const plain = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args: unknown) => {
      if (command === "download_link") return "/tmp/brixell-links/1/order 42.3mf";
      if (command === "open_project")
        return {
          app: { printer: setup.machine.name, process: "0.20", overrides: {}, slots: [], objects: [{ filament: 1, placement: { x: 0, y: 0, rotation: [0, 0, 0], scale: 1 } }] },
          models: [model("cup")],
        };
      return plain(command, args);
    });
    await act(() => slicer.current.actions.openLink("https://shop.example/order"));
    expect(calls("download_link")).toEqual([{ url: "https://shop.example/order" }]);
    expect(slicer.current.projectTabs.map((tab) => [tab.title, tab.path, tab.partCount])).toEqual([
      [slicer.current.projectTabs[0]!.title, null, 1],
      ["order 42", null, 1],
    ]);
    expect(slicer.current.recent).toEqual([]);
  });

  it("remembers a part Brix configured when its G-code is saved, and only then", async () => {
    const { slicer, add } = await start();
    await add();
    const plan = { answers: { purpose: "use", taste: "balanced" }, facts: { lowAdhesion: true }, materials: ["PLA"], places: [] } as unknown as GuidePlan;
    const recipe = { taste: "beautiful", process: "0.20", values: {}, tuning: {}, decisions: [], reasons: [], learned: { grip: 1 } } as Recipe;
    const result = { gcodePath: "/tmp/slice.gcode", summary: { printSeconds: 60, gramsPerFilament: [1] }, cost: { total: 1 } } as unknown as SliceResult;
    act(() => slicer.current.actions.guideChoose(plan, recipe, result));
    expect(allPrints()).toEqual([]);
    saveDialog.mockResolvedValueOnce("/tmp/x.gcode");
    await act(() => slicer.current.actions.saveGcode());
    expect(allPrints()).toMatchObject([{ machine: "Kobra 4", purpose: "use", taste: "beautiful", lowAdhesion: true, learned: { grip: 1 }, printerId: null }]);
  });

  it("copies keep the part's own settings and never land on each other", async () => {
    const { slicer, add } = await start();
    await add();
    const id = slicer.current.state.objects[0]!.id;
    act(() => slicer.current.dispatch({ type: "setObjectExtras", id, extras: { settings: { wall_loops: 5 } } }));
    await act(() => slicer.current.actions.duplicateMany([id, id, id]));
    const { objects } = slicer.current.state;
    expect(objects).toHaveLength(4);
    expect(objects.every((o) => o.settings?.wall_loops === 5)).toBe(true);
    expect(new Set(objects.map((o) => `${o.placement.x},${o.placement.y}`)).size).toBe(4);
  });

  it("undo brings the shape back after simplifying", async () => {
    const { slicer, add } = await start();
    await add();
    const { id } = slicer.current.state.objects[0]!;
    await act(async () => void (await slicer.current.actions.simplifyModel(id, 0.5)));
    expect(slicer.current.state.objects[0]!.id).not.toBe(id);
    expect(calls("remove_model")).toEqual([]);
    act(() => slicer.current.actions.undo());
    expect(slicer.current.state.objects[0]!.id).toBe(id);
  });
});
