import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { identifyProductsInImage, type IdentifyInput, type IdentifyProductsDependencies, type VisualSearch } from "@core/src/features/products/application/identify-products-in-image";
import type { CatalogItem, EmbeddingModel, EmbeddingVector, ImageBytes, MatchConfidence, VariantQrCode, VisualCandidate } from "@core/src/features/products/domain/image-identification";
import type { ModelCallSummary } from "@core/src/features/products/domain/model-call";
import type { ProductLocation, ScreenshotChoice } from "@core/src/features/products/domain/screenshot-reading";
import type { MentionCandidates } from "@core/src/features/products/application/find-mention-candidates";
import { emptyTagVocabulary } from "@core/src/features/products/application/find-tag-vocabulary";
import type { TaxonomyId } from "@core/src/features/products/domain/product-tags";
import type { ImageId, ProductId, VariantId } from "@core/src/features/products/domain/product";
import { emptyPhotoSearch } from "@core/src/features/products/domain/photo-search";
import { log } from "@core/src/shared/infrastructure/logger";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const image = { bytes: new Uint8Array([1]), contentType: "image/jpeg" };
const cropBytes = { bytes: new Uint8Array([2]), contentType: "image/jpeg" };
const brightBytes = { bytes: new Uint8Array([3]), contentType: "image/jpeg" };
const [productP, productQ, productR, productS] = [1, 2, 3, 4].map((n) => id(n) as ProductId);
const item = (n: number): CatalogItem => ({ variantId: id(100 + n) as VariantId, productName: `Variant ${n}`, variantAttributes: {}, sku: null, unitPrice: { amount: 10, currency: "PEN" } });
const candidate = (productId: ProductId, n: number): VisualCandidate => ({ productId, imageId: id(10 + n) as ImageId, position: 0, distance: n / 10 });
const call = (step: ModelCallSummary["step"], inputTokens: number): ModelCallSummary => ({ step, model: "gpt-6-luna", usage: { inputTokens, outputTokens: 1 }, costUsd: 0.001, durationMs: 5, attempts: 1 });
const located: ProductLocation = { kind: "located", box: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 }, tags: ["tag-red" as TaxonomyId] };
const notes = { seen: "Polo negro", askedValues: [], otherMatter: false };
const locateAnswer = (location: ProductLocation) => ok({ location, notes, call: call("locate", 800) });
const mentions = (...reasons: { productId: ProductId; nameScore: number | null }[]): MentionCandidates => ({ durationMs: 1, timedOut: false,
  mentions: [{ productIds: reasons.map(({ productId }) => productId), unavailableProductIds: [], matchCount: reasons.length, tagMatchCount: 0, wordsSearched: 1,
    reasons: reasons.map((reason) => ({ ...reason, tagIds: ["tag-red" as TaxonomyId] })) }] });

type Options = Readonly<{ decoded?: readonly string[]; qrError?: "UNREADABLE_IMAGE" | "QR_READER_UNAVAILABLE"; qrVariants?: (CatalogItem & { productId: ProductId; qrCode: VariantQrCode })[];
  visual?: Partial<VisualSearch> | null; input?: Partial<IdentifyInput> }>;

