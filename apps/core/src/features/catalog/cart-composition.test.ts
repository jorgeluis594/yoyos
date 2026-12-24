import { beforeEach, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";

const { findOfferedVariants, resolveListImages, activePromotions, activeFreeDeliveries, getOfferedDelivery } = vi.hoisted(() => ({
  findOfferedVariants: vi.fn(), resolveListImages: vi.fn(), activePromotions: vi.fn(), activeFreeDeliveries: vi.fn(), getOfferedDelivery: vi.fn() }));
// Stock is the main branch's: the lookup is not what these tests are about.
vi.mock("@core/src/features/branches/composition", async (importOriginal) => ({ ...await importOriginal<typeof import("@core/src/features/branches/composition")>(),
  withMainStock: (work: (stock: unknown) => unknown) => work({ warehouseId: "w", scope: ["w"] }) }));
vi.mock("@core/src/features/products/composition", () => ({ products: { findOfferedVariants, resolveListImages } }));
vi.mock("@core/src/features/orders", () => ({ orders: {} }));
vi.mock("@core/src/features/discounts/reads-composition", () => ({ discountCapabilities: { activePromotions, activeFreeDeliveries } }));
vi.mock("@core/src/features/delivery-settings/composition", () => ({ deliverySettings: { getOfferedDelivery } }));
vi.mock("@core/src/shared/infrastructure/persistance", () => ({ withTenantIsolation: (_company: string, work: () => unknown) => work() }));

const { catalogCart } = await import("@core/src/features/catalog/cart-composition");

const sale = (variantId: string, imageId: string | null) => ({ variantId, productId: "p1", productName: "Blusa", variantAttributes: { Color: variantId },
  unitPrice: { amount: 45, currency: "PEN" }, available: 3, volumePrices: [], imageId });
const storefront = { companyId: "c1" } as never;

beforeEach(() => {
  findOfferedVariants.mockReset(); resolveListImages.mockReset(); getOfferedDelivery.mockReset();
  activePromotions.mockReset().mockResolvedValue(ok(new Map()));
  activeFreeDeliveries.mockReset().mockResolvedValue(ok([]));
});

test("resolves every cart photo in one image lookup and leaves unreadable ones without a photo", async () => {
  findOfferedVariants.mockResolvedValue(ok([sale("v1", "i1"), sale("v2", "i2"), sale("v3", "i1"), sale("v4", "i3"), sale("v5", null)]));
  // i3 did not resolve: the facade reports it and leaves it out of the map.
  resolveListImages.mockResolvedValue(new Map([["i1", "https://img/1"], ["i2", "https://img/2"]]));
  const refreshed = await catalogCart.refresh(storefront, ["v1", "v2", "v3", "v4", "v5"] as never);
  expect(resolveListImages).toHaveBeenCalledTimes(1);
  expect(resolveListImages).toHaveBeenCalledWith(["i1", "i2", "i3"]);
  expect(refreshed.success && refreshed.data.variants.map((line) => line.imageUrl)).toEqual(["https://img/1", "https://img/2", "https://img/1", null, null]);
});

test("the refresh reads the promotions once, sends only their values and no free delivery line without an active one", async () => {
  findOfferedVariants.mockResolvedValue(ok([sale("v1", null), sale("v2", null)]));
  resolveListImages.mockResolvedValue(new Map());
  activePromotions.mockResolvedValue(ok(new Map([["p1", [{ id: "d1", name: "Cyber", value: { kind: "percent", percent: 20 } }]]])));
  const refreshed = await catalogCart.refresh(storefront, ["v1", "v2"] as never);
  expect(activePromotions).toHaveBeenCalledTimes(1);
  expect(activePromotions).toHaveBeenCalledWith(["p1"]);
  expect(refreshed.success && refreshed.data.variants[0]!.promotions).toEqual([{ kind: "percent", percent: 20 }]);
  expect(JSON.stringify(refreshed)).not.toContain("Cyber");
  expect(refreshed.success && refreshed.data.freeDelivery).toBeNull();
  expect(getOfferedDelivery).not.toHaveBeenCalled();
});

test("a refresh whose promotions cannot be read fails instead of answering regular prices", async () => {
  findOfferedVariants.mockResolvedValue(ok([sale("v1", null)]));
  activePromotions.mockResolvedValue({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "down" } });
  expect(await catalogCart.refresh(storefront, ["v1"] as never)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
});
