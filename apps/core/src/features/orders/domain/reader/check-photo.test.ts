import { describe, expect, test } from "vitest";
import { catalog, id as fixtureId, productId, variantOf } from "@core/src/features/orders/domain/chat-reading-fixtures";
import { checkRequests, checkShownPhoto, type CheckSnapshot } from "@core/src/features/orders/domain/reader/check-requests";
import type { CheckPhoto } from "@core/src/features/orders/domain/reader/photo-requests";
import type { ExtractedRequest, ProductResolution, Quote, RequestRef } from "@core/src/features/orders/domain/reader/readings";
import type { VerifiedRequest } from "@core/src/features/orders/domain/reader/quotes";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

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

type Options = Readonly<Record<string, readonly string[]>>;
/** A product of another trade, with every combination of its options as a variant. */
const made = (n: number, name: string, options: Options, shown = false) => {
  const rows = Object.entries(options).reduce<readonly Readonly<Record<string, string>>[]>(
    (all, [option, values]) => all.flatMap((row) => values.map((each) => ({ ...row, [option]: each }))), [{}]);
  const id = fixtureId(700 + n) as ProductId;
  return { productId: id, name, hidden: false, sellable: true, tags: [], shown, shownVariantId: null,
    identification: shown ? { method: "visual" as const, productId: id, confidence: 0.9 as never } : null,
    attributes: Object.entries(options).map(([option, values]) => ({ name: option, values })),
    variants: rows.map((variantAttributes, index) => ({ variantId: fixtureId(2000 + n * 20 + index) as VariantId, productName: name, variantAttributes,
      sku: null, unitPrice: { amount: 10, currency: "PEN" as const } })) };
};
type Made = ReturnType<typeof made>;
const about = (ref: string, product: Made, unmatchedWords: readonly (readonly [string, string | null])[], mapped: readonly (readonly [string, string, string])[] = []): ProductResolution =>
  ({ request: ref as RequestRef, kind: "chosen", productId: product.productId, values: mapped.map(([attribute, option, words]) => ({ attribute, value: option, quote: say(words) })),
    unmatched: unmatchedWords.map(([words, attribute]) => ({ ...say(words), attribute })) });
const shot = (products: readonly Made[], photo: Partial<CheckPhoto>): CheckSnapshot => ({ ...snapshot({ askedValues: [], sameModels: [], ...photo }), products });
const sameAs = (product: Made, confidence: number, shows: readonly number[] = []) => ({ productId: product.productId, confidence, shows });
const asked = (word: string, inPhoto: "yes" | "no" | "unknown") => ({ attribute: "option", value: word, inPhoto });
const run = (words: readonly string[], resolutions: readonly ProductResolution[], state: CheckSnapshot) =>
  addedOf(checkRequests([request({ values: words.map(value) })], resolutions, state));
const addsVariant = (product: Made, attributes: Readonly<Record<string, string>>) => [{ kind: "add", item: { variantId:
  product.variants.find((variant) => Object.entries(attributes).every(([option, each]) => variant.variantAttributes[option] === each))!.variantId } }];

