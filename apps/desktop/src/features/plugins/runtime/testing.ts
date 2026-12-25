import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Manifest } from "../types";
import { Rpc } from "./rpc";

const REPO = resolve(import.meta.dirname, "../../../../../..");
const RUNTIME = readFileSync(resolve(import.meta.dirname, "worker.js"), "utf8");

/** Runs code the way its worker would, in this thread. Tests only. */
export async function runPlugin(
  code: string,
  { settings = {}, host = {}, language }: { settings?: Record<string, unknown>; language?: string; host?: Record<string, (...args: never[]) => unknown> } = {},
) {
  const { port1, port2 } = new MessageChannel();
  const self = { fetch: () => {}, WebSocket: class {}, importScripts: () => {} } as Record<string, unknown>;
  const load = (text: string) => void new Function("brixell", "self", text)(self.brixell, self);
  const start = new Function("self", "load", `${RUNTIME}\nreturn brixellWorker(self, load);`)(self, load) as (p: MessagePort, boot: object) => Promise<void>;
  const calls: [string, ...unknown[]][] = [];
  const logs: string[] = [];
  const rpc = new Rpc(
    port1,
    (call, args) => {
      calls.push([call, ...args]);
      return host[call]?.(...(args as never[]));
    },
    (line) => logs.push(line),
  );
  void start(port2, { id: "test", code, settings, language });
  await rpc.started;
  return { rpc, calls, logs, self };
}

/** A plugin of this repository, with its settings at their defaults. */
export async function runFolder(folder: string, options: Parameters<typeof runPlugin>[1] = {}) {
  const read = (file: string) => readFileSync(resolve(REPO, folder, file), "utf8");
  const manifest = JSON.parse(read("plugin.json")) as Manifest;
  const defaults = Object.fromEntries((manifest.settings ?? []).map((s) => [s.key, s.default]));
  return {
    manifest,
    ...(await runPlugin(read("main.js"), {
      ...options,
      host: { asset: (path: string) => new TextEncoder().encode(read(path)).buffer, ...options.host },
      settings: { ...defaults, ...options.settings },
    })),
  };
}
