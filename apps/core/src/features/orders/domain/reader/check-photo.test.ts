import { describe, expect, test } from "vitest";
import { catalog, id as fixtureId, pendingOf, productId, variantOf } from "@core/src/features/orders/domain/chat-reading-fixtures";
import { checkRequests, checkShownPhoto, type CheckSnapshot } from "@core/src/features/orders/domain/reader/check-requests";
import type { CheckPhoto } from "@core/src/features/orders/domain/reader/photo-requests";
import type { ExtractedRequest, ItemRef, PendingRef, ProductRef, ProductResolution, Quote, RequestRef } from "@core/src/features/orders/domain/reader/readings";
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

describe("checkRequests for a request that points at a product by its reference", () => {
  const polo = made(20, "Polo de la foto", { Talla: ["M", "L"] }, true);
  const gorra = made(21, "Gorra azul", {});
  const lines = [{ ref: "I1" as ItemRef, variantId: gorra.variants[0]!.variantId, productId: gorra.productId, productName: gorra.name, variantAttributes: {}, quantity: 1, unitPrice: gorra.variants[0]!.unitPrice }];
  const refs = (...entries: readonly (readonly [string, Made, boolean])[]) => new Map(entries.map(([ref, product, current]) => [ref as ProductRef, { productId: product.productId, current }]));
  const onRef = (ref: string, over: Partial<ExtractedRequest> = {}) => request({ target: { kind: "product", ref: ref as ProductRef }, ...over });
  const two = { value: 3, mode: "set" as const, quote: say("3") };
  const price = { amount: 20, currency: "order" as const, basis: "unit" as const, quote: say("20") };
  const withGorra = (): CheckSnapshot => ({ ...shot([polo, gorra], { refs: refs(["P1", polo, true]) }), items: lines });

  test.each([["change_quantity", { quantity: two }], ["remove", {}], ["mention_price", { price }]] as const)("%s on the shown product acts on it and never on the order's only line", (kind, over) => {
    const pointed = [onRef("P1", { kind, ...over })];
    const same = [request({ kind, ...over })];
    const actions = checkRequests(pointed, [], withGorra());
    expect(actions).toEqual(checkRequests(same, [], withGorra()));
    expect(JSON.stringify(actions)).not.toContain(gorra.variants[0]!.variantId);
    expect(checkShownPhoto(withGorra(), pointed, [])).toEqual(checkShownPhoto(withGorra(), same, []));
  });

  test("an add on one of two QR products adds that one with its variant", () => {
    const red = { ...made(23, "Taza roja", {}, true), shownVariantId: null };
    const blue = made(24, "Taza azul", {}, true);
    const actions = addedOf(checkRequests([onRef("P1")], [], shot([red, blue], { refs: refs(["P1", red, true], ["P2", blue, true]) })));
    expect(actions).toMatchObject(addsVariant(red, {}));
    expect(checkShownPhoto(shot([red, blue], { refs: refs(["P1", red, true]) }), [onRef("P1")], [])).toEqual([]);
  });

  test("a value the resolution mapped is kept on a product of an earlier photo", () => {
    const earlier = made(25, "Polera", { Talla: ["M", "L"] });
    const state: CheckSnapshot = { ...shot([earlier], { refs: refs(["P3", earlier, false]) }), messageKind: "text" };
    const actions = addedOf(checkRequests([onRef("P3", { values: [value("mediana")] })], [about("R1", earlier, [], [["Talla", "M", "mediana"]])], state));
    expect(actions).toMatchObject(addsVariant(earlier, { Talla: "M" }));
  });

  test("a quantity change on a same model nothing proves adds nothing", () => {
    const other = made(26, "Polo blanco", {});
    const state: CheckSnapshot = { ...shot([polo, other], { sameModels: [sameAs(other, 0.9)], refs: refs(["P1", polo, true], ["P2", other, true]) }), items: lines };
    const actions = addedOf(checkRequests([onRef("P2", { kind: "change_quantity", quantity: two })], [], state));
    expect(actions.map((action) => action.kind)).not.toContain("add");
    expect(actions.map((action) => action.kind)).not.toContain("draft_pending");
  });

  test.each([["sells other sizes", { Talla: ["S", "L"] }, "Talla"], ["has a single variant", {}, null]])(
    "a value is compared with whole words of the name, on a product that %s", (_, options, attribute) => {
      const product = made(27, "Polo marron", options, true);
      const actions = run(["marron", "M"], [about("V1", product, [["marron", null]]), about("V2", product, [["M", attribute]])],
        shot([product], { askedValues: [asked("marron", "yes"), asked("M", "unknown")] }));
      expect(actions).toMatchObject([{ kind: "report", outcome: { kind: "variant_not_available", productId: product.productId } }]);
    });
});

