import type { KnipConfig } from "knip";

// Turns CSS @import rules into imports so packages used only from CSS count as used.
const cssImports = (text: string) =>
  [...text.matchAll(/@import\s+["']([^"']+)["']/g)].map(([, specifier]) => `import "${specifier}";`).join("\n");

const config: KnipConfig = {
  // Unused exports are existing debt, not checked yet; list them with `pnpm knip --include exports,types`.
  exclude: ["exports", "types", "nsExports", "nsTypes", "enumMembers", "duplicates"],
  entry: [
    "scripts/*.ts",
    "tests/e2e/server.ts",
    // The wallet E2E spec starts it as its own process.
    "tests/e2e/matching-worker.ts",
    "src/**/type-contracts.ts",
    "src/shared/images/infrastructure/qr-fixtures/generate-fixtures.mjs",
    // Run as child processes by path: the OCR engine and its test stand-in.
    "src/shared/images/infrastructure/image-text-process.mjs",
    "src/shared/images/infrastructure/image-text-fixtures/fake-process.mjs",
    "src/shared/images/infrastructure/image-text-fixtures/failing-engine-process.mjs",
    // The sales read types are first imported by the sales summary and product reads (MCP 3/4, T1 and T2); drop this entry then.
    "src/features/orders/application/sales-types.ts",
    // Contracts of receiving messages through the provider, first imported by the tasks that build it; drop each entry then.
    "src/features/messaging-connection/domain/provider-delivery.ts",
    // The AI evals run with their own Vitest config (scripts/run-evals.sh), which the Vitest plugin does not read.
    "vitest.evals.config.ts",
    "evals/global-setup.ts",
    "evals/**/*.eval.ts",
    "evals/scripts/*.ts",
  ],
  project: ["app/**/*.{ts,tsx,css}", "src/**/*.{ts,tsx,mjs,css}", "scripts/**/*.ts", "tests/**/*.ts", "evals/**/*.ts", "prisma/**/*.prisma"],
  compilers: { css: cssImports },
  ignoreBinaries: ["psql"],
  // Storybook resolves its builder by name from @storybook/react-vite.
  // The MCP packages are added ahead of the MCP endpoint (MCP 1/4, T3), which imports them and removes them from this list.
  ignoreDependencies: ["@storybook/builder-vite",
    // The engine of tesseract.js, listed to pin its exact version.
    "tesseract.js-core", "@modelcontextprotocol/server", "@modelcontextprotocol/node", "@modelcontextprotocol/client"],
  ignoreIssues: {
    // shadcn components export their variants and parts by convention.
    "app/components/ui/**": ["exports"],
  },
};

export default config;
