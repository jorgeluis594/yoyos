import { describe, expect, test } from "vitest";
import { ok } from "@shared/functional";
import { buildReplyReading, type BuildReplyReadingInput } from "@core/src/features/orders/application/build-reply-reading";
import { readingInput } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent-test-support";
import type { ItemTarget } from "@core/src/features/orders/domain/chat-order";
import type { OrderItem } from "@core/src/features/orders/domain/order";
import type { RequestRef } from "@core/src/features/orders/domain/reader/readings";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";

const productId = "polo" as ProductId;
const variantId = "polo-M" as VariantId;
const line = { variantId, productName: "Polo", variantAttributes: { Talla: "M" }, quantity: 1, unitPrice: { amount: 35, currency: "PEN" } } as unknown as OrderItem;
const product = { productId, name: "Polo", sellable: true, attributes: [{ name: "Talla", values: ["M"] }],
  variants: [{ variantId, variantAttributes: { Talla: "M" } }] } as unknown as ProductForReading;

/** «cámbialo a XL, a 20» with no XL in the store. */
const unresolved = (target: ItemTarget): BuildReplyReadingInput => ({
  said: null, photoAlone: false, payment: null, photoAsked: [], outcomes: [], pendings: [], pendingsAfter: [], lines: [line], productIds: new Map([[variantId, productId]]),
  evidence: { input: readingInput(), resolutions: [], products: [product], requests: [{ complete: true, request: { request: "R1" as RequestRef, kind: "change_variant",
    target: { kind: "none" }, values: [], quantity: null, changeVerb: null, price: { amount: 20, currency: "order", basis: "unit", quote: { source: "current", text: "a 20" } } } }] },
  decided: [{ checked: { request: "R1" as RequestRef, action: { kind: "change_variant", target, to: { kind: "not_available", productId }, mentionedPrice: null } } as never }],
});
const deps = {
  findVariantPricing: async () => ok(new Map([[variantId, { salePrice: { amount: 35, currency: "PEN" as const }, volumePrices: [] }]])),
  activePromotions: async () => ok(new Map()),
};

describe("buildReplyReading", () => {
  test.each([
    ["of a line of the order", { kind: "variant", variantId }],
    ["of a line nobody can tell", { kind: "unclear", namedItem: false, namedProductId: null }],
  ] as const)("a lower price on a change to a variant that does not exist, %s, is told", async (_, target) => {
    expect(await buildReplyReading(unresolved(target), deps)).toMatchObject({ success: true, data: { lowerPrice: true } });
  });
});
