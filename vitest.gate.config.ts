/**
 * Vitest config for the test 33 gate ONLY (Phase 2, item 8).
 *
 * `npm run test:real-fixtures` runs vitest with this config so the
 * gate file is included — the main vitest.config.ts excludes it,
 * and an exclude cannot be overridden from the CLI. The default
 * `npm test` never loads this config, so the gate stays out of the
 * main suite.
 */
import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
  test: {
    environment: "node",
    include: ["tests/real-fixtures.gate.test.ts"],
  },
});
