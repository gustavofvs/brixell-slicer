import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmHost } from "@/components/ui/confirm";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { SlicerProvider } from "../../slicer/SlicerContext";
import { testSetup } from "../../slicer/ui/fixtures";
import { pluginHost } from "../runtime/host";
import type { Installed, Manifest, Offer } from "../types";
import { aiRequest } from "./CreatePlugin";
import { PluginsScreen } from "./PluginsScreen";

type Answer = (args: Record<string, unknown>) => unknown;
const calls = vi.fn();
let answers: Record<string, Answer> = {};

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  convertFileSrc: (path: string) => path,
  invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
    calls(cmd, args);
    return answers[cmd]?.(args);
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: async () => "/p" }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

const manifest = (id: string, name: string, more: Partial<Manifest> = {}): Manifest => ({
  id,
  name,
  version: "1.0.0",
  description: `O que ${name} faz.`,
  author: { name: "ana" },
  license: "MIT",
  permissions: [],
  contributes: { printModes: [], commands: [], panels: [], importers: [], hooks: [] },
  settings: [],
  ...more,
});
const installed = (m: Manifest, more: Partial<Installed> = {}): Installed => ({
  manifest: m,
  official: false,
  example: false,
  enabled: true,
  source: { type: "file" },
  grants: [],
  missing: [],
  modes: [],
  settings: {},
  problem: null,
  compatible: true,
  ...more,
});

const arcs = installed(
  manifest("arcs", "Arcos", {
    contributes: {
      printModes: [{ id: "arcs", name: "Arcos", description: "Imprime arcos.", layers: false }],
      commands: [],
      panels: [],
      importers: [],
      hooks: [],
    },
  }),
  { official: true, source: { type: "official" } },
);
const spy = manifest("spy", "Espião", { permissions: ["plate.read"] });
const commit = "0123456789abcdef0123456789abcdef01234567";
const listed = {
  id: "spy",
  name: "Espião",
  description: "Conta peças.",
  author: "ana",
  version: "1.0.0",
  repository: "ana/spy",
  path: null,
  commit,
  adds: ["command"],
};
const offer: Offer = {
  manifest: spy,
  source: { type: "github", repository: "ana/spy", path: null, commit },
  grants: ["net:example.com", "plate.read"],
  added: [],
  installed: null,
};

async function show() {
  await act(() => pluginHost.load());
  return render(
    <TooltipProvider>
      <SlicerProvider setup={testSetup} initialView="plugins">
        <PluginsScreen />
      </SlicerProvider>
    </TooltipProvider>,
  );
}

beforeEach(() => {
  calls.mockReset();
  answers = {
    plugins_list: () => ({ plugins: [arcs], broken: [] }),
    plugins_catalog: () => ({ plugins: [listed], blocked: {} }),
    plugin_inspect: () => offer,
    plugin_install: () => installed(spy, { grants: offer.grants }),
    plugin_secrets: () => [],
    get_printer_setup: () => testSetup,
    list_printers: () => [testSetup.machine],
  };
});

describe("CreatePlugin", () => {
  it("makes a starter from the idea and shows what it may do", async () => {
    const user = userEvent.setup();
    answers.plugin_starter = () => "/p/meu-painel";
    await show();
    await user.click(screen.getByRole("tab", { name: t.plugins.tabs.create }));
    const make = screen.getByRole("button", { name: t.plugins.create.make });
    expect(make).toBeDisabled();
    await user.type(screen.getByLabelText(t.plugins.create.idea), "Mostra o custo de luz.");
    await user.click(screen.getByRole("radio", { name: new RegExp(t.plugins.create.kinds.panel) }));
    await user.type(screen.getByLabelText(t.plugins.create.name), "Meu painel");
    await user.click(make);
    await waitFor(() =>
      expect(calls).toHaveBeenCalledWith("plugin_starter", {
        parent: "/p",
        starter: { kind: "panel", name: "Meu painel", idea: "Mostra o custo de luz.", author: t.plugins.create.someone },
      }),
    );
    expect(calls).toHaveBeenCalledWith("plugin_inspect", { from: { type: "folder", path: "/p/meu-painel" } });
  });

  it("asks an AI with the idea and documents that exist here", () => {
    const text = aiRequest("printer", "Luz", "Liga a minha impressora.");
    expect(text).toContain("Liga a minha impressora.");
    const files = [...text.matchAll(/\/main\/(docs\S+)/g)].map((m) => m[1]!);
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) expect(existsSync(resolve(import.meta.dirname, "../../../../../..", f)), f).toBe(true);
  });
});

