import { beforeEach, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";

const { findOfferedVariants, resolveListImages } = vi.hoisted(() => ({ findOfferedVariants: vi.fn(), resolveListImages: vi.fn() }));
vi.mock("@core/src/features/products/composition", () => ({ products: { findOfferedVariants, resolveListImages } }));
vi.mock("@core/src/features/orders", () => ({ orders: {} }));
vi.mock("@core/src/shared/infrastructure/persistance", () => ({ withTenantIsolation: (_company: string, work: () => unknown) => work() }));

const { catalogCart } = await import("@core/src/features/catalog/cart-composition");

const sale = (variantId: string, imageId: string | null) => ({ variantId, productId: "p1", productName: "Blusa", variantAttributes: { Color: variantId },
  unitPrice: { amount: 45, currency: "PEN" }, available: 3, volumePrices: [], imageId });
const storefront = { companyId: "c1" } as never;

beforeEach(() => { findOfferedVariants.mockReset(); resolveListImages.mockReset(); });

test("resolves every cart photo in one image lookup and leaves unreadable ones without a photo", async () => {
  findOfferedVariants.mockResolvedValue(ok([sale("v1", "i1"), sale("v2", "i2"), sale("v3", "i1"), sale("v4", "i3"), sale("v5", null)]));
  // i3 did not resolve: the facade reports it and leaves it out of the map.
  resolveListImages.mockResolvedValue(new Map([["i1", "https://img/1"], ["i2", "https://img/2"]]));
  const refreshed = await catalogCart.refresh(storefront, ["v1", "v2", "v3", "v4", "v5"] as never);
  expect(resolveListImages).toHaveBeenCalledTimes(1);
  expect(resolveListImages).toHaveBeenCalledWith(["i1", "i2", "i3"]);
  expect(refreshed.success && refreshed.data.map((line) => line.imageUrl)).toEqual(["https://img/1", "https://img/2", "https://img/1", null, null]);
});
