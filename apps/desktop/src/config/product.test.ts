// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PRODUCT } from "./product";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const read = (path: string) => readFileSync(resolve(repoRoot, path), "utf8");

// The name lives in two source files on purpose (one per language).
// These checks make sure they never drift apart, nor from the Tauri config.
describe("product identity", () => {
  it("matches crates/core/src/product.rs", () => {
    const rust = read("crates/core/src/product.rs");
    expect(rust).toContain(`pub const NAME: &str = "${PRODUCT.name}";`);
    expect(rust).toContain(`pub const IDENTIFIER: &str = "${PRODUCT.identifier}";`);
  });

  it("matches tauri.conf.json", () => {
    const conf = JSON.parse(read("apps/desktop/src-tauri/tauri.conf.json"));
    expect(conf.productName).toBe(PRODUCT.name);
    expect(conf.identifier).toBe(PRODUCT.identifier);
  });
});
