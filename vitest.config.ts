import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    // Log lines are printed on purpose; show them only for a failing test.
    silent: "passed-only",
    include: ["{src,tests}/**/*.test.{ts,tsx}"],
  },
});
