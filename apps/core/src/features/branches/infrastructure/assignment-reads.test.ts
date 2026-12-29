import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, test } from "vitest";

const root = process.cwd();
const owner = "src/features/branches/";
/** The list of every table a deleted business is erased from: it names them to delete their rows and reads nothing of them. */
const purgeList = "src/features/account-deletion/infrastructure/company-tables.ts";
const assignmentTable = /\b(?:branchAssignments?|warehouseAssignments?)\b|"(?:Branch|Warehouse)Assignment"/;

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name === "build" ? [] : sources(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec|integration)\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

const naming = () => [...sources(join(root, "src")), ...sources(join(root, "app")), ...sources(join(root, "scripts"))]
  .map((path) => relative(root, path))
  .filter((path) => assignmentTable.test(readFileSync(join(root, path), "utf8")));

test("no source outside branches reads an assignment table", () => {
  expect(naming().filter((path) => !path.startsWith(owner) && path !== purgeList)).toEqual([]);
});

test("the readers of branches are found by the scan", () => {
  expect(naming()).toEqual(expect.arrayContaining([`${owner}infrastructure/assignment-repository.ts`, `${owner}infrastructure/workplaces-repository.ts`]));
});
