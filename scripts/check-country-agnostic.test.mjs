import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { checkTree, countryNamesRule, generalCodeRule, findCountryTerms, findTimeZoneTerms, invoicingRule, timeZoneRule } from "./check-country-agnostic.mjs";

const trees = [];
after(() => { for (const tree of trees) rmSync(tree, { recursive: true, force: true }); });

function treeOf(files) {
  const root = mkdtempSync(join(tmpdir(), "country-check-"));
  trees.push(root);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  return root;
}

test("a country term is caught in camelCase, PascalCase, capitals, kebab case, comments and paths", () => {
  for (const text of ["peruDistrict", "PeruArea", "PERU_CODES", "peru-geography.ts", "limaMidnightUtc", "formatLimaDate",
    "// Distritos del Perú", "app/components/peru-district-select.tsx", "peruvianStores", "const ubigeoCode = 1;", "yapeAmount", "amountInPEN", '"PEN"']) {
    assert.notDeepEqual(findCountryTerms(text), [], text);
  }
});

test("a word that only contains a term is accepted", () => {
  for (const text of ["superuser", "climate", "sublimar", "open", "pending", "OPEN", "plinth"]) {
    assert.deepEqual(findCountryTerms(text), [], text);
  }
});

test("PE is caught as a quoted value or a key and accepted in a language tag or a dial code", () => {
  for (const text of ['country === "PE"', "const code = 'PE';", "{ PE: rules }"]) assert.notDeepEqual(findCountryTerms(text), [], text);
  for (const text of ['"es-PE"', "PY595 PE51 PH63", "{ 'es-PE': texts }"]) assert.deepEqual(findCountryTerms(text), [], text);
});

test("a hand-written time zone is rejected in any feature", () => {
  for (const text of ['timeZone: "America/Lima"', "function limaParts() {}", "const LIMA_ZONE = zone;", "formatLimaDate(iso)"]) {
    assert.notDeepEqual(findTimeZoneTerms(text), [], text);
  }
  for (const text of ['province: "Lima"', "// LIMA METROPOLITANA", "sublimar()", "climate"]) assert.deepEqual(findTimeZoneTerms(text), [], text);

  const root = treeOf({
    "apps/core/app/routes/screen.tsx": 'const options = { timeZone: "America/Lima" };\n',
    "apps/core/src/features/any/presentation/row.ts": "const a = 1;\nfunction limaParts() {}\n",
    "apps/mobile/src/features/any/presentation/lima-time.ts": "export {};\n",
  });
  assert.deepEqual(checkTree(root, [timeZoneRule], []), [
    "hand-written time zone: apps/core/app/routes/screen.tsx:1 (America/Lima)",
    "hand-written time zone: apps/core/src/features/any/presentation/row.ts:2 (limaParts)",
    "hand-written time zone in the path: apps/mobile/src/features/any/presentation/lima-time.ts (lima_time)",
  ]);
});

test("a Peru name is rejected in every checked folder of both apps and shared", () => {
  const named = "export const peruDistrict = 1;\n";
  const checked = [
    "apps/core/app/components/any.tsx",
    "apps/core/app/lib/any.ts",
    "apps/core/app/routes/any.tsx",
    "apps/core/src/features/courier-upload-files/presentation/any.ts",
    "apps/core/src/features/customers/infrastructure/any.ts",
    "apps/core/src/features/delivery-settings/presentation/any.ts",
    "apps/core/src/features/orders/infrastructure/any.ts",
    "apps/core/src/features/other/application/any.ts",
    "apps/core/src/features/other/domain/any.ts",
    "apps/mobile/src/app/any.tsx",
    "apps/mobile/src/components/any.tsx",
    "apps/mobile/src/features/delivery-settings/infrastructure/any.ts",
    "apps/mobile/src/features/orders/presentation/any.tsx",
    "apps/mobile/src/features/other/domain/any.ts",
    "shared/any.ts",
    "shared/contracts/any.ts",
  ];
  const unchecked = [
    "apps/core/app/storefront/any.tsx",
    "apps/core/src/features/other/infrastructure/any.ts",
    "apps/core/src/features/other/presentation/any.ts",
    "apps/mobile/src/features/other/presentation/any.tsx",
    "shared/countries/peru/any.ts",
  ];
  const root = treeOf(Object.fromEntries([...checked, ...unchecked].map((file) => [file, named])));
  assert.deepEqual(checkTree(root, [generalCodeRule], []).sort(), checked.map((file) => `country name: ${file}:1 (peru)`).sort());
});

test("tests, country folders and composition files may name a country", () => {
  const named = 'export const zone = "America/Lima";\n';
  const exempt = treeOf({
    "apps/core/src/features/any/domain/rule.test.ts": named,
    "apps/core/src/features/any/presentation/screen.stories.tsx": named,
    "apps/core/src/features/any/presentation/screen.fixture.ts": named,
    "apps/core/src/features/any/infrastructure/fake-clock.ts": named,
    "apps/mobile/src/features/any/presentation/screen.integration.tsx": named,
    "apps/core/src/features/any/infrastructure/countries/peru/zone.ts": named,
  });
  assert.deepEqual(checkTree(exempt, [timeZoneRule], []), []);

  const composed = treeOf({ "apps/core/src/features/any/composition.ts": 'export const code = "PE";\n' });
  assert.deepEqual(checkTree(composed, [countryNamesRule(["apps/core/src"])], []), []);
});

test("an exception that no longer matches anything fails the check", () => {
  const file = "apps/core/app/routes/listed.ts";
  const listed = [{ file, reason: "test" }];
  assert.deepEqual(checkTree(treeOf({ [file]: 'const zone = "America/Lima";\n' }), [timeZoneRule], listed), []);
  assert.deepEqual(checkTree(treeOf({ [file]: "const zone = salesTimeZone;\n" }), [timeZoneRule], listed),
    [`exception that no longer matches anything: ${file}`]);
});

test("invoicing keeps rejecting its own legal terms", () => {
  const root = treeOf({
    "apps/core/src/features/invoicing/domain/document.ts": "// The boleta carries no IGV\n",
    "apps/core/src/features/invoicing/application/peru/issue.ts": "export {};\n",
    "apps/core/src/features/invoicing/application/issue.test.ts": "// SUNAT\n",
    "apps/core/src/features/invoicing/infrastructure/adapter.ts": "// SUNAT\n",
  });
  assert.deepEqual(checkTree(root, [invoicingRule], []), [
    "invoicing country term in the path: apps/core/src/features/invoicing/application/peru/issue.ts (/peru/)",
    "invoicing country term: apps/core/src/features/invoicing/domain/document.ts:1 (boleta)",
    "invoicing country term: apps/core/src/features/invoicing/domain/document.ts:1 (IGV)",
  ]);
});