describe("checkRequests with a photo and the rest of the order", () => {
  const polo = made(30, "Polo básico", { Talla: ["M", "L"] }, true);
  const white = made(31, "Polo básico blanco", { Talla: ["M", "L"] });
  const trucker = made(32, "Gorra trucker", {});
  const azul = [asked("blanco", "no")];
  const photo = (over: Partial<CheckPhoto> = {}) => shot([polo, white, trucker], { askedValues: azul, sameModels: [sameAs(white, 0.9, [0])], ...over });
  const named = (words: string, over: Partial<ExtractedRequest> = {}) => request({ target: { kind: "named", words: say(words) }, ...over });
  /** The white one is sold in two sizes and none was asked. */
  const pendingOfWhite = [{ kind: "draft_pending", draft: { subject: { kind: "variant", productId: white.productId }, problem: "variant_missing" } }];
  const addsNothing = (actions: ReturnType<typeof addedOf>) => expect(actions.map((action) => action.kind)).not.toContain("add");

  test("a lost value of a request that names another product adds nothing of the photo", () => {
    const actions = addedOf(checkRequests([named("gorra trucker")], [about("R1", trucker, []), about("V1", polo, [["blanco", "Color"]])], photo()));
    addsNothing(actions);
    expect(actions.length).toBeGreaterThan(0);
  });

  test("a value beside a name that resolved to nothing notifies", () => {
    const actions = checkRequests([named("chompa rara", { values: [value("blanco")] })], [{ request: "R1" as RequestRef, kind: "none" }], photo());
    addsNothing(addedOf(actions));
    expect(actions.some(({ urgent }) => urgent !== null)).toBe(true);
  });

  test("a name made only of asked values is about the photo", () => {
    const actions = addedOf(checkRequests([named("blanco", { values: [value("blanco")] })], [{ request: "R1" as RequestRef, kind: "none" }, about("V1", polo, [["blanco", "Color"]])], photo()));
    expect(actions).toMatchObject(pendingOfWhite);
  });

  test.each([["a price", { kind: "mention_price" as const, price: { amount: 20, currency: "order" as const, basis: "unit" as const, quote: say("20") } }],
    ["a quantity", { kind: "change_quantity" as const, quantity: { value: 2, mode: "set" as const, quote: say("2") } }]])("%s folded into the photo's add keeps a single request for the value", (_, over) => {
    const add = request({ target: { kind: "photo_same_message" }, values: [value("blanco")] });
    const extra = request({ request: "R2" as RequestRef, target: { kind: "photo_same_message" }, ...over });
    const actions = addedOf(checkRequests([add, extra], [about("V1", polo, [["blanco", "Color"]])], photo()));
    expect(actions).toMatchObject(pendingOfWhite);
  });

  test("a reference to an unproven product adds nothing", () => {
    const refs = new Map([["P2" as ProductRef, { productId: white.productId, current: true }]]);
    const actions = addedOf(checkRequests([request({ target: { kind: "product", ref: "P2" as ProductRef } })], [], photo({ askedValues: [], sameModels: [sameAs(white, 0.6)], refs })));
    addsNothing(actions);
  });

  test("a named gorra on the photo of a polo adds nothing and a pending gorra is completed", () => {
    const cap = made(33, "Gorra trucker", { Talla: ["M", "L"] });
    const state = shot([polo, cap], {});
    const actions = checkRequests([named("gorra trucker")], [about("R1", cap, [])], state);
    expect(addedOf(actions)).toEqual([{ kind: "report", outcome: { kind: "invalid_action", orderId: null, reason: "not_the_shown_product" } }]);
    const pending = { ...pendingOf("polo"), subject: { kind: "variant" as const, productId: cap.productId } };
    const completed = checkRequests([named("gorra trucker en M", { values: [value("M")] })], [about("R1", cap, [], [["Talla", "M", "M"]])], { ...state, pendings: [{ ref: "Q1" as PendingRef, pending }] });
    expect(addedOf(completed).map((action) => action.kind)).toEqual(["advance_pending"]);
  });
});

