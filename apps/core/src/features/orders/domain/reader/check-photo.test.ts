import { describe, expect, test } from "vitest";
import { catalog, productId, variantOf } from "@core/src/features/orders/domain/chat-reading-fixtures";
import { checkRequests, checkShownPhoto, type CheckSnapshot } from "@core/src/features/orders/domain/reader/check-requests";
import type { CheckPhoto } from "@core/src/features/orders/domain/reader/photo-requests";
import type { ExtractedRequest, ProductResolution, Quote, RequestRef } from "@core/src/features/orders/domain/reader/readings";
import type { VerifiedRequest } from "@core/src/features/orders/domain/reader/quotes";

const say = (text: string): Quote => ({ source: "current", text });
const value = (text: string) => ({ attributeWords: null, valueWords: say(text) });
const request = (over: Partial<ExtractedRequest> = {}): VerifiedRequest => ({ complete: true,
  request: { request: "R1" as RequestRef, kind: "add", target: { kind: "photo_same_message" }, values: [], quantity: null, price: null, changeVerb: null, ...over } });
/** The mention of one asked value on a product, as the resolution answers it. */
const unmatched = (ref: string, key: "gorra" | "snapback", text: string, attribute: string | null): ProductResolution =>
  ({ request: ref as RequestRef, kind: "chosen", productId: productId(key), values: [], unmatched: [{ ...say(text), attribute }] });

/** The photo shows the red and black cap; the blue one is its same model. */
const snapshot = (photo: Partial<CheckPhoto> = {}, shown = true): CheckSnapshot => ({ messageKind: "photo_product", language: "es", items: [], pendings: [], order: "open",
  photoJustSent: null, lastPhoto: { kind: "none" }, contextProducts: new Map(),
  products: Object.values(catalog).map((product) => ({ ...product, shown: shown && product.productId === productId("gorra"), shownVariantId: null,
    identification: shown && product.productId === productId("gorra") ? { method: "visual" as const, productId: product.productId, confidence: 0.9 as never } : null })),
  photo: { askedValues: [{ attribute: "color", value: "azul", inPhoto: "no" }], complete: true, refs: new Map(),
    sameModels: [{ productId: productId("snapback"), confidence: 0.9, shows: [0] }], ...photo } });

const addedOf = (actions: ReturnType<typeof checkRequests>) => actions.map(({ action }) => action);

describe("checkRequests with the values a photo caption asks for", () => {
  test("adds the same model that shows the asked value, and never the photo's product", () => {
    const resolutions = [unmatched("V1", "gorra", "azul", "Color")];
    const actions = addedOf(checkRequests([request({ values: [value("azul")] })], resolutions, snapshot()));
    expect(actions).toMatchObject([{ kind: "add", item: { variantId: variantOf("snapback", { Color: "Azul" }).variantId }, identification: { productId: productId("snapback") } }]);
  });

  test("a value the extraction lost is added as its own request, and the photo's product is not added besides", () => {
    const resolutions = [unmatched("V1", "gorra", "azul", "Color")];
    const actions = addedOf(checkRequests([], resolutions, snapshot()));
    expect(actions).toMatchObject([{ kind: "add", identification: { productId: productId("snapback") } }]);
    expect(checkShownPhoto(snapshot(), [], resolutions)).toEqual([]);
  });

  test("a value no product has reports the variant as not available on the photo's product", () => {
    const photo = { askedValues: [{ attribute: "color", value: "morado", inPhoto: "no" as const }], sameModels: [] };
    const actions = addedOf(checkRequests([request({ values: [value("morado")] })], [unmatched("V1", "gorra", "morado", "Color")], snapshot(photo)));
    expect(actions).toMatchObject([{ kind: "report", outcome: { kind: "variant_not_available", productId: productId("gorra") } }]);
  });

  test("a value the product sells stays on the photo's product", () => {
    const photo = { askedValues: [{ attribute: "color", value: "negro", inPhoto: "no" as const }] };
    const actions = addedOf(checkRequests([request({ values: [value("negro")] })], [], snapshot(photo)));
    expect(actions).toMatchObject([{ kind: "add", item: { variantId: variantOf("gorra", { Color: "Negro" }).variantId } }]);
  });

  test("without a product in the photo, the certain same model that shows the value answers", () => {
    const actions = addedOf(checkRequests([request({ values: [value("azul")] })], [], snapshot({}, false)));
    expect(actions).toMatchObject([{ kind: "add", identification: { productId: productId("snapback") } }]);
  });

  test("a lost value beside another request the intent did not extract raises a doubt and adds nothing", () => {
    const resolutions = [unmatched("V1", "gorra", "azul", "Color")];
    const actions = addedOf(checkRequests([request()], resolutions, snapshot({ complete: false })));
    expect(actions).toEqual([{ kind: "report", outcome: { kind: "reader_doubt", orderId: null } }]);
  });
});
