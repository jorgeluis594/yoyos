import js from '@eslint/js';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import { defineConfig } from 'eslint/config';

const how = 'A screen asks a JSON or file route with requestJson or requestFile inside a queryFn or a mutationFn, and the data of a page stays in its loader and action: see docs/frontend-development.md.';
const browserRequest = `Requests from the browser go through TanStack Query. ${how} A new server adapter that calls fetch adds itself to the server exceptions of eslint.config.js.`;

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
      'src/features/orders/presentation/buyer-payment-content.tsx',
      'src/features/delivery-settings/infrastructure/quotation-api.ts',
      // Server adapters: they call other services, not the panel's routes.
      'src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-gateway.ts',
      'src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-files.ts',
      'src/features/social-publications/infrastructure/tiktok/tiktok-social-network.ts',
    ],
    rules: {
      'no-restricted-globals': ['error', ...['fetch', 'XMLHttpRequest', 'EventSource'].map((name) => ({ name, message: browserRequest }))],
      'no-restricted-properties': ['error',
        ...['window', 'globalThis'].flatMap((object) => ['fetch', 'XMLHttpRequest', 'EventSource'].map((property) => ({ object, property, message: browserRequest }))),
        { object: 'navigator', property: 'sendBeacon', message: browserRequest }],
      'no-restricted-syntax': ['error', {
        selector: 'CallExpression[callee.name=/^request(Json|File)$/]:not(Property[key.name=/^(queryFn|mutationFn)$/] *)',
        message: how,
      }],
    },
  },
]);