describe("checkRequests on the confirming chain", () => {
  test("assigns the same values as the primary one", () => {
    const polo = made(40, "Polo", { Color: ["Negro", "Blanco"] }, true);
    const state = shot([polo], { askedValues: [asked("blanco", "no")] });
    const resolutions = [about("V1", polo, [], [["Color", "Blanco", "blanco"]])];
    const primary = addedOf(checkRequests([request({ values: [value("blanco")] })], resolutions, state));
    const confirming = addedOf(checkRequests([request()], resolutions, state));
    expect(primary).toMatchObject(addsVariant(polo, { Color: "Blanco" }));
    expect(confirming).toEqual(primary);
  });
});

describe("checkRequests with a quantity or a price on the same reference as an add", () => {
  const red = made(50, "Taza", { Color: ["Roja", "Azul"] }, true);
  const variant = red.variants[0]!;
  const qr = { ...red, shownVariantId: variant.variantId as unknown as null };
  const other = made(51, "Vaso", {}, true);
  const onRef = (ref: string, id: string, over: Partial<ExtractedRequest> = {}) => request({ request: id as RequestRef, target: { kind: "product", ref: ref as ProductRef }, ...over });
  const amount = (value: number, mode: "add" | "set") => ({ value, mode, quote: say(String(value)) });
  const twoQr = shot([qr, other], { refs: new Map([["P1" as ProductRef, { productId: qr.productId, current: true }], ["P2" as ProductRef, { productId: other.productId, current: true }]]) });
  const add = onRef("P1", "R1");
  const set = onRef("P1", "R2", { kind: "change_quantity", quantity: amount(3, "set") });

  test.each([["the add first", [add, set]], ["the quantity first", [set, add]]])("adds one of several QR products once with the quantity, %s", (_, requests) => {
    const actions = checkRequests(requests, [], twoQr);
    expect(addedOf(actions)).toMatchObject([{ kind: "add", item: { variantId: variant.variantId }, quantity: 3 }]);
    expect(actions[0]!.absorbed).toHaveLength(1);
  });

  test("puts a price on the reference in its add", () => {
    const price = { amount: 20, currency: "order" as const, basis: "unit" as const, quote: say("20") };
    const actions = checkRequests([add, onRef("P1", "R2", { kind: "mention_price", price })], [], twoQr);
    expect(addedOf(actions)).toMatchObject([{ kind: "add", mentionedPrice: expect.anything() }]);
    expect(actions.every(({ urgent }) => urgent === null)).toBe(true);
  });

  test("never adds a product twice when the add on its reference has its own quantity", () => {
    const actions = checkRequests([onRef("P1", "R1", { quantity: amount(2, "add") }), set], [], twoQr);
    expect(actions.map(({ action }) => action.kind)).toEqual(["add", "change_unfound_item"]);
    expect(actions[1]!.urgent).toMatchObject({ problem: "unclear_item" });
  });

  test("a quantity of the photo goes to the add on a same model and adds nothing of the photo's product", () => {
    const black = made(52, "Polo básico negro", {}, true);
    const white = made(53, "Polo básico blanco", {});
    const state = shot([black, white], { askedValues: [asked("blanco", "no")], sameModels: [sameAs(white, 0.9, [0])],
      refs: new Map([["P2" as ProductRef, { productId: white.productId, current: true }]]) });
    const actions = addedOf(checkRequests([onRef("P2", "R1", { values: [value("blanco")] }),
      request({ request: "R2" as RequestRef, kind: "change_quantity", target: { kind: "photo_same_message" }, quantity: amount(2, "set") })], [about("V1", black, [["blanco", null]])], state));
    expect(actions).toMatchObject([{ kind: "add", identification: { productId: white.productId }, quantity: 2 }]);
  });

  describe("and the product is one of an earlier photo", () => {
    const old = made(54, "Polera", {});
    const line = { ref: "I1" as ItemRef, variantId: old.variants[0]!.variantId, productId: old.productId, productName: old.name, variantAttributes: {}, quantity: 1, unitPrice: old.variants[0]!.unitPrice };
    const state = (items: CheckSnapshot["items"] = []): CheckSnapshot => ({ ...shot([old], { refs: new Map([["P3" as ProductRef, { productId: old.productId, current: false }]]) }), messageKind: "text", items });
    const change = (id: string) => onRef("P3", id, { kind: "change_quantity", quantity: amount(2, "add") });
    const added = onRef("P3", "R2", { quantity: amount(2, "add") });

    test("counts the same quantity words read twice once", () => {
      const actions = addedOf(checkRequests([change("R1"), change("R2")], [], state([line])));
      expect(actions).toMatchObject([{ kind: "increase_quantity", quantity: 2 }]);
    });

    test.each([["the change first", [change("R1"), added]], ["the add first", [added, change("R1")]]])("keeps the add of a change and an add over the same words, %s", (_, requests) => {
      expect(addedOf(checkRequests(requests, [], state()))).toMatchObject([{ kind: "add", quantity: 2 }]);
    });

    test("keeps two changes named in words apart", () => {
      const named = (id: string) => request({ request: id as RequestRef, kind: "change_quantity", target: { kind: "named", words: say("polera") }, quantity: amount(2, "add") });
      const resolutions = [about("R1", old, []), about("R2", old, [])];
      expect(addedOf(checkRequests([named("R1"), named("R2")], resolutions, state([line])))).toHaveLength(2);
    });
  });

  test("the reference of a proven same model adds it, and the photo's product is not added", () => {
    const black = made(55, "Polo básico negro", { Talla: ["M", "L"] }, true);
    const white = made(56, "Polo básico blanco", { Talla: ["M", "L"] });
    const state = shot([black, white], { askedValues: [asked("blanco", "no"), asked("M", "unknown")], sameModels: [sameAs(white, 0.9, [0])],
      refs: new Map([["P2" as ProductRef, { productId: white.productId, current: true }]]) });
    const requests = [onRef("P2", "R1", { values: [value("blanco"), value("M")] })];
    const resolutions = [about("V1", black, [["blanco", null]]), about("V2", black, [], [["Talla", "M", "M"]]), about("R1s1", white, [], [["Talla", "M", "M"]])];
    expect(addedOf(checkRequests(requests, resolutions, state))).toMatchObject(addsVariant(white, { Talla: "M" }));
    expect(checkShownPhoto(state, requests, resolutions)).toEqual([]);
  });

  test("a value lost by a request that names the photo's product leaves one line of the asked one", () => {
    const black = made(57, "Polo negro", {}, true);
    const white = made(58, "Polo blanco", {});
    const state = shot([black, white], { askedValues: [asked("blanco", "no")], sameModels: [sameAs(white, 0.9, [0])] });
    const requests = [request({ target: { kind: "named", words: say("polo") }, quantity: amount(1, "add") })];
    const resolutions = [about("R1", black, []), about("V1", black, [["blanco", null]])];
    expect(addedOf(checkRequests(requests, resolutions, state))).toMatchObject(addsVariant(white, {}));
    expect(checkShownPhoto(state, requests, resolutions)).toEqual([]);
  });
});

