#!/usr/bin/env node
// Makes the setup people download: apps/setup with the app glued to its end.
//   node scripts/pack-setup.mjs            after `pnpm tauri build` and `cargo build --release -p brixell-setup`
// Windows carries the NSIS installer, Linux the AppImage; both are what the updater uses too.
// The format is read by apps/setup/src/payload.rs. The names never change, so
// releases/latest/download/<name> is always the newest version.
import { chmodSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const windows = process.platform === "win32";
const release = "target/release";
const version = readFileSync("Cargo.toml", "utf8").match(/^version = "([^"]+)"/m)[1];
const bundle = join(release, "bundle", windows ? "nsis" : "appimage");
const end = windows ? `_${version}_x64-setup.exe` : `_${version}_amd64.AppImage`;
const app = readdirSync(bundle).find((f) => f.endsWith(end));
if (!app) throw new Error(`No *${end} in ${bundle}: run pnpm tauri build first`);

const size = (path) =>
  !existsSync(path) ? 0 : statSync(path).isDirectory() ? readdirSync(path).reduce((sum, f) => sum + size(join(path, f)), 0) : statSync(path).size;
const program = readFileSync(join(release, windows ? "brixell-setup.exe" : "brixell-setup"));
const payload = readFileSync(join(bundle, app));
const installed = windows ? size(join(release, "brixell-desktop.exe")) + size("resources/profiles") + size("resources/plugins") + program.length : payload.length;

const footer = Buffer.alloc(28);
footer.writeBigUInt64LE(BigInt(installed), 0);
footer.writeUInt32LE(Buffer.byteLength(version), 8);
footer.writeBigUInt64LE(BigInt(payload.length), 12);
footer.write("BRXSETUP", 20);
const out = join(release, "bundle", windows ? "Brixell-Slicer-Setup.exe" : "Brixell-Slicer-Setup-Linux.run");
writeFileSync(out, Buffer.concat([program, payload, Buffer.from(version), footer]));
if (!windows) chmodSync(out, 0o755);
console.log(`${out}: ${app}, ${(statSync(out).size / 1e6).toFixed(1)} MB`);
