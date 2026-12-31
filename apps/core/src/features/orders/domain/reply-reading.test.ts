import { describe, expect, test } from "vitest";
import { replyFactsOf, unavailableChoices, type AskedChoice } from "@core/src/features/orders/domain/reply-reading";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";

const productId = "11111111-1111-4111-8111-111111111111" as ProductId;
const variant = (Color: string, Talla: string) => ({ variantId: `${Color}-${Talla}`, variantAttributes: { Color, Talla } });
/** White in S and L; M only in black. */
const polo = { productId, name: "Polo", attributes: [{ name: "Color", values: ["Blanco", "Negro"] }, { name: "Talla", values: ["S", "M", "L"] }],
  variants: [variant("Blanco", "S"), variant("Blanco", "L"), variant("Negro", "M")] } as unknown as ProductForReading;
const asked = (over: Partial<AskedChoice> = {}): AskedChoice => ({ productId, values: [], unmatched: [], base: {}, ...over });
const notAvailable = [{ kind: "variant_not_available" as const, productId, identification: null }];
const choices = (entry: AskedChoice, addresses: readonly string[] = []) => unavailableChoices({ outcomes: notAvailable, asked: [entry], products: [polo], photoAsked: [], addresses });

describe("unavailableChoices", () => {
  test("«Blanco en M» leaves the combination, in the order of the options", () => {
    expect(choices(asked({ values: [{ name: "Talla", value: "M" }, { name: "Color", value: "Blanco" }] })))
      .toEqual([{ kind: "combination", productId, values: [{ attribute: "Color", value: "Blanco" }, { attribute: "Talla", value: "M" }] }]);
  });

  test("a value given after the pending already knows the color is the combination with it", () => {
    expect(choices(asked({ values: [{ name: "Talla", value: "M" }], base: { Color: "Blanco" } })))
      .toEqual([{ kind: "combination", productId, values: [{ attribute: "Color", value: "Blanco" }, { attribute: "Talla", value: "M" }] }]);
  });

  test("a size no variant has is a value; an option the product does not have is left to the seller", () => {
    expect(choices(asked({ unmatched: [{ attribute: "Talla", text: "XL" }] }))).toEqual([{ kind: "value", productId, attribute: "Talla", value: "XL" }]);
    expect(choices(asked({ unmatched: [{ attribute: null, text: "con capucha" }] }))).toEqual([]);
  });

  test("a value that is not catalog-like is not kept", () => {
    for (const text of ["S/ 20", "a@b.pe", "www.tienda.pe", "x".repeat(61)]) expect(choices(asked({ unmatched: [{ attribute: "Talla", text }] }))).toEqual([]);
    expect(choices(asked({ unmatched: [{ attribute: "Talla", text: "Av. Lima 123" }] }), ["Av. Lima 123"])).toEqual([]);
  });

  test("a short value the shop does not sell is kept when an address holds its letters, and one holding the address is not", () => {
    const gorra = { ...polo, attributes: [{ name: "Talla", values: ["S"] }], variants: [] };
    for (const text of ["42", "L"]) expect(unavailableChoices({ outcomes: notAvailable, asked: [asked({ unmatched: [{ attribute: "Talla", text }] })], products: [gorra], photoAsked: [],
      addresses: ["Av. Larco 420"] })).toMatchObject([{ kind: "value", value: text }]);
    expect(choices(asked({ unmatched: [{ attribute: "Talla", text: "a Av. Lima 123" }] }), ["Av. Lima 123"])).toEqual([]);
  });

  test("a value none of the photo's models sells is a photo model", () => {
    expect(unavailableChoices({ outcomes: [{ kind: "asked_variant_not_found", productIds: [productId] }], asked: [], products: [], photoAsked: [{ attribute: "color", value: "morado" }], addresses: [] }))
      .toEqual([{ kind: "photo_model", value: "morado" }]);
  });
});

describe("replyFactsOf", () => {
  test("a photo alone has no text and a caption nobody read is unavailable", () => {
    expect(replyFactsOf(null, true)).toBe("no_text");
    expect(replyFactsOf(null, false)).toBe("unavailable");
    expect(replyFactsOf({ kind: "unsure", language: "pt", addresses: [], reply: { listChoice: null, facts: { otherLanguage: false, alsoForSeller: true, complaint: false, waitsForSeller: false } } }, false))
      .toEqual({ language: "pt", otherLanguage: false, alsoForSeller: true, complaint: false, waitsForSeller: false });
  });
});
