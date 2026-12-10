import { defineConfig } from "vitest/config";
import path from "node:path";

// One-off operator tasks that reuse the app's own modules (npm run demo:seed, npm run test:volume).
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname),
      "server-only": path.resolve(import.meta.dirname, "tests/stubs/server-only.ts"),
    },
  },
  test: { include: ["tasks/**/*.task.ts"], environment: "node", fileParallelism: false, testTimeout: 600_000, reporters: ["verbose"] },
});
