import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { setVariantStock, type StockCount } from "@core/src/features/products/application/set-variant-stock";
import { lAzul, mAzul, mNegro } from "@core/src/features/products/application/variant-action-fixtures";

const access = { companyId: "00000000-0000-4000-8000-0000000000aa" as never, userId: "00000000-0000-4000-8000-0000000000b1" as never };

test("writes the counts in variant order", async () => {
  const written: (readonly StockCount[])[] = [];
  const actors: unknown[] = [];
  const result = await setVariantStock({ counts: [{ variantId: lAzul, stock: 1 }, { variantId: mNegro, stock: 2 }, { variantId: mAzul, stock: 3 }] }, access,
    { setStockCounts: async (counts, actor) => { written.push(counts); actors.push(actor); return ok(counts.length); } });
  expect(result.success).toBe(true);
  expect(actors).toEqual([access.userId]);
  expect(written).toEqual([[{ variantId: mNegro, stock: 2 }, { variantId: mAzul, stock: 3 }, { variantId: lAzul, stock: 1 }]]);
});

test("writes nothing when no count is given", async () => {
  let calls = 0;
  const result = await setVariantStock({ counts: [] }, access, { setStockCounts: async () => { calls += 1; return ok(0); } });
  expect(result.success).toBe(true);
  expect(calls).toBe(0);
});

test("answers the setStockCounts error unchanged", async () => {
  const failure = err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to write stock" });
  const result = await setVariantStock({ counts: [{ variantId: mNegro, stock: 1 }] }, access, { setStockCounts: async () => failure });
  expect(result).toBe(failure);
});

test("a row missing for one of the counts is a persistence failure", async () => {
  const result = await setVariantStock({ counts: [{ variantId: mNegro, stock: 1 }, { variantId: mAzul, stock: 1 }] }, access, { setStockCounts: async () => ok(1) });
  expect(result).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
});
