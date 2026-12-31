import { describe, expect, test } from "vitest";
import { applyChatActions, type NewChatOrderSeed } from "@core/src/features/orders/domain/chat-order";
import { isRecognized, type ChatPendingId, type ChatPendings, type RecognizedSubject, type StoredChatPending } from "@core/src/features/orders/domain/chat-pendings";
import { id as fixtureId } from "@core/src/features/orders/domain/chat-reading-fixtures";
import { refuseOptions } from "@core/src/features/orders/domain/pending-transitions";
import { checkRequests, type CheckSnapshot } from "@core/src/features/orders/domain/reader/check-requests";
import { decideChanges } from "@core/src/features/orders/domain/reader/decide-changes";
import type { CheckPhoto } from "@core/src/features/orders/domain/reader/photo-requests";
import type { VerifiedRequest } from "@core/src/features/orders/domain/reader/quotes";
import type { ExtractedRequest, ItemRef, PendingRef, ProductRef, ProductResolution, Quote, RequestRef } from "@core/src/features/orders/domain/reader/readings";
import { testBranchId } from "@core/tests/support/test-branch";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { OrderItemId, OrderId, PositiveInteger, CompanyId, ContactId, UserId } from "@core/src/features/orders/domain/order";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

/** What a message does to a pending with a refused value, through the checks, the decision and the order, carrying the state to the next message. */

const say = (text: string): Quote => ({ source: "current", text });
const at = new Date("2026-01-02T00:00:00Z");

type Options = Readonly<Record<string, readonly string[]>>;
const made = (n: number, name: string, options: Options) => {
  const rows = Object.entries(options).reduce<readonly Readonly<Record<string, string>>[]>(
    (all, [option, values]) => all.flatMap((row) => values.map((each) => ({ ...row, [option]: each }))), [{}]);
  const productId = fixtureId(700 + n) as ProductId;
  return { productId, name, hidden: false, sellable: true, tags: [], shown: false, shownVariantId: null as VariantId | null, identification: null as CheckSnapshot["products"][number]["identification"],
    attributes: Object.entries(options).map(([option, values]) => ({ name: option, values })),
    variants: rows.map((variantAttributes, index) => ({ variantId: fixtureId(5000 + n * 40 + index) as VariantId, productName: name, variantAttributes,
      sku: null, unitPrice: { amount: 10, currency: "PEN" as const } })) };
};
type Made = ReturnType<typeof made>;
const shown = (product: Made): Made => ({ ...product, shown: true, identification: { method: "visual", productId: product.productId, confidence: 0.9 as never } });
const options = { Color: ["Negro", "Rojo"], Talla: ["M", "L"] };
const poloA = made(1, "Polo A", options);
const poloB = made(2, "Polo B", options);

const pendingId = fixtureId(801) as ChatPendingId;
const pendingWith = (subject: RecognizedSubject, known: Record<string, string>, quantity: number): StoredChatPending => ({ id: pendingId, subject, known, quantity: quantity as PositiveInteger,
  price: null, order: null, lastChangedAt: new Date("2026-01-01T00:00:00Z"), sourceMessageId: fixtureId(802) as ChatMessageId, requestId: pendingId, doubt: null,
  pointSince: new Date("2026-01-01T00:00:00Z"), acknowledgedAt: null });
const single: RecognizedSubject = { kind: "variant", productId: poloA.productId };
const choiceOfBoth: RecognizedSubject = { kind: "product", candidates: [poloA.productId, poloB.productId] };
const setOf = (pending: StoredChatPending): ChatPendings => ({ pendings: [pending], readyRemembered: false });

const noPhoto: CheckPhoto = { askedValues: [], sameModels: [], refs: new Map(), complete: true };
const request = (over: Partial<ExtractedRequest>): VerifiedRequest => ({ complete: true,
  request: { request: "R1" as RequestRef, kind: "add", target: { kind: "photo_same_message" }, values: [], quantity: null, price: null, changeVerb: null, ...over } });
const value = (text: string) => ({ attributeWords: null, valueWords: say(text) });
const units = (quantity: number | null) => (quantity === null ? null : { value: quantity, mode: "set" as const, quote: say(String(quantity)) });
type Mapped = readonly (readonly [string, string, string])[];
const about = (ref: string, product: Made, mapped: Mapped = [], unmatched: readonly (readonly [string, string | null])[] = []): ProductResolution =>
  ({ request: ref as RequestRef, kind: "chosen", productId: product.productId, values: mapped.map(([attribute, option, words]) => ({ attribute, value: option, quote: say(words) })),
    unmatched: unmatched.map(([words, attribute]) => ({ ...say(words), attribute })) });

