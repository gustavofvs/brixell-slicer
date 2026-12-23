import { runEngine } from "@/lib/engine/host.js";

export interface SliceRequest {
  bytes: Uint8Array;
  kind: number;
  quality: number;
  supports: boolean;
  turn: number;
}

let engine: Promise<WebAssembly.Module> | null = null;
/** The first request loads the engine; a new worker loads it again from the browser's cache. */
const load = () => (engine ??= WebAssembly.compileStreaming(fetch("/app/engine.wasm")));

self.onmessage = async ({ data }: MessageEvent<SliceRequest | null>) => {
  try {
    const module = await load();
    if (!data) return;
    const started = performance.now();
    const result = await runEngine(module, data);
    const took = performance.now() - started;
    if ("error" in result) self.postMessage({ error: result.error });
    else self.postMessage({ ...result, took }, { transfer: [result.paths.buffer as ArrayBuffer] });
  } catch (error) {
    console.error(error);
    engine = null;
    self.postMessage({ error: "engine" });
  }
};
