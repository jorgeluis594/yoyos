import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: {
    "@": fileURLToPath(new URL("./app", import.meta.url)),
    "@core": fileURLToPath(new URL(".", import.meta.url)),
    "@mobile": fileURLToPath(new URL("../mobile/src", import.meta.url)),
    "@shared": fileURLToPath(new URL("../../shared", import.meta.url)),
  } },
  test: {
    reporters: ["minimal"],
    projects: [
      { extends: true, test: { name: "unit", include: ["src/**/*.{test,spec}.{ts,tsx}", "evals/**/*.test.ts", "app/**/*.{test,spec}.{ts,tsx}", "../../shared/*.spec.mjs"], exclude: ["src/**/*.integration.test.ts", "app/**/*.integration.test.ts", "evals/**/*.integration.test.ts"] } },
      { extends: true, test: { name: "integration", include: ["src/**/*.test.mjs", "src/**/*.integration.test.ts", "app/**/*.integration.test.ts", "evals/**/*.integration.test.ts", "scripts/**/*.test.ts", "tests/support/**/*.integration.test.ts"], testTimeout: 60_000 } },
      { extends: true, test: { name: "e2e", include: ["tests/e2e/**/*.spec.ts"], testTimeout: 60_000, maxWorkers: 1, globalSetup: ["./tests/e2e/server-setup.ts"] } },
      // Screenshots for reviews and pull requests, on the E2E server (tests/capture/capture.ts).
      { extends: true, test: { name: "capture", include: ["tests/capture/**/*.capture.ts"], testTimeout: 180_000, maxWorkers: 1, globalSetup: ["./tests/e2e/server-setup.ts"] } },
    ],
  },
});