/*
 * The table of who gets a caption's quantity or price: the target of the add crossed with the target of the quantity or price.
 * «photo» is a request without a reference. P1 and P2 are the two products of the photo: a shown one and its same model, or two QR products.
 */
type AddTarget = "photo" | "P1" | "P2" | "P1+P2";
type ChangeTarget = "photo" | "P1" | "P2";

const first = made(60, "Negro", {}, true);
const same = made(61, "Blanco", {});
const secondQr = made(61, "Blanco", {}, true);
const bothRefs = new Map([["P1" as ProductRef, { productId: first.productId, current: true }], ["P2" as ProductRef, { productId: same.productId, current: true }]]);

/** What the message ends in: the units and price of each product, and the problems the seller is told about. */
function outcomeOf(products: "same model" | "two QR", add: AddTarget, change: ChangeTarget, kind: "quantity" | "price", order: "add first" | "change first"): string {
  // «Blanco» is asked only when the message adds the same model.
  const asksWhite = products === "same model" && add.includes("P2");
  const state = products === "two QR" ? shot([first, secondQr], { refs: bothRefs })
    : shot([first, same], { refs: bothRefs, askedValues: asksWhite ? [asked("blanco", "no")] : [], sameModels: [sameAs(same, 0.9, asksWhite ? [0] : [])] });
  const target = (ref: ChangeTarget): ExtractedRequest["target"] => (ref === "photo" ? { kind: "photo_same_message" } : { kind: "product", ref: ref as ProductRef });
  const adds = (add === "P1+P2" ? ["P1", "P2"] as const : [add]).map((ref, index) =>
    request({ request: `R${index + 1}` as RequestRef, target: target(ref), values: ref === "P2" && asksWhite ? [value("blanco")] : [] }));
  const changed = request({ request: "R9" as RequestRef, target: target(change), ...kind === "quantity"
    ? { kind: "change_quantity", quantity: { value: 3, mode: "set", quote: say("3") } }
    : { kind: "mention_price", price: { amount: 20, currency: "order", basis: "unit", quote: say("20") } } });
  const requests = order === "add first" ? [...adds, changed] : [changed, ...adds];
  const resolutions = asksWhite ? [about("V1", first, [["blanco", null]])] : [];
  const checked = [...checkRequests(requests, resolutions, state), ...checkShownPhoto(state, requests, resolutions)];
  const name = (id: ProductId) => (id === first.productId ? "Negro" : "Blanco");
  const lines = checked.map(({ action }) => {
    if (action.kind === "add") return `${name(action.identification.productId)} ${action.quantity}${action.mentionedPrice ? " at 20" : ""}`;
    if (action.kind === "draft_pending") return action.draft.subject.kind === "variant" ? `pending ${name(action.draft.subject.productId)}` : `pending ${action.draft.subject.candidates.map(name).join("/")}`;
    return null;
  }).filter((line) => line !== null).sort();
  const notices = [...new Set(checked.flatMap(({ urgent }) => (urgent ? [urgent.problem] : [])))].sort();
  return [lines.join(", ") || "nothing", ...notices].join("; ");
}

