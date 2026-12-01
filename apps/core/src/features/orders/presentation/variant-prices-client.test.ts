import { afterEach, describe, expect, test, vi } from "vitest";
import { readVariantPrices } from "@core/src/features/orders/presentation/variant-prices-client";

const variantId = "00000000-0000-4000-8000-0000000000a1";
const body = [{ variantId, salePrice: { amount: 10, currency: "PEN" }, volumePrices: [{ minQuantity: 20, unitPrice: { amount: 7, currency: "PEN" } }, { minQuantity: 10, unitPrice: { amount: 8, currency: "PEN" } }] }];
afterEach(() => vi.unstubAllGlobals());

describe("readVariantPrices", () => {
  test("reads the sale price and the tiers of the variants, sorted by minimum", async () => {
    const requested: string[] = [];
    const fetcher = vi.fn(async (url: string) => { requested.push(url); return new Response(JSON.stringify(body), { status: 200 }); });
    vi.stubGlobal("fetch", fetcher);
    const prices = await readVariantPrices([variantId]);
    expect(requested[0]).toBe(`/api/orders/variant-prices?variantIds=${variantId}`);
    expect(prices?.[variantId]?.volumePrices.map((tier) => tier.minQuantity)).toEqual([10, 20]);
    expect(prices?.[variantId]?.salePrice).toEqual({ amount: 10, currency: "PEN" });
  });

  test("answers null when the read fails or the answer is unreadable, and nothing is asked for no variants", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
    expect(await readVariantPrices([variantId])).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("[1]", { status: 200 })));
    expect(await readVariantPrices([variantId])).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    expect(await readVariantPrices([variantId])).toBeNull();
    const none = vi.fn();
    vi.stubGlobal("fetch", none);
    expect(await readVariantPrices([])).toEqual({});
    expect(none).not.toHaveBeenCalled();
  });
});
