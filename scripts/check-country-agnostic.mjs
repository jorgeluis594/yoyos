#!/usr/bin/env node
// Keeps one country's names out of the general code (docs/architecture.md, «Country Modules»).
// Country code lives in countries/<country>/ folders and composition selects it.
// Node only, no dependencies: the rules split names into words, which grep cannot express.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// A name is split into words at case changes and at anything that is not a letter.
const wordsOf = (text) => text.match(/\p{Lu}+(?!\p{Ll})|\p{Lu}?\p{Ll}+|\p{L}/gu) ?? [];

const countryWords = new Set(["peru", "perú", "peruvian", "peruano", "peruana", "peruanos", "peruanas", "lima", "ubigeo", "yape", "plin"]);

/** The country names in a line of code, a comment or a path. */
export function findCountryTerms(text) {
  const words = wordsOf(text).filter((word) => word === "PEN" || countryWords.has(word.toLowerCase()));
  // "PE" is also the end of language tags and a dial code entry, so it counts only as a quoted value or a key.
  const codes = text.match(/(["'`])PE\1|(?<![\p{L}\p{N}_-])PE(?=\s*:)/gu) ?? [];
  return [...words, ...codes];
}

/** The time zone written by hand, and names that carry its city («limaParts», «LIMA_ZONE»). */
export function findTimeZoneTerms(text) {
  const names = (text.match(/[\p{L}\p{N}_]+/gu) ?? []).filter((name) => {
    const words = wordsOf(name);
    return words.length > 1 && words.some((word) => word.toLowerCase() === "lima");
  });
  return [...(text.match(/America\/Lima/g) ?? []), ...names];
}

// Invoicing's domain and application also reject its legal terms, as whole words.
const invoicingTerms = /\b(?:peru|perú|PEN|SUNAT|Factpro|IGV|RUC|DNI|boleta|factura|ubigeo|Lima)\b|["']PE["']/gi;
const invoicingPath = /(?:^|\/)(?:peru|perú)(?:\/|-|\.|$)/i;

const sourceFile = /\.(?:ts|tsx|mjs)$/;
const testFile = /\.(?:test|spec|integration|stories)\.|(?:^|\/)tests?\/|fixtures?[./]|(?:^|[/-])fakes?[./-]|test-support/;
const countryFolder = /(?:^|\/)countries\//;
const ignoredFolders = new Set(["node_modules", "build", "generated", "testing", "stories"]);
const compositionFile = /(?:^|\/)(?:[a-z-]+-)?composition\.ts$|(?:^|\/)composition\//;

/**
 * A rule reads the files under `folders` that `checks` accepts. `find` gets each line, and the path.
 * @typedef {{ name: string, folders: string[], checks: (file: string) => boolean, find: (text: string) => string[], findInPath?: (path: string) => string[] }} Rule
 */

const isProduction = (file) => !testFile.test(file) && !countryFolder.test(file);

/** Country names, for the folders given; composition files may name a country because they select its modules. */
export const countryNamesRule = (folders) => ({
  name: "country name",
  folders,
  checks: (file) => isProduction(file) && !compositionFile.test(file),
  find: findCountryTerms,
});

// Features whose every layer is general; of the others, only the domain and the application are checked.
const generalFeatures = /\/features\/(?:delivery-settings|orders|courier-upload-files|customers)\//;
const inCountryScope = (file) => !file.includes("/features/") || generalFeatures.test(file) || /\/features\/[^/]+\/(?:domain|application)\//.test(file);
const everywhere = countryNamesRule([
  "shared", "apps/core/app/components", "apps/core/app/lib", "apps/core/app/routes", "apps/core/src/features",
  "apps/mobile/src/components", "apps/mobile/src/app", "apps/mobile/src/features",
]);
/** @type {Rule} */
export const generalCodeRule = { ...everywhere, checks: (file) => inCountryScope(file) && everywhere.checks(file) };

/** @type {Rule} */
export const timeZoneRule = {
  name: "hand-written time zone",
  folders: ["apps/core/app", "apps/core/src", "apps/mobile/src"],
  checks: isProduction,
  find: findTimeZoneTerms,
  // A file name is a name too («lima-time.ts»).
  findInPath: (path) => path.replace(/\.[a-z]+$/, "").split("/").flatMap((part) => findTimeZoneTerms(part.replaceAll("-", "_"))),
};

/** @type {Rule} */
export const invoicingRule = {
  name: "invoicing country term",
  folders: ["apps/core/src/features/invoicing/domain", "apps/core/src/features/invoicing/application"],
  checks: (file) => !/\.test\.tsx?$/.test(file),
  find: (line) => line.match(invoicingTerms) ?? [],
  findInPath: (path) => path.match(invoicingPath) ?? [],
};

export const rules = [generalCodeRule, timeZoneRule, invoicingRule];

/** Files that may name a country, each with the reason. One that no longer does fails the check. */
export const exceptions = [
  { file: "shared/country.ts", reason: "The list of countries." },
  { file: "shared/money.ts", reason: "The list of currencies." },
  { file: "shared/orders-billing.ts", reason: "Buyer document formats: billing rules that have not moved to a country folder." },
  { file: "apps/core/src/features/orders/infrastructure/chat-reader-schema.ts", reason: "Tells the model which words name each currency." },
  {
    file: "apps/core/src/features/invoicing/application/sale-document-test-support.ts",
    reason: "The in-memory stand-in for the country rules: a company in that country selects it, the way composition does.",
  },
  { file: "apps/core/src/features/messaging-connection/infrastructure/meta/time-zones.ts", reason: "Meta's list of every time zone, not a rule of one country." },
];

function filesUnder(root, folder) {
  const path = join(root, folder);
  if (!existsSync(path)) return [];
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const name = `${folder}/${entry.name}`;
    if (entry.isDirectory()) return ignoredFolders.has(entry.name) ? [] : filesUnder(root, name);
    return sourceFile.test(entry.name) ? [name] : [];
  });
}

/** The failures of the rules over the tree at `root`, one message each. */
export function checkTree(root, activeRules = rules, allowed = exceptions) {
  const failures = [];
  const used = new Set();
  const allowedFiles = new Set(allowed.map((exception) => exception.file));
  for (const rule of activeRules) {
    for (const file of rule.folders.flatMap((folder) => filesUnder(root, folder)).sort()) {
      if (!rule.checks(file)) continue;
      const found = (rule.findInPath ?? rule.find)(file).map((term) => `${rule.name} in the path: ${file} (${term})`);
      readFileSync(join(root, file), "utf8").split("\n").forEach((line, index) => {
        for (const term of rule.find(line)) found.push(`${rule.name}: ${file}:${index + 1} (${term})`);
      });
      if (allowedFiles.has(file)) { if (found.length > 0) used.add(file); }
      else failures.push(...found);
    }
  }
  const stale = allowed.filter((exception) => !used.has(exception.file));
  return [...failures, ...stale.map((exception) => `exception that no longer matches anything: ${exception.file}`)];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const failures = checkTree(fileURLToPath(new URL("..", import.meta.url)));
  if (failures.length > 0) {
    for (const failure of failures) console.error(failure);
    console.error("Country-specific code belongs in countries/<country>/ folders; the time zone comes from salesTimeZone in shared/orders-date.ts.");
    process.exit(1);
  }
  console.log("the general code is country-agnostic");
}
