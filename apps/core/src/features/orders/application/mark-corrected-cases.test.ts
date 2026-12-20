import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import { markCorrectedCases } from "@core/src/features/orders/application/mark-corrected-cases";

const [v15, v22, v22b, v30] = ["v15", "v22", "v22b", "v30"] as VariantId[];
const [p15, p22, p30] = ["p15", "p22", "p30"] as ProductId[];
const products = new Map([[v15, p15], [v22, p22], [v22b, p22], [v30, p30]]);
const before = { id: "order", items: [{ variantId: v15 }] } as unknown as OrderAggregate;
const deps = () => ({ findProductIdsOfVariants: vi.fn(async () => ok(products)), recordCorrectedProduct: vi.fn(async () => ok(null)) });

test("records the single new product of an edit as the right one", async () => {
  const d = deps();
  await markCorrectedCases(before, [v22, v22b], d);
  expect(d.recordCorrectedProduct).toHaveBeenCalledWith("order", p22);
});

test("sends no query when no line was added, when the product was already in the order or when two products were added", async () => {
  const d = deps();
  await markCorrectedCases(before, [], d);
  await markCorrectedCases(before, [v15], d);
  await markCorrectedCases(before, [v22, v30], d);
  expect(d.findProductIdsOfVariants).toHaveBeenCalledTimes(2);
  expect(d.recordCorrectedProduct).not.toHaveBeenCalled();
});