function harness(options: Options = {}) {
  const calls: string[] = [];
  const asked: { products: ProductId[]; signal?: AbortSignal; embedded?: ImageBytes; crop?: ImageBytes; brightened?: ImageBytes | null; whole?: ImageBytes; caption?: string | null;
    located?: unknown; cropped?: ImageBytes; mentioned?: unknown; photosOf?: readonly ProductId[]; read: ImageId[] } = { products: [], read: [] };
  const called = <T>(name: string, value: T): T => { calls.push(name); return value; };
  const visual: VisualSearch = {
    model: "openai/test" as EmbeddingModel, companyId: () => "company-1", imageCandidates: 5, finalCandidates: 6, minConfidence: 0.8 as MatchConfidence, contextMessages: 6, contextChars: 300,
    hasIndexedProducts: async () => called("hasIndexedProducts", ok(true)),
    locateProduct: async (input, signal) => { Object.assign(asked, { located: input, signal }); return called("locateProduct", locateAnswer(located)); },
    cropPostPhoto: async () => null,
    cropImage: async (source) => { asked.cropped = source; return called("cropImage", ok(cropBytes)); },
    brightenDimPhoto: async () => null,
    embedImage: async (embedded) => { asked.embedded = embedded; return called("embedImage", ok([0.1, 0.2] as unknown as EmbeddingVector)); },
    findNearestProductImages: async () => called("findNearestProductImages", ok([candidate(productP, 1), candidate(productQ, 2)])),
    findMentionCandidates: async (queries) => { asked.mentioned = queries; return called("findMentionCandidates", ok(mentions())); },
    findFirstPhotos: async (ids) => { asked.photosOf = ids; return called("findFirstPhotos", ok(new Map(ids.map((productId, n) => [productId, id(50 + n) as ImageId])))); },
    readImage: async (imageId) => { asked.read.push(imageId); return called("readImage", ok(image)); },
    chooseProduct: async (input, signal) => {
      Object.assign(asked, { signal, products: input.candidates.map(({ productId }) => productId), crop: input.crop, brightened: input.brightened, whole: input.whole, caption: input.caption });
      return called("chooseProduct", ok({ choice: { kind: "product", productId: productP, confidence: 0.9 as MatchConfidence } as ScreenshotChoice, sameModels: [], call: call("choose", 900) }));
    },
    ...options.visual,
  };
  const deps: IdentifyProductsDependencies = {
    readQrCodes: async () => called("readQrCodes", options.qrError ? err({ code: options.qrError, message: "x" }) : ok(options.decoded ?? [])),
    findVariantsByCodes: async (codes) => called("findVariantsByCodes", ok((options.qrVariants ?? []).filter((variant) => codes.includes(variant.qrCode)))),
    visual: options.visual === null ? null : visual,
  };
  const input: IdentifyInput = { image, caption: null, recentProductIds: [], vocabulary: emptyTagVocabulary, recentMessages: [], ...options.input };
  return { calls, asked, called, run: (signal?: AbortSignal) => identifyProductsInImage(input, deps, signal) };
}

const qrVariant = (n: number) => ({ ...item(n), productId: id(300 + n) as ProductId, qrCode: id(200 + n) as VariantQrCode });