let next = 0;
const ids = { newOrderId: () => fixtureId(9000 + next++) as OrderId, newItemId: () => fixtureId(9000 + next++) as OrderItemId, newPendingId: () => fixtureId(9000 + next++) as ChatPendingId };
const seed: NewChatOrderSeed = { branchId: testBranchId, number: 1024 as OrderNumber, companyId: fixtureId(2) as CompanyId, sellerId: "seller" as UserId, chatId: fixtureId(50) as ChatId,
  contactId: fixtureId(60) as ContactId, messageId: fixtureId(70) as ChatMessageId, buyer: { kind: "none" } };

const snapshot = (set: ChatPendings, products: readonly Made[], over: Partial<CheckSnapshot> = {}): CheckSnapshot => ({ additionsOnly: false, messageKind: "text", language: "es", items: [], order: "none",
  pendings: set.pendings.filter(isRecognized).map((pending, index) => ({ ref: `Q${index + 1}` as PendingRef, pending })),
  photoJustSent: null, lastPhoto: { kind: "none" }, contextProducts: new Map(), products, photo: noPhoto, ...over });

/** One message against the state the earlier ones left. */
function message(set: ChatPendings, requests: readonly VerifiedRequest[], resolutions: readonly ProductResolution[], state: CheckSnapshot) {
  const decided = decideChanges(checkRequests(requests, resolutions, state), null, { captionUnread: false });
  const applied = applyChatActions({ kind: "none" }, set, decided.actions, ids, at, { maxItemQuantity: 99 as PositiveInteger }, seed);
  if (!applied.success) throw new Error(applied.error.message);
  const added = (applied.data.createdOrder?.items ?? []).map((item) => ({ name: item.productName, values: item.variantAttributes, quantity: Number(item.quantity) }));
  return { set: applied.data.pendings, added, outcomes: applied.data.outcomes.map(({ kind }) => kind), noticed: decided.decided.some(({ decision }) => decision.kind === "urgent") };
}
const pendingsOf = (set: ChatPendings) => set.pendings.filter(isRecognized).map(({ subject, known, quantity, refusedOptions }) => ({ subject, known, quantity, refusedOptions }));
const unitsOf = (step: ReturnType<typeof message>) => [...step.added, ...step.set.pendings].reduce((total, { quantity }) => total + quantity, 0);

/** «mejor uno M»: an answer by text to the pending. */
const answerText = (set: ChatPendings, product: Made, mapped: Mapped, quantity: number | null = null) => message(set,
  [request({ kind: "complete_pending", target: { kind: "pending", ref: "Q1" as PendingRef, named: null }, values: mapped.map(([, , words]) => value(words)), quantity: units(quantity) })],
  [about("R1", product, mapped)], snapshot(set, [poloA, poloB]));
/** A photo of a product, with what its caption says. */
const answerPhoto = (set: ChatPendings, product: Made, mapped: Mapped = [], quantity: number | null = null) => message(set,
  [request({ values: mapped.map(([, , words]) => value(words)), quantity: units(quantity) })], [about("R1", product, mapped)],
  snapshot(set, [poloA, poloB].map((each) => (each.productId === product.productId ? shown(each) : each)), { messageKind: "photo_product" }));

const talla = [["Talla", "M", "M"]] as const;
const color = [["Color", "Negro", "negro"]] as const;

