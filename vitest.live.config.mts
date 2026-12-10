import { defineConfig } from "vitest/config";
import path from "node:path";

// The live Xero Demo Company check (tests/live). Never part of `npm test` or `npm run test:int`.
// Run only with `npm run xero:live`, and only when the founder has said so.
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname),
      "server-only": path.resolve(import.meta.dirname, "tests/stubs/server-only.ts"),
    },
  },
  test: {
    include: [process.env.LIVE_FILE ?? "tests/live/**/xeroDemo.live.ts"],
    environment: "node",
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 180_000,
    hookTimeout: 120_000,
  },
});