describe("identifyProductsInImage", () => {
  test("returns the QR variants without calling visual search", async () => {
    const h = harness({ decoded: [id(201), id(299)], qrVariants: [qrVariant(1)] });
    expect(await h.run()).toEqual(ok({ kind: "found", method: "qr", items: [qrVariant(1)], unknownCodes: [id(299)], search: expect.objectContaining({ result: "found", seen: null, askedValues: [] }) }));
    expect(h.calls).toEqual(["readQrCodes", "findVariantsByCodes"]);
  });

  test("a product QR still resolves without any locator or chooser call", async () => {
    const h = harness({ decoded: [id(201)], qrVariants: [qrVariant(1)] });
    await h.run();
    expect(h.calls).not.toContain("locateProduct");
    expect(h.calls).not.toContain("chooseProduct");
  });

  test("stops with unknown_qr_codes when product codes match no sellable variant", async () => {
    const h = harness({ decoded: [id(299)] });
    expect(await h.run()).toEqual(ok({ kind: "not_found", reason: "unknown_qr_codes", search: emptyPhotoSearch("not_found") }));
    expect(h.calls).not.toContain("locateProduct");
  });

  test("stops with unreadable_image without calling visual search", async () => {
    const h = harness({ qrError: "UNREADABLE_IMAGE" });
    expect(await h.run()).toEqual(ok({ kind: "not_found", reason: "unreadable_image", search: emptyPhotoSearch("not_found") }));
    expect(h.calls).toEqual(["readQrCodes"]);
  });

  test("returns not product without calling visual search when the image only has non-product QR codes", async () => {
    const h = harness({ decoded: ["https://pay.example/yape"] });
    expect(await h.run()).toEqual(ok({ kind: "not_product", search: emptyPhotoSearch("not_product") }));
    expect(h.calls).toEqual(["readQrCodes"]);
  });

  test("returns visual_search_disabled when visual search is not configured", async () => {
    expect(await harness({ visual: null }).run()).toEqual(ok({ kind: "not_found", reason: "visual_search_disabled", search: emptyPhotoSearch("not_found") }));
  });

  test("returns no_indexed_products without calling any model when the company has no indexed products", async () => {
    const h = harness({ visual: { hasIndexedProducts: async () => ok(false) } });
    expect(await h.run()).toEqual(ok({ kind: "not_found", reason: "no_indexed_products", search: emptyPhotoSearch("not_found") }));
    expect(h.calls).toEqual(["readQrCodes"]);
  });

  test("a screenshot without QR is located, cropped and chosen among image, tag and recent candidates", async () => {
    const h = harness({ input: { caption: "quiero el rojo", recentProductIds: [productS!] },
      visual: { findMentionCandidates: async (queries) => { h.asked.mentioned = queries; return h.called("findMentionCandidates", ok(mentions({ productId: productR!, nameScore: 0.7 }))); } } });
    const result = await h.run();
    expect(result).toMatchObject({ success: true, data: { kind: "found", method: "visual", productId: productP, confidence: 0.9, candidates: 4, topDistance: 0.1, chosenDistance: 0.1, chosenPhotoPosition: 0,
      usage: { inputTokens: 1700, outputTokens: 2 } } });
    expect(h.calls).toEqual(["readQrCodes", "hasIndexedProducts", "locateProduct", "cropImage", "embedImage", "findMentionCandidates", "findNearestProductImages", "findFirstPhotos",
      "readImage", "readImage", "readImage", "readImage", "chooseProduct"]);
    expect(h.asked.mentioned).toEqual([{ words: "quiero el rojo", tagIds: ["tag-red"] }]);
    expect(h.asked.embedded).toBe(cropBytes);
    expect(h.asked).toMatchObject({ crop: cropBytes, whole: image, caption: "quiero el rojo", products: [productS, productP, productR, productQ] });
    const reading = result.success && result.data.kind === "found" && result.data.method === "visual" ? result.data.reading : null;
    expect(reading?.location).toEqual(located);
    expect(reading?.candidates).toEqual([
      { productId: productS, sources: ["recent"], imageDistance: null, nameScore: null, tagMatches: 0 },
      { productId: productP, sources: ["image"], imageDistance: 0.1, nameScore: null, tagMatches: 0 },
      { productId: productR, sources: ["tags_name"], imageDistance: null, nameScore: 0.7, tagMatches: 1 },
      { productId: productQ, sources: ["image"], imageDistance: 0.2, nameScore: null, tagMatches: 0 },
    ]);
    expect(reading?.choice).toEqual({ kind: "product", productId: productP, confidence: 0.9 });
    expect(reading?.calls.map(({ step }) => step)).toEqual(["locate", "choose"]);
  });

  test("sends the located crop's brightened copy to the embedder and the chooser", async () => {
    const h = harness({ visual: { brightenDimPhoto: async () => brightBytes } });
    await h.run();
    expect(h.asked.embedded).toBe(brightBytes);
    expect(h.asked).toMatchObject({ crop: cropBytes, brightened: brightBytes });
  });

  test("passes the vocabulary entries and the attempt's signal to the locator and the chooser", async () => {
    const vocabulary = { entries: [{ id: "tag-red" as TaxonomyId, kind: "value" as const, label: "Rojo", attribute: "Color" }], timedOut: false };
    const h = harness({ input: { vocabulary, caption: "este" } });
    const signal = new AbortController().signal;
    await h.run(signal);
    expect(h.asked.located).toMatchObject({ image, caption: "este", vocabulary: vocabulary.entries });
    expect(h.asked.signal).toBe(signal);
  });

  test("a post screenshot is cut to its photo before the locator looks at it, and the chooser still sees the whole image", async () => {
    const band = { bytes: new Uint8Array([9]), contentType: "image/jpeg" };
    const h = harness({ visual: { cropPostPhoto: async () => band } });
    await h.run();
    expect(h.asked.located).toMatchObject({ image: band });
    expect(h.asked.cropped).toBe(band);
    expect(h.asked.whole).toBe(image);
  });

  test("a screenshot pointing at several products ends as several products without a choice call", async () => {
    for (const kind of ["several", "nothing_stands_out"] as const) {
      const h = harness({ visual: { locateProduct: async () => locateAnswer({ kind }) } });
      expect(await h.run()).toMatchObject({ success: true, data: { kind: "not_found", reason: "several_products", reading: { location: { kind }, candidates: [], choice: null, calls: [{ step: "locate" }] } } });
      expect(h.calls).not.toContain("chooseProduct");
      expect(h.calls).not.toContain("embedImage");
    }
  });

  test("a photo the locator sees no product in is not a product", async () => {
    const h = harness({ visual: { locateProduct: async () => locateAnswer({ kind: "not_product" }) } });
    expect(await h.run()).toMatchObject({ success: true, data: { kind: "not_product", usage: { inputTokens: 800 }, reading: { location: { kind: "not_product" }, choice: null } } });
    expect(h.calls).not.toContain("chooseProduct");
  });

  test("an invalid locator answer ends as not found without failing the message", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const invalid = harness({ visual: { locateProduct: async () => err({ code: "INVALID_LOCATOR_RESPONSE", call: call("locate", 800), message: "x" }) } });
    expect(await invalid.run()).toMatchObject({ success: true, data: { kind: "not_found", reason: "invalid_answer", reading: { location: null, candidates: [], choice: null, calls: [{ step: "locate" }] } } });
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ event: "product_locator_invalid_answer" }), "product_locator_invalid_answer");
    const badBox = harness({ visual: { cropImage: async () => err({ code: "INVALID_BOX", message: "small" }) } });
    expect(await badBox.run()).toMatchObject({ success: true, data: { kind: "not_found", reason: "invalid_answer", reading: { location: { kind: "located" } } } });
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ event: "product_crop_invalid_box", errorCode: "INVALID_BOX" }), "product_crop_invalid_box");
    warn.mockRestore();
  });

  test("an invalid chooser answer ends as an invalid answer, apart from a chooser answer of none", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const h = harness({ visual: { chooseProduct: async () => err({ code: "INVALID_MATCHER_RESPONSE", call: call("choose", 900), message: "x" }) } });
    expect(await h.run()).toMatchObject({ success: true, data: { kind: "not_found", reason: "invalid_answer", reading: { choice: null, calls: [{ step: "locate" }, { step: "choose" }] } } });
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ event: "product_chooser_invalid_answer" }), "product_chooser_invalid_answer");
    warn.mockRestore();
  });

  test("a doubt between two candidates returns between with both products", async () => {
    const h = harness({ visual: { chooseProduct: async () => ok({ choice: { kind: "between", productIds: [productP!, productQ!] }, sameModels: [], call: call("choose", 900) }) } });
    expect(await h.run()).toMatchObject({ success: true, data: { kind: "between", productIds: [productP, productQ], reading: { choice: { kind: "between", productIds: [productP, productQ] } } } });
  });

  test("a chooser pick under the minimum confidence is low_confidence and the reading keeps the product and its confidence", async () => {
    const choice: ScreenshotChoice = { kind: "product", productId: productQ!, confidence: 0.75 as MatchConfidence };
    const h = harness({ visual: { chooseProduct: async () => ok({ choice, sameModels: [], call: call("choose", 900) }) } });
    expect(await h.run()).toMatchObject({ success: true, data: { kind: "not_found", reason: "low_confidence", topDistance: 0.1, chosenDistance: 0.2, reading: { choice } } });
  });

  test("a chooser answer of none is no visual match", async () => {
    const h = harness({ visual: { chooseProduct: async () => ok({ choice: { kind: "none" }, sameModels: [], call: call("choose", 900) }) } });
    expect(await h.run()).toMatchObject({ success: true, data: { kind: "not_found", reason: "no_visual_match", topDistance: 0.1 } });
  });

  test("a recent product that is no longer offered is not a candidate", async () => {
    const h = harness({ input: { recentProductIds: [productS!, productR!] },
      visual: { findFirstPhotos: async (ids) => ok(new Map(ids.filter((productId) => productId !== productS).map((productId, n) => [productId, id(50 + n) as ImageId]))) } });
    await h.run();
    expect(h.asked.products).toEqual([productR, productP, productQ]);
  });

  test("looks the first photos up once, for the recent and the tag and name products", async () => {
    const findFirstPhotos = vi.fn(async (ids: readonly ProductId[]) => ok(new Map(ids.map((productId, n) => [productId, id(50 + n) as ImageId]))));
    const h = harness({ input: { recentProductIds: [productS!] }, visual: { findFirstPhotos, findMentionCandidates: async () => ok(mentions({ productId: productR!, nameScore: 0.7 })) } });
    await h.run();
    expect(findFirstPhotos).toHaveBeenCalledTimes(1);
    expect(findFirstPhotos).toHaveBeenCalledWith([productS, productR]);
  });

  test("shows image candidates their closest photo and the others their first photo", async () => {
    const h = harness({ input: { recentProductIds: [productS!] } });
    await h.run();
    expect(h.asked.read).toEqual([id(50), id(11), id(12)]);
  });

  test("drops candidates whose photo no longer exists and asks the model with the rest", async () => {
    const h = harness({ visual: { readImage: async (imageId) => imageId === id(12) ? err({ code: "IMAGE_NOT_FOUND", message: "gone" }) : ok(image) } });
    expect(await h.run()).toMatchObject({ success: true, data: { kind: "found", candidates: 1, reading: { candidates: [{ productId: productP }] } } });
    expect(h.asked.products).toEqual([productP]);
    const none = harness({ visual: { readImage: async () => err({ code: "IMAGE_NOT_FOUND", message: "gone" }) } });
    expect(await none.run()).toMatchObject({ success: true, data: { kind: "not_found", reason: "no_indexed_products" } });
    expect(none.calls).not.toContain("chooseProduct");
  });

  test("a screenshot found by tags alone has the farthest distance and no chosen distance", async () => {
    const h = harness({ visual: { findNearestProductImages: async () => ok([]), findMentionCandidates: async () => ok(mentions({ productId: productR!, nameScore: null })),
      chooseProduct: async () => ok({ choice: { kind: "product", productId: productR!, confidence: 0.9 as MatchConfidence }, sameModels: [], call: call("choose", 900) }) } });
    expect(await h.run()).toMatchObject({ success: true, data: { kind: "found", productId: productR, topDistance: 2 } });
  });

  const askedValues = [{ attribute: "color", value: "Blanco", inPhoto: "no" as const }, { attribute: "color", value: "verde", inPhoto: "no" as const }];

  test("an asked values that is not in the caption is dropped", async () => {
    const h = harness({ input: { caption: "lo quiero en blanco" }, visual: { locateProduct: async () => ok({ location: located, notes: { seen: "Polo negro, llamar al 987654321", askedValues, otherMatter: true }, call: call("locate", 800) }) } });
    expect(await h.run()).toMatchObject({ success: true, data: { search: { result: "found", seen: "Polo negro, llamar al", askedValues: [askedValues[0]], otherMatter: false } } });
    expect(h.asked.mentioned).toEqual([{ words: "lo quiero en blanco", tagIds: ["tag-red"] }, { words: "Blanco", tagIds: ["tag-red"] }]);
  });

  test("a value the photo cannot tell brings no product by its tags, and one it shows gets no mention", async () => {
    const values = [{ attribute: "talla", value: "M", inPhoto: "unknown" as const }, { attribute: "sabor", value: "fresa", inPhoto: "yes" as const }];
    const h = harness({ input: { caption: "fresa en M" }, visual: { locateProduct: async () => ok({ location: located, notes: { seen: "", askedValues: values, otherMatter: false }, call: call("locate", 800) }) } });
    expect(await h.run()).toMatchObject({ success: true, data: { search: { askedValues: values } } });
    expect(h.asked.mentioned).toEqual([{ words: "fresa en M", tagIds: ["tag-red"] }, { words: "M", tagIds: [] }]);
  });

  test("the locator describes a receipt and says it is another matter", async () => {
    const h = harness({ visual: { locateProduct: async () => ok({ location: { kind: "not_product" }, notes: { seen: "Comprobante de una transferencia", askedValues: [], otherMatter: true }, call: call("locate", 800) }) } });
    expect(await h.run()).toMatchObject({ success: true, data: { kind: "not_product", search: { result: "not_product", seen: "Comprobante de una transferencia", otherMatter: true, products: [] } } });
  });

  test("a photo with a QR code has no description and calls no model", async () => {
    const h = harness({ decoded: [id(201)], qrVariants: [qrVariant(1)] });
    expect(await h.run()).toMatchObject({ success: true, data: { search: { seen: null, askedValues: [], products: [{ productId: id(301), role: "shown", confidence: null }] } } });
    expect(h.calls).toEqual(["readQrCodes", "findVariantsByCodes"]);
  });

  test("an unusable locator answer leaves a search without description", async () => {
    vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const h = harness({ visual: { locateProduct: async () => err({ code: "INVALID_LOCATOR_RESPONSE", call: null, message: "x" }) } });
    expect(await h.run()).toMatchObject({ success: true, data: { kind: "not_found", search: emptyPhotoSearch("not_found") } });
    vi.restoreAllMocks();
  });

  test("the locator reads only the last messages of the recent chat, each cut", async () => {
    const h = harness({ input: { recentMessages: [{ from: "buyer", text: "uno" }, { from: "seller", text: "dos" }, { from: "buyer", text: "tres" }] }, visual: { contextMessages: 2, contextChars: 3 } });
    await h.run();
    expect(h.asked.located).toMatchObject({ recentMessages: [{ from: "seller", text: "dos" }, { from: "buyer", text: "tre" }] });
  });

  test("the products found for the asked values keep two of the six candidate places", async () => {
    const [t, u, v, w, x, y, z] = [21, 22, 23, 24, 25, 26, 27].map((n) => id(n) as ProductId);
    const h = harness({ input: { caption: "en blanco" }, visual: {
      locateProduct: async () => ok({ location: located, notes: { seen: "", askedValues: [askedValues[0]!], otherMatter: false }, call: call("locate", 800) }),
      findNearestProductImages: async () => ok([t!, u!, v!, w!, x!].map(candidate)),
      findMentionCandidates: async () => ok({ ...mentions(), mentions: [mentions().mentions[0]!, mentions({ productId: y!, nameScore: 1 }, { productId: z!, nameScore: 1 })
        .mentions[0]!] }),
      chooseProduct: async (input) => { h.asked.products = input.candidates.map(({ productId }) => productId); return ok({ choice: { kind: "product", productId: t!, confidence: 0.9 as MatchConfidence },
        sameModels: [{ productId: y!, probability: 0.85 as MatchConfidence, shows: [0] }, { productId: u!, probability: 0.4 as MatchConfidence, shows: [] }], call: call("choose", 900) }); },
    } });
    expect(await h.run()).toMatchObject({ success: true, data: { search: { products: [{ productId: t, role: "shown", confidence: 0.9 }, { productId: y, role: "same_model", confidence: 0.85, shows: [0] }] } } });
    expect(h.asked.products).toEqual([t, u, v, w, y, z]);
  });

  describe("product_visual_match_completed", () => {
    const logged = () => vi.spyOn(log, "info").mockImplementation(() => undefined);
    const entries = (info: ReturnType<typeof logged>) => info.mock.calls.filter(([fields]) => (fields as { event?: string }).event === "product_visual_match_completed").map(([fields]) => fields as Record<string, unknown>);

    test("logs product_visual_match_completed once for every screenshot outcome after the locate call", async () => {
      const outcomes: [Options, Record<string, unknown>][] = [
        [{}, { result: "found", location: "located", choice: "product", confidence: 0.9, candidates: 2, imageCandidates: 2, modelCalls: 2, costUsd: 0.002, companyId: "company-1" }],
        [{ visual: { chooseProduct: async () => ok({ choice: { kind: "between", productIds: [productP!, productQ!] }, sameModels: [], call: call("choose", 900) }) } }, { result: "between", choice: "between" }],
        [{ visual: { chooseProduct: async () => ok({ choice: { kind: "none" }, sameModels: [], call: call("choose", 900) }) } }, { result: "not_found", reason: "no_visual_match" }],
        [{ visual: { locateProduct: async () => locateAnswer({ kind: "several" }) } }, { result: "not_found", reason: "several_products", location: "several", modelCalls: 1, candidates: 0 }],
        [{ visual: { locateProduct: async () => locateAnswer({ kind: "not_product" }) } }, { result: "not_product", location: "not_product" }],
        [{ visual: { locateProduct: async () => err({ code: "INVALID_LOCATOR_RESPONSE", call: call("locate", 800), message: "x" }) } }, { result: "not_found", reason: "invalid_answer", location: null, modelCalls: 1 }],
        [{ visual: { readImage: async () => err({ code: "IMAGE_NOT_FOUND", message: "gone" }) } }, { result: "not_found", reason: "no_indexed_products", location: "located" }],
      ];
      for (const [options, expected] of outcomes) {
        const info = logged();
        vi.spyOn(log, "warn").mockImplementation(() => undefined);
        await harness(options).run();
        expect(entries(info)).toEqual([expect.objectContaining(expected)]);
        vi.restoreAllMocks();
      }
    });

    test("never logs the box, the tags, the caption or product ids", async () => {
      const info = logged();
      await harness({ input: { caption: "quiero el rojo secreto" } }).run();
      const text = JSON.stringify(entries(info));
      for (const hidden of ["0.1,\"y\"", "tag-red", "secreto", productP!]) expect(text).not.toContain(hidden);
      expect(text).not.toContain("box");
      vi.restoreAllMocks();
    });

    test("logs no visual match completion on the QR path, before the locate call or on a locator outage", async () => {
      const info = logged();
      await harness({ decoded: [id(201)], qrVariants: [qrVariant(1)] }).run();
      await harness({ visual: { hasIndexedProducts: async () => ok(false) } }).run();
      await harness({ visual: null }).run();
      await harness({ visual: { locateProduct: async () => err({ code: "PRODUCT_LOCATOR_UNAVAILABLE", call: null, message: "x" }) } }).run();
      expect(entries(info)).toEqual([]);
      vi.restoreAllMocks();
    });
  });

  test("propagates locator, embedder, matcher, storage and persistence failures", async () => {
    const failures: [Partial<VisualSearch>, string][] = [
      [{ locateProduct: async () => err({ code: "PRODUCT_LOCATOR_UNAVAILABLE", call: null, message: "x" }) }, "PRODUCT_LOCATOR_UNAVAILABLE"],
      [{ embedImage: async () => err({ code: "EMBEDDER_UNAVAILABLE", message: "x" }) }, "EMBEDDER_UNAVAILABLE"],
      [{ embedImage: async () => err({ code: "INVALID_EMBEDDING", message: "x" }) }, "INVALID_EMBEDDING"],
      [{ chooseProduct: async () => err({ code: "PRODUCT_MATCHER_UNAVAILABLE", call: null, message: "x" }) }, "PRODUCT_MATCHER_UNAVAILABLE"],
      [{ readImage: async () => err({ code: "IMAGE_STORAGE_UNAVAILABLE", storageCode: "IMAGE_STORAGE_UNAVAILABLE", message: "x" }) }, "IMAGE_STORAGE_UNAVAILABLE"],
      [{ findNearestProductImages: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "x" }) }, "PERSISTENCE_UNAVAILABLE"],
      [{ findMentionCandidates: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "x" }) }, "PERSISTENCE_UNAVAILABLE"],
      [{ findFirstPhotos: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "x" }) }, "PERSISTENCE_UNAVAILABLE"],
      [{ hasIndexedProducts: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "x" }) }, "PERSISTENCE_UNAVAILABLE"],
    ];
    for (const [visual, code] of failures) expect(await harness({ visual }).run()).toMatchObject({ success: false, error: { code } });
    expect(await harness({ qrError: "QR_READER_UNAVAILABLE" }).run()).toMatchObject({ success: false, error: { code: "QR_READER_UNAVAILABLE" } });
  });
});
