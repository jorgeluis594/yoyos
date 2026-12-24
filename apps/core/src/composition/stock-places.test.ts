import { expect, test } from "vitest";
import { saveProductRequestSchema } from "@shared/contracts/products";
import { saveNeedsWarehouse, writtenWarehouse } from "@core/src/composition/stock-places";
import type { Workplaces } from "@core/src/features/branches/domain/workplaces";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const warehouses = [{ id: id(1), name: "Principal" }, { id: id(2), name: "Surco" }];
const places = { enabled: true, warehouses, main: { warehouse: warehouses[0] } } as unknown as Workplaces;
const save = (variant: Record<string, unknown> = {}) => saveProductRequestSchema.parse({ structureVersion: 1, name: "Polo", description: null, options: [],
  variants: [{ id: id(9), sku: null, salePrice: 12, purchasePrice: null, ...variant }], newVariants: [], deletedVariantIds: [] });

test("a product saved without touching stock needs no warehouse", () => {
  expect(saveNeedsWarehouse(save())).toBe(false);
  expect(writtenWarehouse(undefined, false, places)).toEqual({ success: true, data: null });
});

test("a typed count needs a warehouse from whoever has several", () => {
  expect(saveNeedsWarehouse(save({ stock: 3 }))).toBe(true);
  expect(writtenWarehouse(undefined, true, places)).toMatchObject({ success: false, error: { code: "WAREHOUSE_REQUIRED" } });
  expect(writtenWarehouse(id(2), true, places)).toEqual({ success: true, data: id(2) });
});
