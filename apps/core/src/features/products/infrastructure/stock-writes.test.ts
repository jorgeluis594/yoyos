import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, test } from "vitest";

const root = process.cwd();
const writer = "src/features/products/infrastructure/stock-movements.ts";
const legacyWriters: readonly string[] = [];

const tables = "(?:warehouseStock|stockMovement|stockAdjustment)";
const prismaWrite = new RegExp(`\\b${tables.replace("|stockAdjustment", "")}\\s*\\.\\s*(?:create|createMany|createManyAndReturn|update|updateMany|upsert|delete|deleteMany)\\b`);
const sqlWrite = /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+"(?:WarehouseStock|StockMovement)"/i;

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name === "build" ? [] : sources(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec|integration)\.(ts|tsx)$/.test(entry.name) && !/\.integration\.ts$/.test(entry.name) ? [path] : [];
  });
}

test("no source outside the stock movement module writes WarehouseStock or StockMovement", () => {
  const offenders = [...sources(join(root, "src")), ...sources(join(root, "app"))]
    .map((path) => relative(root, path))
    .filter((path) => path !== writer && !legacyWriters.includes(path) && !path.endsWith("stock-writes.test.ts"))
    .filter((path) => { const text = readFileSync(join(root, path), "utf8"); return prismaWrite.test(text) || sqlWrite.test(text); });
  expect(offenders).toEqual([]);
});

const wiring = "src/features/products/stock-writer.ts";
const writerImport = /from\s+["'](?:@core\/src\/features\/products\/infrastructure|\.)\/stock-movements["']/;

test("only the stock engine wiring imports the stock writer, so every change of a variant's stock goes through the engine", () => {
  const importers = [...sources(join(root, "src")), ...sources(join(root, "app"))]
    .map((path) => relative(root, path))
    .filter((path) => path !== writer && writerImport.test(readFileSync(join(root, path), "utf8")));
  expect(importers).toEqual([wiring]);
});

test("the writer itself is found by the scan", () => {
  const text = readFileSync(join(root, writer), "utf8");
  expect(sqlWrite.test(text)).toBe(true);
});
