import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@app": fileURLToPath(new URL("../desktop/src", import.meta.url)), "@": fileURLToPath(new URL("src", import.meta.url)) } },
});
