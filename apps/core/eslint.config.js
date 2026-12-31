import js from '@eslint/js';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import { defineConfig } from 'eslint/config';

const how = 'A screen asks a JSON or file route with requestJson or requestFile inside a queryFn or a mutationFn, and the data of a page stays in its loader and action: see docs/frontend-development.md.';
const browserRequest = `Requests from the browser go through TanStack Query. ${how} A new server adapter that calls fetch adds itself to the server exceptions of eslint.config.js.`;
const requestApi = '/^(fetch|XMLHttpRequest|EventSource|sendBeacon)$/';
const shared = '/^request(Json|File)$/';

export default defineConfig([
  {
    ignores: ['build/**', 'dist/**', 'node_modules/**', '.react-router/**', 'storybook-static/**', 'playwright-report/**', 'test-results/**'],
  },
  {
    files: ['**/*.{js,jsx,ts,tsx}'],
    extends: [
      js.configs.recommended,
      ...tseslint.configs.recommended,
      react.configs.flat.recommended,
      reactHooks.configs.flat['recommended-latest'],
    ],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    settings: {
      react: { version: 'detect' },
    },
    rules: {
      'react/react-in-jsx-scope': 'off',
    },
  },
  {
    files: ['app/**/*.{ts,tsx}', 'src/**/*.{ts,tsx}'],
    ignores: [
      '**/*.{test,stories}.{ts,tsx}',
      // The shared function itself.
      'app/lib/request.ts',
      // Pages outside the panel: they have no query client, company or panel session.
      'app/components/catalog-cart.tsx',
      'app/register.ts',
      'app/routes/invitations.tsx',
      'app/routes/access-deactivated.tsx',
      'app/routes/activate-account.tsx',
      'src/features/orders/presentation/buyer-payment-content.tsx',
      'src/features/delivery-settings/infrastructure/quotation-api.ts',
      // Server adapters: they call other services, not the panel's routes.
      'src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-gateway.ts',
      'src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-files.ts',
      'src/features/social-publications/infrastructure/tiktok/tiktok-social-network.ts',
      'src/features/messaging-connection/infrastructure/meta/meta-messaging-provider.ts',
    ],
    rules: {
      'no-restricted-globals': ['error', ...['fetch', 'XMLHttpRequest', 'EventSource'].map((name) => ({ name, message: browserRequest }))],
      // Names are matched wherever they appear, so an alias of `window` or of a function does not get through.
      'no-restricted-syntax': ['error',
        // `self.fetch`, `w['fetch']`, `navigator.sendBeacon`, and the same names destructured.
        ...[`MemberExpression:matches([property.name=${requestApi}], [property.value=${requestApi}])`,
          `ObjectPattern > Property:matches([key.name=${requestApi}], [key.value=${requestApi}])`,
        ].map((selector) => ({ selector, message: browserRequest })),
        // Any use of the shared functions but their import and a call, or a value, inside `queryFn` or `mutationFn`.
        ...[`Identifier[name=${shared}]:not(ImportSpecifier > *):not(Property[key.name=/^(queryFn|mutationFn)$/] *)`,
          // Imported under another name.
          `ImportSpecifier:matches([imported.name=${shared}], [imported.value=${shared}]):not([local.name=${shared}])`,
          // The whole module: `import * as`, `import()` and `export * from`.
          ':matches(ImportDeclaration:has(ImportNamespaceSpecifier), ImportExpression, ExportAllDeclaration)[source.value=/(^|\\u002F)request$/]',
        ].map((selector) => ({ selector, message: how }))],
    },
  },
]);