describe("a pending with a refused value never loses a unit, gains what was not chosen or changes in silence", () => {
  const rows = [false, true].flatMap((knownBefore) => [1, 3].flatMap((quantity) => [null, 1].flatMap((part) => (part !== null && quantity === 1 ? [] : ["text", "photo"].flatMap((by) =>
    ["single", "choice"].flatMap((subject) => ["M", "negro"].map((words) => ({ knownBefore, quantity, part, by, subject, words }))))))));

  test.each(rows)("known before $knownBefore, $quantity units, answer of $part by $by on a $subject saying $words", ({ knownBefore, quantity, part, by, subject, words }) => {
    const known: Record<string, string> = knownBefore ? { Color: "Negro" } : {};
    const before = refuseOptions(setOf(pendingWith(subject === "single" ? single : choiceOfBoth, known, quantity)), pendingId, ["Color"], at);
    expect(pendingsOf(before)).toMatchObject([{ known: {}, refusedOptions: ["Color"] }]);
    const mapped: Mapped = words === "M" ? talla : color;
    const product = subject === "single" ? poloA : poloB;

    const step = by === "text" ? answerText(before, product, mapped, part) : answerPhoto(before, product, mapped, part);

    expect(unitsOf(step)).toBe(quantity);
    for (const item of step.added) {
      // Only the refused option ends the refusal, on the single product or the photographed one, and only with what was said.
      expect(words).toBe("negro");
      expect(item.name).toBe(product.name);
      expect(item.values["Color"]).toBe("Negro");
    }
    for (const pending of pendingsOf(step.set)) {
      for (const option of pending.refusedOptions ?? []) expect(Object.keys(pending.known)).not.toContain(option);
    }
    const kept = step.added.length > 0 || pendingsOf(step.set).some((pending) => Object.values(pending.known).includes(words === "M" ? "M" : "Negro"));
    expect(kept || step.noticed).toBe(true);
  });
});

describe("a refused value across messages", () => {
  const lastPhoto = { kind: "product", productId: poloA.productId, added: false } as const;
  const onPhoto = (set: ChatPendings, words: string, mapped: Mapped, unmatched: readonly (readonly [string, string | null])[] = []) => message(set,
    [request({ target: { kind: "context", basis: "last_photo", ref: "M1" as never }, values: [value(words)] })], [about("R1", poloA, mapped, unmatched)],
    snapshot(set, [poloA], { lastPhoto }));

  test.each([false, true])("«en blanco» on a pending, Color known before %s, then «M» adds nothing and «negro» completes", (knownBefore) => {
    const start = setOf(pendingWith(single, knownBefore ? { Color: "Negro" } : {}, 1));

    const refused = onPhoto(start, "blanco", [], [["blanco", "Color"]]);
    expect(refused).toMatchObject({ added: [], noticed: true, outcomes: ["variant_not_available"] });
    expect(pendingsOf(refused.set)).toMatchObject([{ known: {}, refusedOptions: ["Color"] }]);

    const size = onPhoto(refused.set, "M", [["Talla", "M", "M"]]);
    expect(size.added).toEqual([]);
    expect(pendingsOf(size.set)).toMatchObject([{ known: { Talla: "M" }, refusedOptions: ["Color"] }]);

    expect(answerText(size.set, poloA, color).added).toMatchObject([{ values: { Color: "Negro", Talla: "M" }, quantity: 1 }]);
  });

  test("a value not sold for a product already in the order reports the variant, not a doubt", () => {
    const line = { ref: "I1" as ItemRef, variantId: poloA.variants[0]!.variantId, productId: poloA.productId, productName: poloA.name, variantAttributes: poloA.variants[0]!.variantAttributes,
      quantity: 1, unitPrice: poloA.variants[0]!.unitPrice };
    const set: ChatPendings = { pendings: [], readyRemembered: false };
    const step = message(set, [request({ target: { kind: "context", basis: "last_photo", ref: "M1" as never }, values: [value("XL")] })], [about("R1", poloA, [], [["XL", "Talla"]])],
      snapshot(set, [poloA], { lastPhoto, items: [line], order: "open" }));

    expect(step).toMatchObject({ added: [], outcomes: ["variant_not_available"], noticed: true });
  });

  test("3 units and «2 en M» leave 2 and 1, both refused", () => {
    const start = refuseOptions(setOf(pendingWith(single, {}, 3)), pendingId, ["Color"], at);
    const step = answerText(start, poloA, talla, 2);

    expect(pendingsOf(step.set)).toMatchObject([{ known: {}, quantity: 1, refusedOptions: ["Color"] }, { known: { Talla: "M" }, quantity: 2, refusedOptions: ["Color"] }]);
  });

  test("2 units and «uno M y otro L» leave one of each", () => {
    const start = refuseOptions(setOf(pendingWith(single, {}, 2)), pendingId, ["Color"], at);
    const one = (ref: string, size: string) => request({ request: ref as RequestRef, kind: "complete_pending", target: { kind: "pending", ref: "Q1" as PendingRef, named: null }, values: [value(size)], quantity: units(1) });
    const step = message(start, [one("R1", "M"), one("R2", "L")], [about("R1", poloA, [["Talla", "M", "M"]]), about("R2", poloA, [["Talla", "L", "L"]])], snapshot(start, [poloA]));

    expect(pendingsOf(step.set).map(({ known, quantity }) => [known["Talla"], quantity]).sort()).toEqual([["L", 1], ["M", 1]]);
    expect(step.added).toEqual([]);
  });

  test("a partial answer with a value that is not sold changes nothing and notifies", () => {
    const start = refuseOptions(setOf(pendingWith(single, {}, 3)), pendingId, ["Color"], at);
    const step = message(start, [request({ kind: "complete_pending", target: { kind: "pending", ref: "Q1" as PendingRef, named: null }, values: [value("XL")], quantity: units(2) })],
      [about("R1", poloA, [], [["XL", "Talla"]])], snapshot(start, [poloA]));

    expect(pendingsOf(step.set)).toEqual(pendingsOf(start));
    expect(step.added).toEqual([]);
    expect(step.outcomes.length).toBeGreaterThan(0);
  });

  test("a photo of one of the choice with a value it lacks narrows to it, and «negro» never adds the other", () => {
    const start = setOf(pendingWith(choiceOfBoth, {}, 1));
    const photo: CheckPhoto = { ...noPhoto, askedValues: [{ attribute: "color", value: "blanco", inPhoto: "no" }] };
    const refused = message(start, [request({ values: [value("blanco")] })], [about("V1", poloB, [], [["blanco", "Color"]])],
      snapshot(start, [poloA, shown(poloB)], { messageKind: "photo_product", photo }));
    expect(pendingsOf(refused.set)).toMatchObject([{ subject: { kind: "variant", productId: poloB.productId }, refusedOptions: ["Color"] }]);

    expect(answerText(refused.set, poloA, color).added.map(({ name }) => name)).not.toContain("Polo A");
  });

  test("a choice with a refused value keeps «M» and asks the seller on «negro»", () => {
    const start = refuseOptions(setOf(pendingWith(choiceOfBoth, {}, 1)), pendingId, ["Color"], at);
    const size = answerText(start, poloA, talla);
    expect(pendingsOf(size.set)).toMatchObject([{ subject: choiceOfBoth, known: { Talla: "M" } }]);

    const picked = answerText(size.set, poloA, color);
    expect(picked).toMatchObject({ added: [], outcomes: ["variant_only"], noticed: true });
    expect(pendingsOf(picked.set)).toEqual(pendingsOf(size.set));
  });
});

