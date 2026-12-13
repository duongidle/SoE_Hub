import { defineConfig } from "vitest/config";

/**
 * Load tests (not part of `pnpm test`): `TEST_DB_NAME=soe_hub_test_auto pnpm exec vitest run -c vitest.load.config.ts`.
 * Same empty test database and role as the normal tests; the files are `apps/api/test/load/*.load.ts`.
 */
export default defineConfig({
  test: {
    include: ["apps/api/test/load/**/*.load.ts"],
    globalSetup: ["./test/global-setup.ts"],
    setupFiles: ["./test/file-setup.ts"],
    fileParallelism: false,
    testTimeout: 3_600_000,
    hookTimeout: 300_000,
  },
});
