import { describe, expect, test } from "vitest";
import { id as fixtureId } from "@core/src/features/orders/domain/chat-reading-fixtures";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatPendingId, ChatPendings, StoredChatPending } from "@core/src/features/orders/domain/chat-pendings";
import type { PositiveInteger } from "@core/src/features/orders/domain/order";
import { advancePending, type AdvanceRequest, type AttributeChoice, type TransitionEnv } from "@core/src/features/orders/domain/pending-transitions";
import { checkRequests, type CheckSnapshot } from "@core/src/features/orders/domain/reader/check-requests";
import type { CheckPhoto } from "@core/src/features/orders/domain/reader/photo-requests";
import type { VerifiedRequest } from "@core/src/features/orders/domain/reader/quotes";
import type { ExtractedRequest, ItemRef, PendingRef, ProductRef, ProductResolution, Quote, RequestRef } from "@core/src/features/orders/domain/reader/readings";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

const say = (text: string): Quote => ({ source: "current", text });
const value = (text: string) => ({ attributeWords: null, valueWords: say(text) });
const request = (over: Partial<ExtractedRequest> = {}): VerifiedRequest => ({ complete: true,
  request: { request: "R1" as RequestRef, kind: "add", target: { kind: "photo_same_message" }, values: [], quantity: null, price: null, changeVerb: null, ...over } });

type Options = Readonly<Record<string, readonly string[]>>;
const made = (n: number, name: string, options: Options, shown = false) => {
  const rows = Object.entries(options).reduce<readonly Readonly<Record<string, string>>[]>(
    (all, [option, values]) => all.flatMap((row) => values.map((each) => ({ ...row, [option]: each }))), [{}]);
  const id = fixtureId(900 + n) as ProductId;
  return { productId: id, name, hidden: false, sellable: true, tags: [], shown, shownVariantId: null,
    identification: shown ? { method: "visual" as const, productId: id, confidence: 0.9 as never } : null,
    attributes: Object.entries(options).map(([option, values]) => ({ name: option, values })),
    variants: rows.map((variantAttributes, index) => ({ variantId: fixtureId(3000 + n * 40 + index) as VariantId, productName: name, variantAttributes,
      sku: null, unitPrice: { amount: 10, currency: "PEN" as const } })) };
};
type Made = ReturnType<typeof made>;
const about = (ref: string, product: Made, unmatched: readonly (readonly [string, string | null])[], mapped: readonly (readonly [string, string, string])[] = []): ProductResolution =>
  ({ request: ref as RequestRef, kind: "chosen", productId: product.productId, values: mapped.map(([attribute, option, words]) => ({ attribute, value: option, quote: say(words) })),
    unmatched: unmatched.map(([words, attribute]) => ({ ...say(words), attribute })) });

const noPhoto: CheckPhoto = { askedValues: [], sameModels: [], refs: new Map(), complete: true };
const snapshot = (products: readonly Made[], over: Partial<CheckSnapshot> = {}): CheckSnapshot => ({ additionsOnly: false, messageKind: "photo_product", language: "es", items: [], pendings: [], order: "open",
  photoJustSent: null, lastPhoto: { kind: "none" }, contextProducts: new Map(), products, photo: noPhoto, ...over });
const asked = (word: string, inPhoto: "no" | "unknown" = "no") => ({ attribute: "option", value: word, inPhoto });
const actionsOf = (checked: ReturnType<typeof checkRequests>) => checked.map(({ action }) => action);

const pendingOf = (product: Made, over: Partial<StoredChatPending> = {}): StoredChatPending => ({ id: fixtureId(801) as ChatPendingId, subject: { kind: "variant", productId: product.productId }, known: {},
  quantity: 1 as PositiveInteger, price: null, order: null, lastChangedAt: new Date("2026-01-01T00:00:00Z"), sourceMessageId: fixtureId(802) as ChatMessageId, requestId: fixtureId(801) as ChatPendingId,
  doubt: null, pointSince: new Date("2026-01-01T00:00:00Z"), acknowledgedAt: null, ...over }) as StoredChatPending;
const env: TransitionEnv = { now: new Date("2026-01-02T00:00:00Z"), maxItemQuantity: 100, newPendingId: () => fixtureId(899) as ChatPendingId,
  sourceMessageId: fixtureId(803) as ChatMessageId, existingQuantity: () => 0 };
