#!/usr/bin/env bash
# Rebuilds the engine for the browser after a change in crates/engine or in the presets, and slices
# the Brix of the home page again. Commit engine/brixell.wasm.br and src/content/brix.print.gz.
set -euo pipefail
cd "$(dirname "$0")"
rustup target add wasm32-wasip1
cargo build --release --locked --target wasm32-wasip1
node -e '
const { readFileSync, writeFileSync } = require("node:fs");
const { brotliCompressSync, constants } = require("node:zlib");
const file = readFileSync(process.argv[1]);
writeFileSync("brixell.wasm.br", brotliCompressSync(file, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: file.length } }));
' "${CARGO_TARGET_DIR:-target}/wasm32-wasip1/release/brixell_web.wasm"
node ../scripts/slice-brix.mjs