describe("PluginsScreen", () => {
  it("keeps official and community plugins apart", async () => {
    answers.plugins_list = () => ({ plugins: [arcs, installed(spy)], broken: [] });
    await show();
    const under = (title: string) => within(screen.getByRole("heading", { level: 2, name: title }).closest("section")!);
    expect(under(t.plugins.official).getByRole("button", { name: "Arcos" })).toBeInTheDocument();
    expect(under(t.plugins.community).getByRole("button", { name: "Espião" })).toBeInTheDocument();
    expect(under(t.plugins.community).queryByRole("button", { name: "Arcos" })).toBeNull();
  });

  it("marks what is official and what is in beta, also where plugins are found", async () => {
    const beta = { ...arcs, manifest: { ...arcs.manifest, beta: true, caution: "Pode empenar." } };
    answers.plugins_list = () => ({ plugins: [beta], broken: [] });
    await show();
    await userEvent.click(screen.getByRole("tab", { name: t.plugins.tabs.catalog }));
    const card = within((await screen.findByRole("button", { name: "Arcos" })).closest("article")!);
    expect(card.getByText(t.plugins.officialBadge)).toBeInTheDocument();
    expect(card.getByText(t.plugins.betaBadge)).toBeInTheDocument();
    expect(card.getByText(t.plugins.betaNote)).toBeInTheDocument();
    const other = within((await screen.findByRole("button", { name: "Espião" })).closest("article")!);
    expect(other.queryByText(t.plugins.officialBadge)).toBeNull();
    expect(other.queryByText(t.plugins.betaBadge)).toBeNull();
  });

  it("says what to be careful with before a print mode in beta goes on, once", async () => {
    localStorage.clear();
    const mode = { ...arcs, manifest: { ...arcs.manifest, beta: true, caution: "Pode empenar." } };
    answers.plugins_list = () => ({ plugins: [mode], broken: [] });
    answers.plugin_set_mode = ({ on }) => ({ ...mode, modes: on ? ["arcs"] : [] });
    await show();
    render(<ConfirmHost />);
    await userEvent.click(screen.getByRole("button", { name: "Arcos" }));
    const toggle = () => screen.getByRole("switch", { name: "Arcos", hidden: true });
    await userEvent.click(toggle());
    await userEvent.click(await screen.findByRole("button", { name: t.plugins.cancel }));
    expect(calls).not.toHaveBeenCalledWith("plugin_set_mode", expect.anything());
    await userEvent.click(toggle());
    expect(screen.getAllByText(/Pode empenar\./).length).toBeGreaterThan(1);
    await userEvent.click(await screen.findByRole("button", { name: t.plugins.betaAccept }));
    await waitFor(() => expect(toggle()).toBeChecked());
    await userEvent.click(toggle());
    await waitFor(() => expect(toggle()).not.toBeChecked());
    await userEvent.click(toggle());
    await waitFor(() => expect(toggle()).toBeChecked());
    expect(screen.queryByRole("button", { name: t.plugins.betaAccept })).toBeNull();
  });

  it("turns one off", async () => {
    answers.plugin_set_enabled = ({ enabled }) => ({ ...arcs, enabled });
    await show();
    await userEvent.click(screen.getByRole("switch", { name: t.plugins.turnOn("Arcos") }));
    expect(calls).toHaveBeenCalledWith("plugin_set_enabled", { id: "arcs", enabled: false });
    await waitFor(() => expect(screen.getByRole("switch", { name: t.plugins.turnOn("Arcos") })).not.toBeChecked());
  });

  it("one that asks for more stays off until the person accepts", async () => {
    answers.plugins_list = () => ({ plugins: [installed(spy, { enabled: false, grants: ["gcode"], missing: ["gcode"] })], broken: [] });
    await show();
    expect(screen.getByText(t.plugins.asksMore)).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: t.plugins.turnOn("Espião") })).toBeDisabled();
  });

  it("shows what a plugin may do before installing the reviewed commit", async () => {
    await show();
    await userEvent.click(screen.getByRole("tab", { name: t.plugins.tabs.catalog }));
    await userEvent.click(await screen.findByRole("button", { name: new RegExp(t.plugins.install) }));
    const dialog = await screen.findByRole("dialog", { name: t.plugins.installTitle("Espião") });
    expect(calls).toHaveBeenCalledWith("plugin_inspect", { from: { type: "link", link: `https://github.com/ana/spy/tree/${commit}` } });
    expect(calls).not.toHaveBeenCalledWith("plugin_install", expect.anything());
    // It sees the parts and talks to a site: the pair that needs a warning.
    expect(within(dialog).getByText(t.plugins.leakWarning("example.com"))).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: t.plugins.install }));
    expect(calls).toHaveBeenCalledWith("plugin_install", { id: "spy", accepted: offer.grants });
  });

  it("refuses a listed plugin that turns out to be another", async () => {
    answers.plugin_inspect = () => ({ ...offer, manifest: { ...spy, id: "other" } });
    await show();
    await userEvent.click(screen.getByRole("tab", { name: t.plugins.tabs.catalog }));
    await userEvent.click(await screen.findByRole("button", { name: new RegExp(t.plugins.install) }));
    await waitFor(() => expect(calls).toHaveBeenCalledWith("plugin_inspect", expect.anything()));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("turns off a plugin found to do harm when the app opens", async () => {
    let harmful = true;
    answers.plugins_list = () => ({ plugins: [installed(spy, { enabled: harmful })], broken: [] });
    answers.plugins_catalog = () => {
      harmful = false;
      return { plugins: [], blocked: { spy: "manda peças para fora" } };
    };
    const stop = pluginHost.connect();
    await waitFor(() => expect(pluginHost.get("spy")?.enabled).toBe(false));
    stop();
  });
});

