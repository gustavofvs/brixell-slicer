// Runs the engine's WebAssembly: the few system calls it was compiled with, and how to call it.
// Plain JavaScript because the worker and scripts/slice-brix.mjs share it.

/** @typedef {{ layers: number, seconds: number, grams: number, meters: number, triangles: number, lines: number, size: [number, number, number] }} Summary */
/** @typedef {{ bytes: Uint8Array, kind: number, quality: number, supports: boolean, turn: number }} Job */

/** No such file: the engine never needs one, its presets are inside. */
const BADF = 8;

/**
 * @param {WebAssembly.Module} module
 * @param {Job} job
 * @returns {Promise<{ summary: Summary, paths: Uint8Array } | { error: string }>}
 */
export async function runEngine(module, job) {
  /** @type {WebAssembly.Memory} */
  let memory; // eslint-disable-line prefer-const -- the calls below need it before the engine exists
  const view = () => new DataView(memory.buffer);
  /** @type {Record<string, (...args: any[]) => number>} */
  const calls = {
    clock_time_get(_clock, _precision, out) {
      view().setBigUint64(out, BigInt(Math.round(performance.now() * 1e6)), true);
      return 0;
    },
    environ_sizes_get(count, size) {
      view().setUint32(count, 0, true);
      view().setUint32(size, 0, true);
      return 0;
    },
    environ_get: () => 0,
    random_get(at, length) {
      crypto.getRandomValues(new Uint8Array(memory.buffer, at, length));
      return 0;
    },
    fd_write(_fd, parts, count, written) {
      let total = 0;
      let text = "";
      for (let i = 0; i < count; i++) {
        const at = view().getUint32(parts + i * 8, true);
        const length = view().getUint32(parts + i * 8 + 4, true);
        text += new TextDecoder().decode(new Uint8Array(memory.buffer, at, length));
        total += length;
      }
      console.warn("engine:", text.trim());
      view().setUint32(written, total, true);
      return 0;
    },
    proc_exit(code) {
      throw new Error(`the engine stopped (${code})`);
    },
    sched_yield: () => 0,
  };
  const system = Object.fromEntries(WebAssembly.Module.imports(module).map(({ name }) => [name, calls[name] ?? (() => BADF)]));
  const { exports } = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: system });
  const engine = /** @type {any} */ (exports);
  memory = engine.memory;
  engine._initialize?.();

  const input = engine.reserve(job.bytes.length);
  new Uint8Array(memory.buffer).set(job.bytes, input);
  const out = engine.slice(input, job.bytes.length, job.kind, job.quality, job.supports ? 1 : 0, job.turn) >>> 0;
  const summaryLength = view().getUint32(out, true);
  const pathsLength = view().getUint32(out + 4, true);
  const summary = JSON.parse(new TextDecoder().decode(new Uint8Array(memory.buffer, out + 8, summaryLength)));
  if (summary.error) return { error: summary.error };
  return { summary, paths: new Uint8Array(memory.buffer.slice(out + 8 + summaryLength, out + 8 + summaryLength + pathsLength)) };
}
