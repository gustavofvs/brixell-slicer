// Runs before the app is packed (beforeBundleCommand in tauri.conf.json).
// The macOS app may only load libraries that every Mac has. One from Homebrew works on the
// computer that built it and makes the app close at launch everywhere else.
import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SYSTEM = ["/System/Library/", "/usr/lib/"];

/** Libraries in the output of `otool -L` that are not part of macOS. */
export function foreignLibraries(otool) {
  return otool
    .split("\n")
    .filter((line) => /^\s+\S/.test(line))
    .map((line) => line.trim().replace(/ \(.*$/, ""))
    .filter((path) => !SYSTEM.some((prefix) => path.startsWith(prefix)));
}

function main() {
  if (process.platform !== "darwin") return;
  const target = process.env.CARGO_TARGET_DIR ?? join(dirname(fileURLToPath(import.meta.url)), "..", "target");
  const profile = process.env.TAURI_ENV_DEBUG === "true" ? "debug" : "release";
  const triple = process.env.TAURI_ENV_TARGET_TRIPLE ?? "";
  const binaries = [join(target, triple, profile, "brixell-desktop"), join(target, profile, "brixell-desktop")]
    .filter((path) => existsSync(path))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  if (binaries.length === 0) throw new Error(`No built app found in ${target} (${triple || "default target"}, ${profile}).`);
  const foreign = foreignLibraries(execFileSync("otool", ["-arch", "all", "-L", binaries[0]], { encoding: "utf8" }));
  if (foreign.length > 0) {
    throw new Error(`${binaries[0]} needs libraries that other Macs do not have:\n  ${foreign.join("\n  ")}`);
  }
  console.log(`${binaries[0]} only loads libraries of macOS.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
