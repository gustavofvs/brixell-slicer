import { invoke } from "@tauri-apps/api/core";
import type { ModelInfo, SettingValue } from "../slicer/types";
import type { Broken, Catalog, Installed, Offer, PluginJob, PluginMesh } from "./types";

export type Place = { type: "file"; path: string } | { type: "folder"; path: string } | { type: "link"; link: string };

/** `printer` has no starter: it takes research before the first line. */
export const STARTERS = ["printMode", "command", "panel", "importer", "hook"] as const;

export interface Starter {
  kind: (typeof STARTERS)[number];
  name: string;
  /** What it should do, in the person's words. */
  idea: string;
  author: string;
}

export interface HttpAnswer {
  status: number;
  contentType: string;
  text?: string;
  base64?: string;
}

const head = (values: Record<string, string>) => ({ headers: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, encodeURIComponent(v)])) });

/** Layout `plugin_add_mesh` reads: u32 points, u32 triangles, f32 xyz…, u32 abc…. */
export function packMesh({ positions, triangles }: PluginMesh): Uint8Array {
  const out = new Uint8Array(8 + positions.byteLength + triangles.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, positions.length / 3, true);
  view.setUint32(4, triangles.length / 3, true);
  out.set(new Uint8Array(positions.buffer, positions.byteOffset, positions.byteLength), 8);
  out.set(new Uint8Array(triangles.buffer, triangles.byteOffset, triangles.byteLength), 8 + positions.byteLength);
  return out;
}

export const pluginApi = {
  list: (reload = false) => invoke<{ plugins: Installed[]; broken: Broken[] }>("plugins_list", { reload }),
  catalog: () => invoke<Catalog>("plugins_catalog"),
  /** Writes a small working plugin in a new folder inside `parent`; gives the folder. */
  starter: (parent: string, starter: Starter) => invoke<string>("plugin_starter", { parent, starter }),
  /** Copies a plugin into a new folder under the person's name; `{{id}}` in `manifest` becomes its id. */
  copy: (id: string, parent: string, name: string, manifest: string) => invoke<string>("plugin_copy", { id, parent, name, manifest }),
  /** Reads a plugin without installing it. */
  inspect: (from: Place) => invoke<Offer>("plugin_inspect", { from }),
  install: (id: string, accepted: string[]) => invoke<Installed>("plugin_install", { id, accepted }),
  remove: (id: string) => invoke<void>("plugin_remove", { id }),
  setEnabled: (id: string, enabled: boolean) => invoke<Installed>("plugin_set_enabled", { id, enabled }),
  accept: (id: string, accepted: string[]) => invoke<Installed>("plugin_accept", { id, accepted }),
  /** Turns it off because it keeps failing. */
  stop: (id: string, why: string) => invoke<Installed>("plugin_stop", { id, why }),
  setMode: (id: string, mode: string, on: boolean) => invoke<Installed>("plugin_set_mode", { id, mode, on }),
  setSettings: (id: string, values: Record<string, SettingValue>) => invoke<Installed>("plugin_set_settings", { id, values }),
  /** Which secrets are saved; what they are stays in the keychain. */
  secrets: (id: string) => invoke<string[]>("plugin_secrets", { id }),
  setSecret: (id: string, key: string, value: string) => invoke<void>("plugin_set_secret", { id, key, value }),
  forgetCertificates: (id: string) => invoke<void>("plugin_forget_certificates", { id }),
  code: (id: string) => invoke<string>("plugin_code", { id }),
  file: (id: string, path: string) => invoke<ArrayBuffer>("plugin_file", { id, path }),
  storage: (id: string) => invoke<Record<string, unknown>>("plugin_storage", { id }),
  setStorage: (id: string, key: string, value: unknown) => invoke<void>("plugin_set_storage", { id, key, value }),

  /** The question a slice is waiting on, and its answer. */
  take: (call: number) => invoke<ArrayBuffer>("plugin_take", { call }),
  answer: (call: number, answer: ArrayBuffer) => invoke<void>("plugin_answer", new Uint8Array(answer), head({ "x-call": String(call) })),
  refuse: (call: number, why: string) => invoke<void>("plugin_answer", new Uint8Array(), head({ "x-call": String(call), "x-error": why })),

  addMesh: (mesh: PluginMesh, name: string) => invoke<ModelInfo>("plugin_add_mesh", packMesh(mesh), head({ "x-name": name })),
  gcode: (id: string, gcode: string) => invoke<ArrayBuffer>("plugin_gcode", { id, gcode }),
  readFile: (path: string) => invoke<ArrayBuffer>("plugin_read_file", { path }),
  writeFile: (path: string, data: Uint8Array) => invoke<void>("plugin_write_file", data, head({ "x-path": path })),

  http: (id: string, connection: string, request: Record<string, unknown>, job?: string) => invoke<HttpAnswer>("plugin_http", { id, connection, request, job }),
  mqttOpen: (id: string, connection: string) => invoke<void>("plugin_mqtt_open", { id, connection }),
  mqttPublish: (id: string, connection: string, topic: string, payload: string) => invoke<void>("plugin_mqtt_publish", { id, connection, topic, payload }),
  hangUp: (id: string) => invoke<void>("plugin_hang_up", { id }),
  upload: (id: string, connection: string, path: string, job: string) => invoke<void>("plugin_upload", { id, connection, path, job }),
  prepareJob: (id: string, gcode: string, name: string, pauses: number[], machine: string) =>
    invoke<PluginJob>("plugin_prepare_job", { id, gcode, name, pauses, machine }),
};
