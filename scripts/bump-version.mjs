#!/usr/bin/env node
// Sets the app version everywhere it is written: `node scripts/bump-version.mjs 0.2.0`.
// Cargo.toml (workspace), Cargo.lock (our own crates) and apps/desktop/package.json.
import { readFileSync, writeFileSync } from "node:fs";

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) {
  console.error("Use: node scripts/bump-version.mjs <major.minor.patch>, for example 0.2.0");
  process.exit(1);
}

const edit = (path, change) => {
  const before = readFileSync(path, "utf8");
  const after = change(before);
  if (after === before) throw new Error(`${path}: version not found`);
  writeFileSync(path, after);
};

// The first `version = "…"` in the root Cargo.toml is [workspace.package].
edit("Cargo.toml", (s) => s.replace(/^version = "[^"]+"/m, `version = "${version}"`));
edit("Cargo.lock", (s) => s.replace(/(name = "brixell-[^"]+"\nversion = )"[^"]+"/g, `$1"${version}"`));
edit("apps/desktop/package.json", (s) => s.replace(/"version": "[^"]+"/, `"version": "${version}"`));
console.log(`Version ${version}`);
