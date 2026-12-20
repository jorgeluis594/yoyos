import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { createMainWarehouse } from "@core/src/features/products/application/create-main-warehouse";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

const payload = { companyId: "123e4567-e89b-42d3-a456-426614174000" as CompanyId };
const warehouseId = "223e4567-e89b-42d3-a456-426614174000" as WarehouseId;

test("creates the main warehouse named Principal for the company of the event", async () => {
  const inserted: unknown[] = [];
  const result = await createMainWarehouse(payload, {
    newWarehouseId: () => warehouseId,
    insertMainWarehouse: async (warehouse) => { inserted.push(warehouse); return ok("created"); },
  });
  expect(result).toEqual(ok("created"));
  expect(inserted).toEqual([{ id: warehouseId, name: "Principal" }]);
});

test("answers existing without a second insert when the company already has its main warehouse", async () => {
  let inserts = 0;
  const result = await createMainWarehouse(payload, {
    newWarehouseId: () => warehouseId,
    insertMainWarehouse: async () => { inserts++; return ok("existing"); },
  });
  expect(result).toEqual(ok("existing"));
  expect(inserts).toBe(1);
});

test("answers a retryable failure when the warehouse cannot be stored", async () => {
  const failure = err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" });
  expect(await createMainWarehouse(payload, { newWarehouseId: () => warehouseId, insertMainWarehouse: async () => failure })).toEqual(failure);
});