const lineOf = (product: Made, index = 0) => {
  const variant = product.variants[index]!;
  return { ref: "I1" as ItemRef, variantId: variant.variantId, productId: product.productId, productName: product.name, variantAttributes: variant.variantAttributes, quantity: 1, unitPrice: variant.unitPrice };
};

const shirt = made(1, "Polo básico", { Color: ["Negro", "Rojo"], Talla: ["M", "L"] }, true);
const answer = (product: Made, set: ChatPendings, values: readonly AttributeChoice[], over: Partial<AdvanceRequest> = {}) => advancePending(set, { pendingId: fixtureId(801) as ChatPendingId,
  mode: "assign", product, productId: product.productId, identification: { method: "text", productId: product.productId, confidence: null }, values, quantity: null, price: null, ...over }, env);
const held = (refused: readonly [string, ...string[]], known: Record<string, string> = {}): ChatPendings => ({ pendings: [pendingOf(shirt, { refusedOptions: refused, known })], readyRemembered: false });

describe("a value of the caption that no product sells", () => {
  test("a value the product does not have offers the values of that option, also when it has others", () => {
    const state = snapshot([shirt], { photo: { ...noPhoto, askedValues: [asked("blanco"), asked("M", "unknown")] } });
    const [checked] = checkRequests([request({ values: [value("blanco"), value("M")] })], [about("V1", shirt, [["blanco", "Color"]]), about("V2", shirt, [], [["Talla", "M", "M"]])], state);

    expect(checked!.action).toMatchObject({ kind: "draft_pending", draft: { subject: { kind: "variant", productId: shirt.productId }, known: { Talla: "M" }, problem: "variant_not_available",
      refusedOptions: ["Color"], offered: { attribute: "Color", values: ["Negro", "Rojo"] } } });
    expect(checked!.asks).toEqual({ language: "es", kind: "variant_unavailable", product: "Polo básico", asked: "blanco", attribute: "Color", values: ["Negro", "Rojo"] });
  });

  test("a value no product has offers the products of the same model, or the only one", () => {
    const black = made(2, "Polo negro", {}, true);
    const red = made(3, "Polo rojo", {});
    const photo = (sameModels: CheckPhoto["sameModels"]) => snapshot([black, red], { photo: { ...noPhoto, askedValues: [asked("blanco")], sameModels } });
    const run = (state: CheckSnapshot) => checkRequests([request({ values: [value("blanco")] })], [about("V1", black, [["blanco", null]])], state)[0]!;

    const both = run(photo([{ productId: red.productId, confidence: 0.9, shows: [] }]));
    expect(both.action).toMatchObject({ kind: "draft_pending", draft: { subject: { kind: "product", candidates: [black.productId, red.productId] }, problem: "asked_variant_not_found", refusedOptions: [null] } });
    expect(both.asks).toEqual({ language: "es", kind: "which_product", products: ["Polo negro", "Polo rojo"] });

    const alone = run(photo([]));
    expect(alone.action).toMatchObject({ kind: "draft_pending", draft: { subject: { kind: "product", candidates: [black.productId] } } });
    expect(alone.asks).toEqual({ language: "es", kind: "want_product", product: "Polo negro" });
  });

  test("a value of another option never completes a pending with a refused one, in both directions", () => {
    const colour = answer(shirt, held(["Color"]), [{ name: "Talla", value: "M" }]);
    expect(colour.adds).toEqual([]);
    expect(colour.set.pendings[0]).toMatchObject({ known: { Talla: "M" }, refusedOptions: ["Color"] });

    const size = answer(shirt, held(["Talla"]), [{ name: "Color", value: "Negro" }]);
    expect(size.adds).toEqual([]);
    expect(size.set.pendings[0]).toMatchObject({ known: { Color: "Negro" }, refusedOptions: ["Talla"] });
  });

  test("two options refused in one message are both asked before adding", () => {
    const state = snapshot([shirt], { photo: { ...noPhoto, askedValues: [asked("blanco"), asked("XL")] } });
    const [checked] = checkRequests([request({ values: [value("blanco"), value("XL")] })], [about("V1", shirt, [["blanco", "Color"]]), about("V2", shirt, [["XL", "Talla"]])], state);
    expect(checked!.action).toMatchObject({ kind: "draft_pending", draft: { refusedOptions: ["Color", "Talla"] } });

    const first = answer(shirt, held(["Color", "Talla"]), [{ name: "Color", value: "Negro" }]);
    expect(first.adds).toEqual([]);
    expect(answer(shirt, first.set, [{ name: "Talla", value: "L" }]).adds).toMatchObject([{ item: { variantAttributes: { Color: "Negro", Talla: "L" } } }]);
  });

  test("naming an offered value completes the pending with the values it kept", () => {
    const step = answer(shirt, held(["Color"], { Talla: "M" }), [{ name: "Color", value: "Negro" }]);

    expect(step.adds).toMatchObject([{ item: { variantAttributes: { Color: "Negro", Talla: "M" } } }]);
    expect(step.set.pendings).toEqual([]);
  });
});