/** Products, target of the add, target of the quantity or price, outcome with «set 3», outcome with a price of 20. */
const table: readonly (readonly ["same model" | "two QR", AddTarget, ChangeTarget, string, string])[] = [
  ["same model", "photo", "photo", "Negro 3", "Negro 1 at 20"],
  ["same model", "photo", "P1", "Negro 3", "Negro 1 at 20"],
  ["same model", "photo", "P2", "Negro 1; unclear_item", "Negro 1; unclear_item"],
  ["same model", "P1", "photo", "Negro 3", "Negro 1 at 20"],
  ["same model", "P1", "P1", "Negro 3", "Negro 1 at 20"],
  ["same model", "P1", "P2", "Negro 1; unclear_item", "Negro 1; unclear_item"],
  ["same model", "P2", "photo", "Blanco 3", "Blanco 1 at 20"],
  ["same model", "P2", "P1", "Blanco 1, Negro 3", "Blanco 1; reader_doubt"],
  ["same model", "P2", "P2", "Blanco 1; unclear_item", "Blanco 1; unclear_item"],
  ["same model", "P1+P2", "photo", "Blanco 1, Negro 3", "Blanco 1; reader_doubt"],
  ["same model", "P1+P2", "P1", "Blanco 1, Negro 3", "Blanco 1; reader_doubt"],
  ["same model", "P1+P2", "P2", "Blanco 1; reader_doubt; unclear_item", "Blanco 1; reader_doubt; unclear_item"],
  ["two QR", "photo", "photo", "Blanco 3, Negro 3", "Blanco 1 at 20, Negro 1 at 20"],
  ["two QR", "photo", "P1", "Blanco 1, Negro 1; unclear_item", "Blanco 1, Negro 1; unclear_item"],
  ["two QR", "photo", "P2", "Blanco 1, Negro 1; unclear_item", "Blanco 1, Negro 1; unclear_item"],
  ["two QR", "P1", "photo", "Negro 3", "Negro 1 at 20"],
  ["two QR", "P1", "P1", "Negro 3", "Negro 1 at 20"],
  ["two QR", "P1", "P2", "Blanco 3, Negro 1", "Negro 1; unclear_item"],
  ["two QR", "P2", "photo", "Blanco 3", "Blanco 1 at 20"],
  ["two QR", "P2", "P1", "Blanco 1, Negro 3", "Blanco 1; unclear_item"],
  ["two QR", "P2", "P2", "Blanco 3", "Blanco 1 at 20"],
  ["two QR", "P1+P2", "photo", "Blanco 1, Negro 1; unnamed_add", "Blanco 1, Negro 1; unclear_item"],
  ["two QR", "P1+P2", "P1", "Blanco 1, Negro 3", "Blanco 1, Negro 1 at 20"],
  ["two QR", "P1+P2", "P2", "Blanco 3, Negro 1", "Blanco 1 at 20, Negro 1"],
];

