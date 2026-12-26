import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { createMainWarehouse } from "@core/src/features/products/application/create-main-warehouse";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

const warehouseId = "223e4567-e89b-42d3-a456-426614174000" as WarehouseId;

test("creates the main warehouse named Principal and answers its id", async () => {
  const inserted: unknown[] = [];
  const result = await createMainWarehouse({
    newWarehouseId: () => warehouseId,
    insertMainWarehouse: async (warehouse) => { inserted.push(warehouse); return ok(null); },
  });
  expect(result).toEqual(ok(warehouseId));
  expect(inserted).toEqual([{ id: warehouseId, name: "Principal" }]);
});

test("answers the refusal of the insert", async () => {
  const taken = err({ code: "PLACE_TAKEN" as const, message: "taken" });
  expect(await createMainWarehouse({ newWarehouseId: () => warehouseId, insertMainWarehouse: async () => taken })).toEqual(taken);
});
