import { defineConfig } from "vitest/config";
import path from "node:path";

// Integration tests hit the local Supabase stack. See tests/integration.
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname),
      "server-only": path.resolve(import.meta.dirname, "tests/stubs/server-only.ts"),
    },
  },
  test: {
    include: ["tests/integration/**/*.int.test.ts"],
    environment: "node",
    fileParallelism: false,
    testTimeout: 30_000,
    // Clears jobs left queued by test tenants, before and after the run.
    globalSetup: ["tests/integration/globalSetup.ts"],
  },
});