describe("examples", () => {
  const raw = readFileSync(resolve(import.meta.dirname, "../../../../../../docs/plugins/examples/tall-parts/plugin.json"), "utf8");
  const source = JSON.parse(raw) as Manifest & { repository?: string };
  const example = installed(manifest("tall-parts", source.name, { ...source, icon: undefined, contributes: { ...manifest("", "").contributes, ...source.contributes } }), {
    official: true,
    example: true,
    enabled: false,
    source: { type: "official" },
  });
  const files: Record<string, string> = { "plugin.json": raw, "main.js": "brixell.register({});" };

  it("stands apart, shows its code and becomes someone's own plugin", async () => {
    answers.plugins_list = () => ({ plugins: [arcs, example], broken: [] });
    answers.plugin_file = (a) => new TextEncoder().encode(files[a.path as string]).buffer;
    answers.plugin_copy = () => "/p/meu-aviso";
    const user = userEvent.setup();
    await show();
    const group = screen.getByRole("heading", { name: t.plugins.examples.title }).closest("section")!;
    expect(within(group).queryByText("Arcos")).toBeNull();
    await user.click(within(group).getByRole("button", { name: "Segurar peças altas" }));
    expect(screen.getByText(t.plugins.examples.notPrinted)).toBeInTheDocument();
    expect(await screen.findByText("brixell.register({});")).toBeInTheDocument();
    await user.type(screen.getByLabelText(t.plugins.examples.mine), "Meu aviso");
    await user.click(screen.getByRole("button", { name: t.plugins.examples.copy }));
    await waitFor(() => expect(calls).toHaveBeenCalledWith("plugin_inspect", { from: { type: "folder", path: "/p/meu-aviso" } }));
    const sent = calls.mock.calls.find(([c]) => c === "plugin_copy")![1] as { id: string; parent: string; name: string; manifest: string };
    expect(sent).toMatchObject({ id: "tall-parts", parent: "/p", name: "Meu aviso" });
    const mine = JSON.parse(sent.manifest) as Manifest;
    expect(mine).toMatchObject({ id: "{{id}}", name: "Meu aviso", permissions: source.permissions });
    // In the words this person reads, and with nothing else changed.
    expect(mine.settings.map((x) => x.label)).toEqual(["Quando tiver uma", "Alta quer dizer"]);
    expect(mine.settings[1]).toMatchObject({ key: "ratio", default: 5, min: 2 });
    expect(Object.keys(mine)).toEqual(Object.keys(source));
  });
});