describe("a value the photo's product sells in no option that can be told", () => {
  const combo = made(3, "Conjunto negro", { "Talla polo": ["S", "M"], "Talla short": ["S"] });
  const red = made(4, "Conjunto rojo", { "Talla polo": ["XL"], "Talla short": ["XL"] });
  const blue = made(5, "Conjunto azul", { "Talla polo": ["XL"], "Talla short": ["S"] });
  const candle = made(6, "Vela", { Aroma: ["Rosa"], Color: ["Blanco", "Rojo"] });
  const lilac = made(7, "Vela lila", { Color: ["Lavanda"] });
  const plain = made(8, "Vela simple", { Color: ["Verde"] });
  const sizedTop = made(9, "Conjunto gris", { "Talla polo": ["S"], "Talla short": ["XL"] });

  type Row = [string, Made, readonly (readonly [Made, number, (readonly number[])?])[], string, readonly ProductResolution[], readonly [string, string, string]];
  test.each<Row>([
    ["a certain same model sells it in two options", combo, [[red, 0.95], [blue, 0.95]], "XL", [], ["Talla polo", "M", "M"]],
    ["only a same model that is not certain sells it", candle, [[lilac, 0.5]], "lavanda", [], ["Color", "Rojo", "rojo"]],
    ["a certain same model lacks it", candle, [[plain, 0.95]], "lavanda", [about("V1s", plain, [], [["lavanda", "Color"]])], ["Color", "Rojo", "rojo"]],
    ["the photo's product sells it in two options", combo, [[sizedTop, 0.95]], "S", [], ["Talla polo", "M", "M"]],
    ["not every same model was asked what the words mean", combo, [[blue, 0.95, [0]], [sizedTop, 0.95, [0]]], "extra grande",
      [about("V1s", blue, [["Talla polo", "XL", "extra grande"]])], ["Talla polo", "M", "M"]],
  ])("adds nothing later either when %s", (_, product, siblings, word, resolutions, later) => {
    const photo: CheckPhoto = { ...noPhoto, askedValues: [{ attribute: "option", value: word, inPhoto: "unknown" }],
      sameModels: siblings.map(([same, confidence, shows = []]) => ({ productId: same.productId, confidence, shows })) };
    const products = [shown(product), ...siblings.map(([same]) => same)];
    const first = message({ pendings: [], readyRemembered: false }, [request({ values: [value(word)] })], [about("V1", product, [], [[word, null]]), ...resolutions],
      snapshot({ pendings: [], readyRemembered: false }, products, { messageKind: "photo_product", photo }));
    expect(first).toMatchObject({ added: [], outcomes: ["pending_created", "asked_variant_not_found"] });

    const second = message(first.set, [request({ kind: "complete_pending", target: { kind: "pending", ref: "Q1" as PendingRef, named: null }, values: [value(later[2])] })],
      [about("R1", product, [later])], snapshot(first.set, [product, ...siblings.map(([same]) => same)]));

    expect(second.added).toEqual([]);
    expect(pendingsOf(second.set)).toMatchObject([{ refusedOptions: [null] }]);
  });
});

