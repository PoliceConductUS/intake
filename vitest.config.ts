import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Integration suites start disposable databases; bound resource contention.
    maxWorkers: 2,
    include: ["test/**/*.test.ts"],
    // A test that sets no workspace fails instead of using the dev workspace.
    env: { INTAKE_WORKSPACE: "" },
  },
});
