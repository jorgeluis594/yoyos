import { describe, expect, test } from "vitest";
import { ok } from "@shared/functional";
import { buildReplyReading } from "@core/src/features/orders/application/build-reply-reading";
import { checkRequests, type CheckItem, type CheckSnapshot } from "@core/src/features/orders/domain/reader/check-requests";
import { readingInput } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent-test-support";
import type { OrderItem } from "@core/src/features/orders/domain/order";
import type { ItemRef, ProductResolution, Quote, RequestRef } from "@core/src/features/orders/domain/reader/readings";
import type { VerifiedRequest } from "@core/src/features/orders/domain/reader/quotes";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

const productId = "polo" as ProductId;
const say = (text: string): Quote => ({ source: "current", text });
const variant = (color: string, size: string, price: number) => ({ variantId: `${color}-${size}` as VariantId, productName: "Polo",
  variantAttributes: { Color: color, Talla: size }, sku: null, unitPrice: { amount: price, currency: "PEN" as const } });
// Rojo and XL both exist, but not together.
const variants = [variant("Negro", "M", 35), variant("Rojo", "M", 15), variant("Negro", "XL", 35)];
const product = { productId, name: "Polo", sellable: true, attributes: [{ name: "Color", values: ["Negro", "Rojo"] }, { name: "Talla", values: ["M", "XL"] }],
  variants, shown: false, shownVariantId: null, identification: null } as unknown as CheckSnapshot["products"][number];
const itemOf = (ref: string, of: ReturnType<typeof variant>): CheckItem => ({ ref: ref as ItemRef, variantId: of.variantId, productId, productName: "Polo",
  variantAttributes: of.variantAttributes, quantity: 1, unitPrice: of.unitPrice });

/** «cámbialo a rojo XL, a N», checked as the staged reader checks it. */
function changeAt(amount: number, lines: readonly ReturnType<typeof variant>[]) {
  const items = lines.map((line, index) => itemOf(`I${index + 1}`, line));
  const request: VerifiedRequest = { complete: true, request: { request: "R1" as RequestRef, kind: "change_variant", target: { kind: "item", ref: "I1" as ItemRef, named: say("el polo") },
    values: ["rojo", "XL"].map((word) => ({ attributeWords: null, valueWords: say(word) })), quantity: null, changeVerb: say("cámbialo"),
    price: { amount, currency: "order", basis: "unit", quote: say(`a ${amount}`) } } };
  const resolutions: readonly ProductResolution[] = [{ request: "R1" as RequestRef, kind: "chosen", productId,
    values: [{ attribute: "Color", value: "Rojo", quote: say("rojo") }, { attribute: "Talla", value: "XL", quote: say("XL") }] }];
  const [checked] = checkRequests([request], resolutions, { additionsOnly: false, messageKind: "text", language: "es", products: [product], items, pendings: [], order: "open",
    photoJustSent: null, lastPhoto: { kind: "none" }, contextProducts: new Map() });
  expect(checked!.action).toMatchObject({ kind: "report", outcome: { kind: "variant_not_available" } });
  return buildReplyReading({ said: null, photoAlone: false, payment: null, photoAsked: [], outcomes: [], pendings: [], pendingsAfter: [],
    lines: items.map((item) => ({ variantId: item.variantId, productName: "Polo", variantAttributes: item.variantAttributes, quantity: 1, unitPrice: item.unitPrice }) as unknown as OrderItem),
    productIds: new Map(items.map((item) => [item.variantId, productId])),
    evidence: { input: readingInput({ items: items.map(({ ref, variantAttributes }) => ({ ref, variantAttributes }) as never) }), requests: [request], resolutions, products: [product] },
    decided: [{ checked: checked! }],
  }, {
    findVariantPricing: async () => ok(new Map(variants.map((of) => [of.variantId, { salePrice: of.unitPrice, volumePrices: [] }]))),
    activePromotions: async () => ok(new Map()),
  });
}

describe("buildReplyReading", () => {
  const black = variants[0]!;
  test.each([
    ["below what the line charges", 20, [black], true],
    ["what the line charges", 35, [black], false],
    ["below the line asked about, with a cheaper line of the same product", 20, [black, variants[1]!], true],
  ] as const)("a change to a variant that does not exist, priced %s (S/ %i), tells whether it asks less", async (_, amount, lines, lowerPrice) => {
    expect(await changeAt(amount, lines)).toMatchObject({ success: true, data: { lowerPrice } });
  });
});