describe("a text after a photo", () => {
  const cap = made(4, "Gorra", { Color: ["Negro", "Rojo"] });
  const text = (over: Partial<CheckSnapshot>) => snapshot([cap], { messageKind: "text", ...over });
  const last = { kind: "product", productId: cap.productId, added: true } as const;
  const onLastPhoto = (words: string, over: Partial<ExtractedRequest> = {}) =>
    request({ kind: "add", target: { kind: "context", basis: "last_photo", ref: "M1" as never }, values: [value(words)], ...over });

  test("a value after a photo that gave no product changes no line and notifies", () => {
    const state = text({ items: [lineOf(cap)], lastPhoto: { kind: "not_identified" }, previousWasPhoto: true });
    const requests = [onLastPhoto("M"), request({ request: "R2" as RequestRef, kind: "change_variant", target: { kind: "item", ref: "I1" as ItemRef, named: null }, values: [value("rojo")] })];

    const checked = checkRequests(requests, [], state);

    expect(actionsOf(checked)).toEqual([{ kind: "report", outcome: { kind: "variant_only" } }]);
    expect(checked[0]!.absorbed).toEqual(["R2"]);
  });

  test("a value after a receipt follows the rules without a photo", () => {
    const state = text({ items: [lineOf(cap)], lastPhoto: { kind: "none" }, previousWasPhoto: true });
    const change = request({ kind: "change_variant", target: { kind: "item", ref: "I1" as ItemRef, named: null }, values: [value("rojo")], changeVerb: say("cambia") });

    expect(actionsOf(checkRequests([change], [], state))).toMatchObject([{ kind: "change_variant" }]);
  });

  test("a later value of an option the photo's product does not have changes nothing and asks nothing", () => {
    const state = text({ items: [lineOf(cap)], lastPhoto: last, pendings: [{ ref: "Q1" as PendingRef, pending: pendingOf(cap) }] });
    const [checked] = checkRequests([onLastPhoto("M")], [about("R1", cap, [["M", null]])], state);

    expect(checked!.action).toEqual({ kind: "refuse_value", pendingId: fixtureId(801), options: [null], outcome: { kind: "reader_doubt", orderId: null } });
    expect(checked!.urgent).toEqual({ problem: "reader_doubt", question: null });
  });

  test("a later value its option does not have reports today's variant not available", () => {
    const state = text({ lastPhoto: last });
    const [checked] = checkRequests([onLastPhoto("azul")], [about("R1", cap, [["azul", "Color"]])], state);

    expect(checked!.action).toMatchObject({ kind: "refuse_value", pendingId: null, options: ["Color"], outcome: { kind: "variant_not_available", productId: cap.productId } });
    expect(checked!.urgent?.question).toMatchObject({ kind: "variant_unavailable", asked: "azul", attribute: "Color" });
  });

  test("a request about an earlier photo does not add its product twice", () => {
    const refs = new Map([["P1" as ProductRef, { productId: cap.productId, current: false }]]);
    const state = text({ items: [lineOf(cap)], photo: { ...noPhoto, refs } });
    const again = request({ target: { kind: "product", ref: "P1" as ProductRef } });

    expect(actionsOf(checkRequests([again], [], state))).toEqual([{ kind: "report", outcome: { kind: "no_intent" } }]);
    const counted = request({ target: { kind: "product", ref: "P1" as ProductRef }, quantity: { value: 1, mode: "add", quote: say("otra") } });
    expect(actionsOf(checkRequests([counted], [], state))).not.toContainEqual({ kind: "report", outcome: { kind: "no_intent" } });
  });
});
