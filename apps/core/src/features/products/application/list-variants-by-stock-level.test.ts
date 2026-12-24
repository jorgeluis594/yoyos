import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { listProducts } from "@core/src/features/products/application/list";
import { listVariantsByStockLevel } from "@core/src/features/products/application/list-variants-by-stock-level";

test("trims the search, defaults to page 1 of 20 and refuses an invalid page with the issues of the product list", async () => {
  const list = vi.fn(async () => ok({ items: [], page: 1, pageSize: 20, total: 0 }));
  await listVariantsByStockLevel({ level: "low", search: "  polo  " }, { repository: { list } });
  expect(list).toHaveBeenCalledWith({ level: "low", search: "polo", page: 1, pageSize: 20 });
  await listVariantsByStockLevel({ level: "sold_out", search: " " }, { repository: { list } });
  expect(list).toHaveBeenLastCalledWith({ level: "sold_out", page: 1, pageSize: 20 });
  list.mockClear();
  for (const input of [{ page: 0 }, { pageSize: 101 }, { page: Number.MAX_SAFE_INTEGER }, { page: NaN }]) {
    const products = await listProducts(input, { repository: { list: vi.fn() } });
    expect(await listVariantsByStockLevel({ level: "low", ...input }, { repository: { list } })).toEqual(products);
    expect(products).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
  }
  expect(list).not.toHaveBeenCalled();
});