describe("who gets a caption's quantity or price, in either order", () => {
  test.each(table)("%s, add on %s, change on %s", (products, add, change, quantity, price) => {
    for (const order of ["add first", "change first"] as const) {
      expect([order, outcomeOf(products, add, change, "quantity", order)]).toEqual([order, quantity]);
      expect([order, outcomeOf(products, add, change, "price", order)]).toEqual([order, price]);
    }
  });
});

describe("folding a caption's quantity or price, request by request", () => {
  const black = made(62, "Polo negro", {}, true);
  const white = made(63, "Polo blanco", {});
  const state = shot([black, white], { askedValues: [asked("blanco", "no")], sameModels: [sameAs(white, 0.9, [0])],
    refs: new Map([["P1" as ProductRef, { productId: black.productId, current: true }], ["P2" as ProductRef, { productId: white.productId, current: true }]]) });
  const onPhoto = { kind: "photo_same_message" as const };
  const on = (ref: string) => ({ kind: "product" as const, ref: ref as ProductRef });
  const amount = (value: number, mode: "add" | "set") => ({ value, mode, quote: say(String(value)) });
  const resolutions = [about("V1", black, [["blanco", null]])];
  const addWhite = request({ request: "R2" as RequestRef, target: on("P2"), values: [value("blanco")] });

  test("a price of the photo's product is not moved to the same model", () => {
    const price = request({ request: "R3" as RequestRef, kind: "mention_price", target: on("P1"), price: { amount: 20, currency: "order", basis: "unit", quote: say("20") } });
    const actions = checkRequests([addWhite, price], resolutions, state);
    const [added, ...others] = actions.filter(({ action }) => action.kind === "add");
    expect([added!.action, added!.absorbed ?? [], others]).toMatchObject([{ mentionedPrice: null }, [], []]);
    expect(actions.flatMap(({ urgent }) => (urgent ? [urgent.problem] : []))).toEqual(["reader_doubt"]);
  });

  test.each([["the photo", onPhoto], ["its reference", on("P1")]])("keeps the quantity on %s in the add of the photo, beside an add of the same model", (_, target) => {
    const requests = [request({ target }), request({ request: "R3" as RequestRef, kind: "change_quantity", target, quantity: amount(2, "set") }), addWhite];
    const actions = checkRequests(requests, resolutions, state);
    expect(actions).toMatchObject([{ action: { kind: "add", quantity: 2 }, absorbed: ["R3"] }, { action: { kind: "add", quantity: 1 } }]);
    expect(actions.every(({ urgent }) => urgent === null)).toBe(true);
  });

  const old = made(64, "Polera", {});
  const line = { ref: "I1" as ItemRef, variantId: old.variants[0]!.variantId, productId: old.productId, productName: old.name, variantAttributes: {}, quantity: 1, unitPrice: old.variants[0]!.unitPrice };
  const earlier = (items: CheckSnapshot["items"] = []): CheckSnapshot => ({ ...shot([old], { refs: new Map([["P3" as ProductRef, { productId: old.productId, current: false }]]) }), messageKind: "text", items });
  const change = (id: string) => request({ request: id as RequestRef, kind: "change_quantity", target: on("P3"), quantity: amount(2, "add") });
  const addOld = request({ request: "R9" as RequestRef, target: on("P3"), quantity: amount(2, "add") });

  test.each([["the change first", [change("R1"), addOld]], ["the add first", [addOld, change("R1")]]])("keeps the change when the order has a line of the product, %s", (_, requests) => {
    expect(addedOf(checkRequests(requests, [], earlier([line])))).toMatchObject([{ kind: "increase_quantity", quantity: 2 }]);
  });

  test("an add lists every request that was absorbed on the way", () => {
    const actions = checkRequests([change("R1"), change("R2"), addOld], [], earlier());
    expect(actions).toMatchObject([{ action: { kind: "add", quantity: 2 }, absorbed: ["R1", "R2"] }]);
  });
});
