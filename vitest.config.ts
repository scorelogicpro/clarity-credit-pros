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
    // Downstream tests run on the synthetic-finding fixture with the
    // model audit off; the v2.0 suite turns it on per test.
    env: { FORENSIC_V2: "off" },
    include: ["tests/**/*.test.ts"],
    // Synthetic-finding fixture for downstream tests (production runs
    // Forensic Auditor v2.0 only).
    setupFiles: ["tests/support/legacy-rules/register.ts"],
    // Test 33 gate (Phase 2, item 8): stays red until real
    // redacted fixtures land in fixtures/real/. It runs only via
    // `npm run test:real-fixtures`, never in the default suite,
    // so the main suite stays green without real fixtures.
    exclude: ["tests/real-fixtures.gate.test.ts"],
  },
});
