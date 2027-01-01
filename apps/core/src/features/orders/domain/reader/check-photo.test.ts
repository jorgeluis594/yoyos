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
const snapshot = (photo: Partial<CheckPhoto> = {}, shown = true): CheckSnapshot => ({ additionsOnly: false, messageKind: "photo_product", language: "es", items: [], pendings: [], order: "open",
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

  test("a value no product has leaves the photo's product waiting for one it sells", () => {
    const photo = { askedValues: [{ attribute: "color", value: "morado", inPhoto: "no" as const }], sameModels: [] };
    const actions = addedOf(checkRequests([request({ values: [value("morado")] })], [unmatched("V1", "gorra", "morado", "Color")], snapshot(photo)));
    expect(actions).toMatchObject([{ kind: "draft_pending", draft: { subject: { kind: "variant", productId: productId("gorra") }, problem: "variant_not_available", refusedOptions: ["Color"] } }]);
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
const shot = (products: CheckSnapshot["products"], photo: Partial<CheckPhoto>): CheckSnapshot => ({ ...snapshot({ askedValues: [], sameModels: [], ...photo }), products });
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
    expect(only).toMatchObject({ kind: "draft_pending", draft: { subject: { kind: "product" }, problem: "not_clear" } });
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
      .toMatchObject([{ kind: "draft_pending", draft: { subject: { kind: "variant", productId: black.productId }, problem: "variant_not_available", refusedOptions: ["Talla"] } }]);
  });

  test("a value answered without its option takes the option the same model sells it as", () => {
    expect(sizeOnBlack("XL", "unknown", about("V1", black, [["XL", null]])))
      .toMatchObject([{ kind: "draft_pending", draft: { subject: { kind: "variant", productId: black.productId }, problem: "variant_not_available", refusedOptions: ["Talla"] } }]);
  });

  const combo = made(10, "Conjunto negro", { "Talla polo": ["S", "M"], "Talla short": ["S"] }, true);
  const both = made(11, "Conjunto rojo", { "Talla polo": ["XL"], "Talla short": ["XL"] });
  const top = made(12, "Conjunto azul", { "Talla polo": ["XL"], "Talla short": ["S"] });
  const bottom = made(13, "Conjunto gris", { "Talla polo": ["S"], "Talla short": ["XL"] });
  const without = made(14, "Conjunto verde", { "Talla polo": ["S"], "Talla short": ["S"] });
  const sizeOnCombo = (siblings: readonly (readonly [Made, number])[], resolutions: readonly ProductResolution[] = []) =>
    run(["XL"], [about("V1", combo, [["XL", null]]), ...resolutions],
      shot([combo, ...siblings.map(([product]) => product)], { askedValues: [asked("XL", "unknown")], sameModels: siblings.map(([product, confidence]) => sameAs(product, confidence)) }));

  test.each<[string, readonly (readonly [Made, number])[], readonly ProductResolution[]]>([
    ["two certain same models sell it in different options", [[top, 0.95], [bottom, 0.95]], []],
    ["a certain same model sells it in both options", [[both, 0.95], [top, 0.95]], []],
    ["the only same model that sells it is not certain", [[top, 0.79]], []],
    ["a same model that is not certain sells it in another option", [[top, 0.95], [bottom, 0.5]], []],
    ["a certain same model lacks it and only names its option", [[without, 0.95]], [about("V1s", without, [["XL", "Talla polo"]])]],
  ])("a value answered without its option stays without one when %s", (_, siblings, resolutions) => {
    expect(sizeOnCombo(siblings, resolutions)).toMatchObject([{ kind: "draft_pending", draft: { problem: "asked_variant_not_found", refusedOptions: [null] } }]);
  });

  test("a value in other words takes the option in which a certain same model sells what it means", () => {
    const resolutions = [about("V1", black, [["extra grande", null]]), about("V1s", white, [], [["Talla", "XL", "extra grande"]])];
    expect(run(["extra grande"], resolutions, shot([black, white], { askedValues: [asked("extra grande", "unknown")], sameModels: [sameAs(white, 0.95, [0])] })))
      .toMatchObject([{ kind: "draft_pending", draft: { problem: "variant_not_available", refusedOptions: ["Talla"] } }]);
  });

  test("a size the photo is wrongly said to contradict adds nothing of either product", () => {
    expect(sizeOnBlack("XL", "no", about("V1", black, [["XL", "Talla"]])))
      .toMatchObject([{ kind: "draft_pending", draft: { subject: { kind: "product", candidates: [white.productId] }, problem: "not_clear" } }]);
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
      expect(actions).toMatchObject([attribute === null
        ? { kind: "draft_pending", draft: { subject: { kind: "product", candidates: [product.productId] }, problem: "asked_variant_not_found", refusedOptions: [null] } }
        : { kind: "draft_pending", draft: { subject: { kind: "variant", productId: product.productId }, problem: "variant_not_available", refusedOptions: [attribute] } }]);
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

  describe("on one of two QR products whose variant the order may not hold", () => {
    const mug = made(65, "Taza", { Color: ["Azul", "Roja"] }, true);
    const glass = made(66, "Vaso", {}, true);
    const [blue, red] = [mug.variants[0]!, mug.variants[1]!];
    const two = (shownVariantId: VariantId | null, held: typeof blue): CheckSnapshot => {
      const product: CheckSnapshot["products"][number] = { ...mug, shownVariantId };
      return { ...shot([product, glass], { refs: new Map([["P1" as ProductRef, { productId: mug.productId, current: true }]]) }),
        items: [{ ref: "I1" as ItemRef, variantId: held.variantId, productId: mug.productId, productName: mug.name, variantAttributes: held.variantAttributes, quantity: 1, unitPrice: held.unitPrice }] };
    };
    const pair = (mode: "add" | "set") => [request({ target: on("P1"), quantity: amount(2, mode) }),
      request({ request: "R2" as RequestRef, kind: "change_quantity", target: on("P1"), quantity: amount(2, mode) })];
    const bothOrders = (mode: "add" | "set") => [pair(mode), pair(mode).reverse()];

    test.each(["add", "set"] as const)("adds the one in the photo and leaves the red line, %s", (mode) => {
      for (const requests of bothOrders(mode)) {
        expect(addedOf(checkRequests(requests, [], two(blue.variantId, red)))).toMatchObject([{ kind: "add", item: { variantId: blue.variantId }, quantity: 2 }]);
      }
    });

    test.each([["add", "increase_quantity"], ["set", "set_quantity"]] as const)("changes the line of the variant in the photo, %s", (mode, kind) => {
      for (const requests of bothOrders(mode)) expect(addedOf(checkRequests(requests, [], two(blue.variantId, blue)))).toMatchObject([{ kind, quantity: 2 }]);
    });

    test.each(["add", "set"] as const)("asks for the variant of a QR without one instead of changing another line, %s", (mode) => {
      for (const requests of bothOrders(mode)) {
        expect(addedOf(checkRequests(requests, [], two(null, red)))).toMatchObject([{ kind: "draft_pending", draft: { problem: "variant_missing", quantity: 2 } }]);
      }
    });
  });

  describe("on the photo's product with the value of the same model", () => {
    const onWhite = (values: readonly string[], id = "R2") => request({ request: id as RequestRef, target: on("P2"), values: values.map(value) });
    const pero = request({ request: "R3" as RequestRef, kind: "change_variant", target: on("P1"), values: [value("blanco")] });
    const three = (target: ExtractedRequest["target"], values: readonly string[] = [], id = "R4") =>
      request({ request: id as RequestRef, kind: "change_quantity", target, values: values.map(value), quantity: amount(3, "set") });
    const read = (requests: readonly VerifiedRequest[]) => [requests, [...requests].reverse()].map((listed) => {
      const actions = checkRequests(listed, resolutions, state);
      return { added: actions.flatMap(({ action }) => (action.kind === "add" ? [`${action.identification.productId === white.productId ? "white" : "black"} ${action.quantity}`] : [])).sort(),
        urgent: actions.filter((action) => action.urgent !== null).length, actions };
    });
    const expectRead = (requests: readonly VerifiedRequest[], added: readonly string[]) => {
      for (const result of read(requests)) expect([result.added, result.urgent]).toEqual([added, 0]);
    };

    test("«quiero este, pero en blanco» is one white one", () => {
      expectRead([onWhite(["blanco"]), pero], ["white 1"]);
      expect(read([onWhite(["blanco"]), pero])[0]!.actions).toMatchObject([{ absorbed: ["R3"] }]);
    });
    test("a quantity that repeats the value is the quantity of that one", () => expectRead([onWhite(["blanco"]), three(on("P1"), ["blanco"])], ["white 3"]));
    test("a change of variant and a quantity on the photo are one add", () => expectRead([onWhite(["blanco"]), pero, three(onPhoto)], ["white 3"]));
    test("an add on the photo beside them does not add the white one twice", () => {
      for (const result of read([request({ target: onPhoto }), onWhite(["blanco"]), pero])) expect(result.added.filter((line) => line.startsWith("white"))).toEqual(["white 1"]);
    });

    const shirt = made(67, "Camisa negra", { Talla: ["M", "L"] }, true);
    const pale = made(68, "Camisa blanca", { Talla: ["M", "L"] });
    const sized = shot([shirt, pale], { askedValues: [asked("blanco", "no"), asked("M", "unknown"), asked("L", "unknown")], sameModels: [sameAs(pale, 0.9, [0])],
      refs: new Map([["P1" as ProductRef, { productId: shirt.productId, current: true }], ["P2" as ProductRef, { productId: pale.productId, current: true }]]) });
    const answers = [about("V1", shirt, [["blanco", null]]), about("V2", shirt, [], [["Talla", "M", "M"]]), about("V3", shirt, [], [["Talla", "L", "L"]]),
      about("R2", pale, [], [["Talla", "M", "M"]]), about("R2s1", pale, [], [["Talla", "M", "M"]]), about("R4s1", pale, [], [["Talla", "L", "L"]])];
    const lines = (requests: readonly VerifiedRequest[]) => checkRequests(requests, answers, sized).flatMap(({ action }) => (action.kind === "add"
      ? [`${action.identification.productId === pale.productId ? "white" : "black"} ${action.item.variantAttributes["Talla"]} ${action.quantity}`] : [])).sort();

    test("another size of the value is another one", () => {
      expect(lines([onWhite(["blanco", "M"]), three(on("P1"), ["blanco", "L"])])).toEqual(["white L 3", "white M 1"]);
    });
    test("a quantity of a size alone stays on the photo's product", () => {
      expect(lines([onWhite(["blanco", "M"]), three(on("P1"), ["M"])])).toEqual(["black M 3", "white M 1"]);
    });
  });
});

/*
 * The same table with what the order already holds and the asked value, written to `check-photo-table.txt` so that a change of behaviour shows row by row.
 * «one product»: the photo shows Negro and Blanco is its same model. «two QR»: the photo shows both, Negro in the variant of its QR.
 * The value «blanco» is given by the add of Blanco (by the first add when there is none) and, when repeated, by the second request too.
 */
type Holds = "nothing" | "the variant of the photo" | "another variant";
type Said = "absent" | "once" | "repeated";
type Kind = "set" | "price" | "same words" | "variant";

function scene(products: "one product" | "two QR", holds: Holds) {
  // A visual product with one variant cannot hold another one, so that case gives it two sizes.
  const black = made(70, "Negro", products === "two QR" ? { Color: ["Azul", "Roja"] } : holds === "another variant" ? { Talla: ["M", "L"] } : {}, true);
  const white = made(71, "Blanco", {}, products === "two QR");
  const shown = products === "two QR" ? { ...black, shownVariantId: black.variants[0]!.variantId as unknown as null } : black;
  const variant = black.variants[holds === "another variant" ? 1 : 0]!;
  const items = holds === "nothing" ? [] : [{ ref: "I1" as ItemRef, variantId: variant.variantId, productId: black.productId, productName: black.name,
    variantAttributes: variant.variantAttributes, quantity: 1, unitPrice: variant.unitPrice }];
  return { black: shown, white, items };
}

function fullOutcomeOf(row: Readonly<{ products: "one product" | "two QR"; holds: Holds; add: AddTarget; change: ChangeTarget; said: Said; kind: Kind }>, order: "add first" | "change first"): string {
  const { products, holds, add, change, said, kind } = row;
  const { black, white, items } = scene(products, holds);
  const refs = new Map([["P1" as ProductRef, { productId: black.productId, current: true }], ["P2" as ProductRef, { productId: white.productId, current: true }]]);
  const askedValues = said === "absent" ? [] : [asked("blanco", "no")];
  const state: CheckSnapshot = { ...shot([black, white], { refs, askedValues, sameModels: products === "one product" ? [sameAs(white, 0.9, said === "absent" ? [] : [0])] : [] }), items };
  const target = (ref: ChangeTarget): ExtractedRequest["target"] => (ref === "photo" ? { kind: "photo_same_message" } : { kind: "product", ref: ref as ProductRef });
  const targets = add === "P1+P2" ? ["P1", "P2"] as const : [add];
  const carrier = add === "P1+P2" ? 1 : 0;
  const three = { value: 3, mode: "set" as const, quote: say("3") };
  const adds = targets.map((ref, index) => request({ request: `R${index + 1}` as RequestRef, target: target(ref),
    values: said !== "absent" && index === carrier ? [value("blanco")] : [], quantity: kind === "same words" && index === 0 ? three : null }));
  const changed = request({ request: "R9" as RequestRef, target: target(change), values: said === "repeated" ? [value("blanco")] : [], ...kind === "price"
    ? { kind: "mention_price", price: { amount: 20, currency: "order", basis: "unit", quote: say("20") } }
    : kind === "variant" ? { kind: "change_variant" } : { kind: "change_quantity", quantity: three } });
  const requests = order === "add first" ? [...adds, changed] : [changed, ...adds];
  const resolutions = said !== "absent" && products === "one product" ? [about("V1", black, [["blanco", null]])] : [];
  const checked = [...checkRequests(requests, resolutions, state), ...checkShownPhoto(state, requests, resolutions)];

  const variants = new Map([black, white].flatMap((product) => product.variants.map((each) =>
    [each.variantId as string, [product.name, ...Object.values(each.variantAttributes)].join(" ")] as const)));
  const lineName = (line: object) => ("variantId" in line ? variants.get(line.variantId as string) : "unnamed");
  const productName = (id: ProductId) => (id === black.productId ? "Negro" : "Blanco");
  const lines = checked.map(({ action }) => {
    switch (action.kind) {
      case "add": return `add ${variants.get(action.item.variantId)} x${action.quantity}${action.mentionedPrice ? " at 20" : ""}`;
      case "increase_quantity": return `raise ${lineName(action.target)} by ${action.quantity}`;
      case "set_quantity": return `set ${lineName(action.target)} to ${action.quantity}`;
      case "set_mentioned_price": return `price ${lineName(action.target)}`;
      case "change_variant": return "change variant";
      case "draft_pending": return action.draft.subject.kind === "variant" ? `pending ${productName(action.draft.subject.productId)} x${action.draft.quantity}`
        : `pending ${action.draft.subject.candidates.map(productName).join("/")}`;
      case "report": return null;
      default: return action.kind;
    }
  }).filter((line) => line !== null).sort();
  const notices = [...new Set(checked.flatMap(({ urgent }) => (urgent ? [urgent.problem] : [])))].sort();
  return `${lines.join(", ") || "nothing"}${notices.length ? ` ! ${notices.join(", ")}` : ""}`;
}

test("the table with what the order holds and the asked value, in either order", async () => {
  const rows = (["one product", "two QR"] as const).flatMap((products) => (["nothing", "the variant of the photo", "another variant"] as const).flatMap((holds) =>
    (["photo", "P1", "P2", "P1+P2"] as const).flatMap((add) => (["photo", "P1", "P2"] as const).flatMap((change) => (["absent", "once", "repeated"] as const).flatMap((said) =>
      (["set", "price", "same words", "variant"] as const).filter((kind) => kind !== "variant" || said === "repeated").map((kind) => ({ products, holds, add, change, said, kind })))))));
  const lines = rows.map((row) => {
    const [first, second] = (["add first", "change first"] as const).map((order) => fullOutcomeOf(row, order));
    return `${Object.values(row).join(" | ")} => ${first}${first === second ? "" : ` || change first: ${second}`}`;
  });
  await expect(`${lines.join("\n")}\n`).toMatchFileSnapshot("./check-photo-table.txt");
});
