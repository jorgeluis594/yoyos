// Enforces the dependency rules in docs/architecture.md.
// Existing violations are listed in .dependency-cruiser-known-violations.json;
// `pnpm deps:check` fails only on new ones. They are debt, not precedent: after fixing
// one, run `pnpm deps:baseline` to shrink the list, and never regenerate it to accept
// a new violation.
const TEST_FILE = "\\.(test|spec|integration)\\.tsx?$";

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      comment: "Feature dependencies must remain acyclic.",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "domain-imports-outer-layer",
      comment: "Domain has no dependency on other feature layers.",
      severity: "error",
      from: { path: "^src/features/[^/]+/domain/", pathNot: TEST_FILE },
      to: { path: "^src/features/[^/]+/(application|infrastructure|presentation)/" },
    },
    {
      name: "application-imports-adapter",
      comment: "Application must not import concrete adapters or presentation.",
      severity: "error",
      from: { path: "^src/features/[^/]+/application/", pathNot: TEST_FILE },
      to: { path: "^src/features/[^/]+/(infrastructure|presentation)/" },
    },
    {
      name: "infrastructure-imports-presentation",
      severity: "error",
      from: { path: "^src/features/[^/]+/infrastructure/", pathNot: TEST_FILE },
      to: { path: "^src/features/[^/]+/presentation/" },
    },
    {
      name: "inner-layer-imports-country-module",
      comment: "Domain and application are country-agnostic: they declare the interface a country module implements.",
      severity: "error",
      from: { path: "^src/features/[^/]+/(domain|application)/", pathNot: TEST_FILE },
      to: { path: "(^|/)countries/" },
    },
    {
      name: "country-module-imported-outside-composition",
      comment: "Only composition selects the country: a country folder is imported from composition files and from other country modules.",
      severity: "error",
      from: { pathNot: ["(^|/)countries/", "(^|/)[a-z-]*composition\\.ts$", "^src/composition/", "^tests/e2e/server-setup\\.ts$", TEST_FILE] },
      to: { path: "(^|/)countries/[^/]+/" },
    },
    {
      name: "shared-countries-imported-outside-general-modules",
      comment: "shared/countries/ holds the country choice: only general shared/ modules, composition files and country folders read it.",
      severity: "error",
      from: { pathNot: ["^\\.\\./\\.\\./shared/[^/]+\\.ts$", "(^|/)countries/", "(^|/)[a-z-]*composition\\.ts$", "^src/composition/", TEST_FILE] },
      // The selector by country is itself a general module: any layer outside domain and application may ask it.
      to: { path: "^\\.\\./\\.\\./shared/countries/", pathNot: "shared/countries/locations\\.ts$" },
    },
    {
      name: "inner-layer-imports-package",
      comment: "Domain and application must not import frameworks, database clients or SDKs; Zod is allowed.",
      severity: "error",
      from: { path: "^src/features/[^/]+/(domain|application)/", pathNot: TEST_FILE },
      to: {
        dependencyTypes: ["npm", "npm-dev", "npm-optional", "npm-peer", "npm-no-pkg", "npm-unknown"],
        pathNot: "(^|/)node_modules/zod/",
      },
    },
    {
      name: "inner-layer-imports-shared-contract",
      comment: "Domain and application must not depend on transport DTOs, even from shared/.",
      severity: "error",
      from: { path: "^src/features/[^/]+/(domain|application)/", pathNot: TEST_FILE },
      to: { path: "shared/contracts/" },
    },
    {
      name: "feature-imports-other-feature-internals",
      comment: "Other features are reached through their composition files; only domain and application types may be imported directly.",
      severity: "error",
      from: { path: "^src/features/([^/]+)/", pathNot: TEST_FILE },
      to: {
        path: "^src/features/([^/]+)/",
        pathNot: ["^src/features/$1/", "^src/features/[^/]+/[a-z-]*composition\\.ts$", "^src/features/[^/]+/index\\.ts$"],
        dependencyTypesNot: ["type-only"],
      },
    },
    {
      name: "feature-imports-other-feature-adapter-type",
      comment: "Type imports from another feature come from its domain or application.",
      severity: "error",
      from: { path: "^src/features/([^/]+)/", pathNot: TEST_FILE },
      to: {
        path: "^src/features/([^/]+)/(infrastructure|presentation)/",
        pathNot: "^src/features/$1/",
        dependencyTypes: ["type-only"],
      },
    },
    {
      name: "web-imports-feature-infrastructure",
      comment: "Web routes and components reach feature adapters through composition.",
      severity: "error",
      from: { path: "^app/", pathNot: TEST_FILE },
      to: { path: "^src/features/[^/]+/infrastructure/" },
    },
    {
      name: "storefront-imports-adapter",
      comment: "Storefront presentation receives data; it never reaches adapters or compositions. Covers every `catalog-` component, the seller-side ones included.",
      severity: "error",
      from: { path: ["^app/storefront/", "^app/components/catalog-"], pathNot: TEST_FILE },
      to: { path: ["/infrastructure/", "^src/features/[^/]+/[a-z-]*composition\\.ts$"] },
    },
    {
      name: "storefront-layout-outside-registry",
      comment: "Layouts are chosen only through the registry `app/storefront/layouts.ts`.",
      severity: "error",
      from: { pathNot: ["^app/storefront/layouts\\.ts$", "^app/storefront/layouts/", TEST_FILE] },
      to: { path: "^app/storefront/layouts/" },
    },
    {
      name: "storefront-layout-imports-other-theme",
      comment: "A theme's layout (or test) imports only its own folder; shared parts are blocks in app/components/. No test exemption.",
      severity: "error",
      from: { path: "^app/storefront/layouts/([^/]+)/" },
      to: { path: "^app/storefront/layouts/", pathNot: "^app/storefront/layouts/$1/" },
    },
    {
      name: "core-imports-mobile",
      comment: "Neither app imports the other's source; only contract tests may.",
      severity: "error",
      from: { path: "^(app|src)/", pathNot: TEST_FILE },
      to: { path: "^\\.\\./mobile/" },
    },
    {
      name: "shared-imports-app",
      comment: "Root shared/ code must not depend on an application.",
      severity: "error",
      from: { path: "^\\.\\./\\.\\./shared/" },
      to: { path: "^(app|src|tests|\\.\\./mobile)/" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "(^|/)(build|storybook-static)/" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
      extensions: [".ts", ".tsx", ".d.ts", ".js", ".mjs", ".cjs", ".json"],
    },
  },
};
