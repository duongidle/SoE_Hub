import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The web sources import from "@/…" (apps/web/src); a test of a web module that does so needs the same alias as Vite.
  resolve: { alias: { "@": path.resolve(__dirname, "apps/web/src") } },
  test: {
    include: ["packages/**/test/**/*.test.ts", "apps/**/test/**/*.test.ts"],
    globalSetup: ["./test/global-setup.ts"],
    setupFiles: ["./test/file-setup.ts"],
    // All integration tests share one Postgres test database, so files run one after another.
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 60000,
  },
});