describe("checkRequests for any option of a product", () => {
  test("an attribute the resolution names that the product lacks still adds the other product that shows the value", () => {
    const black = made(1, "Polo básico negro", { Talla: ["M", "L"] }, true);
    const white = made(2, "Polo básico blanco", { Talla: ["M", "L"] });
    const resolutions = [about("V1", black, [["blanco", "Color"]]), about("V2", black, [], [["Talla", "M", "M"]])];
    const state = shot([black, white], { askedValues: [asked("blanco", "no"), asked("M", "unknown")], sameModels: [sameAs(white, 0.9, [0])] });
    expect(run(["blanco", "M"], resolutions, state)).toMatchObject(addsVariant(white, { Talla: "M" }));
  });

  const yogurt = made(3, "Yogurt griego", { Sabor: ["Fresa", "Vainilla"], Capacidad: ["500 ml", "1 L"] }, true);

  test("a flavor and a capacity the product sells are added on the photo's product", () => {
    const state = shot([yogurt], { askedValues: [asked("vainilla", "no"), asked("1L", "unknown")] });
    const resolutions = [about("V1", yogurt, [], [["Sabor", "Vainilla", "vainilla"]]), about("V2", yogurt, [], [["Capacidad", "1 L", "1L"]])];
    expect(run(["vainilla", "1L"], resolutions, state)).toMatchObject(addsVariant(yogurt, { Sabor: "Vainilla", Capacidad: "1 L" }));
  });

  test("a flavor alone is kept in a pending that misses the capacity", () => {
    const state = shot([yogurt], { askedValues: [asked("vainilla", "no")] });
    expect(run(["vainilla"], [about("V1", yogurt, [], [["Sabor", "Vainilla", "vainilla"]])], state))
      .toMatchObject([{ kind: "draft_pending", draft: { subject: { kind: "variant", productId: yogurt.productId }, known: { Sabor: "Vainilla" }, problem: "variant_missing" } }]);
  });

  const half = made(4, "Agua San Luis 500 ml", {}, true);
  const litre = made(5, "Agua San Luis 1 L", {});
  const water = (confidence: number) => run(["1 L"], [about("V1", half, [["1 L", null]])],
    shot([half, litre], { askedValues: [asked("1 L", "unknown")], sameModels: [sameAs(litre, confidence)] }));

  test("another measure in the name adds that product and not the photo's", () => {
    expect(water(0.9)).toMatchObject(addsVariant(litre, {}));
  });

  test("another measure that is not certain is left to the seller", () => {
    const [only, ...more] = water(0.7);
    expect(more).toEqual([]);
    expect(only).toMatchObject({ kind: "report", outcome: { kind: "not_identified" } });
  });

  const black = made(6, "Polo básico negro", { Talla: ["M", "L"] }, true);
  const white = made(7, "Polo básico blanco", { Talla: ["M", "L", "XL"] });
  const sizeOnBlack = (size: string, inPhoto: "no" | "unknown", resolution: ProductResolution) => run([size], [resolution],
    shot([black, white], { askedValues: [asked(size, inPhoto)], sameModels: [sameAs(white, 0.95)] }));

  test("a size the photo's product sells never goes to the same model that sells it too", () => {
    expect(sizeOnBlack("M", "unknown", about("V1", black, [], [["Talla", "M", "M"]]))).toMatchObject(addsVariant(black, { Talla: "M" }));
  });

  test("a size only the same model sells is not available on the photo's product", () => {
    expect(sizeOnBlack("XL", "unknown", about("V1", black, [["XL", "Talla"]])))
      .toMatchObject([{ kind: "report", outcome: { kind: "variant_not_available", productId: black.productId } }]);
  });

  test("a size the photo is wrongly said to contradict adds nothing of either product", () => {
    expect(sizeOnBlack("XL", "no", about("V1", black, [["XL", "Talla"]])))
      .toMatchObject([{ kind: "report", outcome: { kind: "not_identified" } }]);
  });

  test("two same models with the asked value leave one pending for the seller to choose", () => {
    const grey = made(8, "Polo básico gris", { Talla: ["XL"] });
    const state = shot([black, white, grey], { askedValues: [asked("XL", "no")], sameModels: [sameAs(white, 0.9, [0]), sameAs(grey, 0.9, [0])] });
    expect(run(["XL"], [about("V1", black, [["XL", "Talla"]])], state))
      .toMatchObject([{ kind: "draft_pending", draft: { subject: { kind: "product", candidates: [white.productId, grey.productId] }, problem: "not_clear" } }]);
  });

  const polo = made(9, "Polo básico", { Color: ["Negro", "Blanco"], Talla: ["M", "L"] }, true);
  const two = shot([polo], { askedValues: [asked("negro", "yes"), asked("M", "unknown"), asked("blanco", "no"), asked("L", "unknown")], complete: false });
  const answers = [about("V2", polo, [], [["Talla", "M", "M"]]), about("V3", polo, [], [["Color", "Blanco", "blanco"]]), about("V4", polo, [], [["Talla", "L", "L"]]),
    about("R1", polo, [], [["Color", "Negro", "negro"], ["Talla", "M", "M"]])];
  const lost = { kind: "report", outcome: { kind: "reader_doubt" } };

  test("with the white one lost, the black one with its quantity and values is added and the white one notifies", () => {
    const black = request({ values: [value("negro"), value("M")], quantity: { value: 1, mode: "add", quote: say("uno negro M") } });
    const actions = addedOf(checkRequests([black], answers, two));
    expect(actions.filter((action) => action.kind === "add")).toMatchObject(addsVariant(polo, { Color: "Negro", Talla: "M" }));
    expect(actions.filter((action) => action.kind !== "add")).toMatchObject([lost]);
  });

  test("a lost value of a request without its own quantity and value never adds the photo's product", () => {
    expect(addedOf(checkRequests([request()], answers, two))).toMatchObject([lost]);
  });
});
