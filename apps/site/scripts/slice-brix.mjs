// Slices the Brix people can print, for the home page: the lines it draws are the ones a Kobra 4 lays.
import { readFileSync, writeFileSync } from "node:fs";
import { brotliDecompressSync, gzipSync } from "node:zlib";
import { runEngine } from "../src/lib/engine/host.js";
import { decodePaths, packSmall, unpackSmall } from "../src/lib/engine/paths.ts";

const at = (path) => new URL(path, import.meta.url);
const module = await WebAssembly.compile(brotliDecompressSync(readFileSync(at("../engine/brixell.wasm.br"))));
const bytes = new Uint8Array(readFileSync(at("../../../crates/mesh/data/brix.3mf")));
const result = await runEngine(module, { bytes, kind: 1, quality: 1, supports: false, turn: 0 });
if ("error" in result) throw new Error(result.error);
const paths = decodePaths(result.paths);
const small = packSmall(paths);
if (unpackSmall(small).beads.some((v, i) => v !== paths.beads[i])) throw new Error("the small file does not read back the same");
const file = gzipSync(small, { level: 9 });
writeFileSync(at("../src/content/brix.print.gz"), file);
writeFileSync(at("../src/content/brix.print.json"), `${JSON.stringify(result.summary)}\n`);
console.log(result.summary, `${paths.beads.length / 8} moves, ${file.length} bytes`);