describe("a photo of one product of a refused choice", () => {
  const oneColor = (product: Made): Made => ({ ...product, attributes: [{ name: "Talla", values: ["M"] }], variants: [{ ...product.variants[0]!, variantAttributes: { Talla: "M" } }] });
  const a = oneColor(poloA);
  const b = oneColor(poloB);
  const choice = (): ChatPendings => refuseOptions(setOf(pendingWith(choiceOfBoth, {}, 2)), pendingId, [null], at);
  const photo = (set: ChatPendings, shownProducts: readonly Made[], asked: readonly string[] = []) => message(set,
    [request({ values: asked.map(value) })], [about("R1", b, [], asked.map((word) => [word, null] as const))],
    snapshot(set, [a, b].map((each) => (shownProducts.includes(each) ? shown(each) : each)), { messageKind: "photo_product" }));

  test("without text, ends the refusal and adds it with every unit", () => {
    const step = photo(choice(), [b]);

    expect(step.added).toMatchObject([{ name: "Polo B", quantity: 2 }]);
    expect(step.set.pendings).toEqual([]);
  });

  test("asking again for what it does not sell, or showing several of the choice, adds nothing", () => {
    expect(photo(choice(), [b], ["blanco"]).added).toEqual([]);
    expect(photo(choice(), [a, b]).added).toEqual([]);
  });
});

describe("a price said on the product of an earlier photo", () => {
  const item = (index: number) => ({ ref: `I${index + 1}` as ItemRef, variantId: poloA.variants[index]!.variantId, productId: poloA.productId, productName: poloA.name,
    variantAttributes: poloA.variants[index]!.variantAttributes, quantity: 1, unitPrice: poloA.variants[index]!.unitPrice });
  const refs = new Map([["P1" as ProductRef, { productId: poloA.productId, current: false }]]);
  const run = (lines: number, price: ExtractedRequest["price"]) => checkRequests([request({ target: { kind: "product", ref: "P1" as ProductRef }, price })], [],
    snapshot({ pendings: [], readyRemembered: false }, [poloA], { items: [0, 1].slice(0, lines).map(item), order: "open", photo: { ...noPhoto, refs } }));
  const price = { amount: 8, currency: "order", basis: "unit", quote: say("a 8") } as ExtractedRequest["price"];

  test("is noted on its only line", () => {
    expect(run(1, price)[0]!.action).toMatchObject({ kind: "set_mentioned_price", price: { amount: { amount: 8 } } });
  });

  test("asks with two lines or another currency, and without a price adds nothing", () => {
    expect(run(2, price)[0]!.action).toMatchObject({ kind: "report", outcome: { kind: "unclear_item" } });
    expect(run(1, { ...price!, currency: "other" })[0]!.action).toMatchObject({ kind: "report", outcome: { kind: "request_not_allowed" } });
    expect(run(1, null)[0]!.action).toEqual({ kind: "report", outcome: { kind: "no_intent" } });
  });
});
