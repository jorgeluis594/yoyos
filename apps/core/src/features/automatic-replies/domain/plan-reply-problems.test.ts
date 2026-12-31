import { describe, expect, test } from "vitest";
import { planReply, type PlannedTurn, type ReplyState } from "@core/src/features/automatic-replies/domain/plan-reply";
import type { ReplyOrderLine, ReplyPendingState, ReplyProductState } from "@core/src/features/orders/domain/reply-state";
import type { ChatMessageOutcome, ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ReplyReading, UnavailableChoice } from "@core/src/features/orders/domain/reply-facts";
import { noticeOfDecision } from "@core/src/features/orders/domain/seller-notice";
import type { OrderId, PositiveInteger } from "@core/src/features/orders/domain/order";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

const orderId = "order-1" as OrderId;
const polo = "polo" as ProductId;
const cap = "cap" as ProductId;
const sock = "sock" as ProductId;
const visor = "visor" as ProductId;
const id = <T extends string>(value: string) => value as T;

const variant = (variantId: string, attributes: Record<string, string>, stock = 5) => ({ variantId: id<VariantId>(variantId), attributes, stock });
const sized = (productId: ProductId, name: string, stock = 5): ReplyProductState => ({ productId, name, options: [{ name: "Talla", values: ["S", "M"] }],
  variants: ["S", "M"].map((size) => variant(`${productId}-${size}`, { Talla: size }, stock)) });
const plain = (productId: ProductId, name: string): ReplyProductState => ({ productId, name, options: [], variants: [variant(`${productId}-1`, {})] });

const line = (variantId: string, productId: ProductId, stock = 5): ReplyOrderLine =>
  ({ variantId: id<VariantId>(variantId), productId, product: productId, values: [], quantity: 1, undeducted: 1, stock });
const pendingId = (value: string) => id<ChatPendingId>(value);
const waiting = (value: string, productId: ProductId, refused = false): ReplyPendingState =>
  ({ id: pendingId(value), subject: { kind: "variant", productId }, known: {}, quantity: 1, refused });
const doubtful: ReplyPendingState = { id: pendingId("p1"), subject: { kind: "product", candidates: [cap, visor] }, known: {}, quantity: 1, refused: false };

const reading = (unavailable: readonly UnavailableChoice[] = [], intent: ReplyReading["intent"] = "requests"): ReplyReading =>
  ({ facts: { language: "es", otherLanguage: false, alsoForSeller: false, complaint: false, waitsForSeller: false }, intent, payment: null, lowerPrice: false, unavailable });
const turn = (messageId: string, outcomes: ChatMessageOutcome[], over: ReplyReading = reading()): PlannedTurn =>
  ({ messageId: id<ChatMessageId>(messageId), outcomes: outcomes as unknown as PlannedTurn["outcomes"], reading: over, waitedForPause: false });

const added = (variantId: string, productId: ProductId): ChatMessageOutcome =>
  ({ kind: "added", variantId: id<VariantId>(variantId), quantity: 1 as PositiveInteger, identification: { method: "text", productId, confidence: null } });
const created = (value: string): ChatMessageOutcome => ({ kind: "pending_created", pendingId: pendingId(value) });
const completed = (value: string): ChatMessageOutcome => ({ kind: "pending_completed", pendingId: pendingId(value) });
const declined = (value: string): ChatMessageOutcome => ({ kind: "pending_ended", pendingId: pendingId(value), reason: "declined" });
const identified = (productId: ProductId) => ({ method: "text" as const, productId, confidence: null });
const sizeXL: UnavailableChoice = { kind: "value", productId: polo, attribute: "Talla", value: "XL" };
const red: UnavailableChoice = { kind: "value", productId: cap, attribute: "Color", value: "Roja" };

type Scene = Readonly<{ turns: PlannedTurn[]; pendings?: readonly ReplyPendingState[]; lines?: readonly ReplyOrderLine[]; unrecognized?: number;
  asked?: ReplyState["asked"]; products?: ReplyProductState[] }>;

function run(scene: Scene) {
  const products = scene.products ?? [sized(polo, "Polo"), plain(cap, "Gorra"), sized(sock, "Media"), plain(visor, "Visera")];
  const lines = [...scene.lines ?? []];
  const plan = planReply({ turns: scene.turns, order: lines.length ? { orderId, lines, total: { amount: 10, currency: "PEN" }, confirmed: false, standing: { kind: "none" } } : null,
    pendings: scene.pendings ?? [], unrecognized: scene.unrecognized ?? 0, products: new Map(products.map((entry) => [entry.productId, entry])),
    // As the real read does, the variants the outcomes name are known even when their line left the order.
    variants: new Map([line("cap-1", cap), ...lines].map((item) => [item.variantId, { productId: item.productId, product: item.product, values: [] }])),
    link: "https://link", countryLanguage: "es", asked: scene.asked ?? [], denied: [], lastLanguage: null });
  const content = plan.kind === "reply" ? plan.content : null;
  const notices = scene.turns.flatMap((message) => noticeOfDecision(message.outcomes, plan.notices.get(message.messageId)!) ?? []);
  return { content, notices, link: content?.complete != null };
}

/** The buyer never gets the total, and either Yoyos asks for or speaks of what remains, or the seller hears. */
function expectPending(result: ReturnType<typeof run>) {
  expect(result.link).toBe(false);
  const spoken = result.content !== null && (result.content.question !== null || result.content.unavailable.length > 0 || result.content.stillMissing.length > 0);
  expect(spoken || result.notices.length > 0).toBe(true);
}

const orders = [["with an order", [line("sock-S", sock)]], ["with no order", [] as ReplyOrderLine[]]] as const;
const otherDeclined = turn("m2", [declined("p9")]);

describe.each(orders)("a product still waiting, %s", (_, lines) => {
  const first = turn("m1", [created("p1"), { kind: "variant_missing", productId: polo, identification: identified(polo) }]);
  const refused = turn("m1", [created("p1"), { kind: "variant_not_available", productId: polo, identification: identified(polo) }], reading([sizeXL]));
  const stays = { pendings: [waiting("p1", polo)], lines: [...lines] };

  test.each([["missing size", first, stays], ["size that does not exist", refused, { ...stays, pendings: [waiting("p1", polo, true)] }]] as const)(
    "%s: stays through another decline, another unit, silence and the next run", (_name, message, scene) => {
      expectPending(run({ ...scene, turns: [message, otherDeclined] }));
      expectPending(run({ ...scene, turns: [message, turn("m2", [added("polo-M", polo)])], lines: [...lines, line("polo-M", polo)] }));
      expectPending(run({ ...scene, turns: [message] }));
      expectPending(run({ ...scene, turns: [otherDeclined] }));
    });

  test("the denial is still said when another unit was added", () => {
    const result = run({ pendings: [waiting("p1", polo, true)], lines: [...lines, line("polo-M", polo)], turns: [refused, turn("m2", [added("polo-M", polo)])] });
    expect(result.content?.unavailable).toMatchObject([sizeXL]);
  });

  test("declining it solves it", () => {
    const result = run({ lines: [...lines], turns: [refused, turn("m2", [declined("p1")])] });
    expect(result.notices).toEqual([]);
    expect(result.content?.unavailable ?? []).toEqual([]);
    expect(result.link).toBe(lines.length > 0);
  });

  test("answering it solves it", () => {
    const result = run({ lines: [...lines, line("polo-M", polo)], turns: [refused, turn("m2", [completed("p1"), added("polo-M", polo)])] });
    expect(result).toMatchObject({ link: true, notices: [], content: { unavailable: [] } });
  });
});

describe.each(orders)("a doubtful product, %s", (_, lines) => {
  const first = turn("m1", [created("p1"), { kind: "not_clear", productIds: [cap, visor], silent: false }]);
  const scene = { pendings: [doubtful], lines: [...lines] };

  test("stays through another decline, another unit, silence and the next run", () => {
    expectPending(run({ ...scene, turns: [first, otherDeclined] }));
    expectPending(run({ ...scene, turns: [first, turn("m2", [added("cap-1", cap)])], lines: [...lines, line("cap-1", cap)] }));
    expectPending(run({ ...scene, turns: [first] }));
    expectPending(run({ ...scene, turns: [otherDeclined] }));
  });

  test("declining or answering it solves it", () => {
    expect(run({ lines: [...lines], turns: [first, turn("m2", [declined("p1")])] }).notices).toEqual([]);
    expect(run({ lines: [...lines, line("cap-1", cap)], turns: [first, turn("m2", [completed("p1"), added("cap-1", cap)])] })).toMatchObject({ link: true, notices: [] });
  });
});

describe.each(orders)("a product without stock, %s", (_, lines) => {
  const products = [sized(polo, "Polo", 0), plain(cap, "Gorra"), sized(sock, "Media")];
  const first = turn("m1", [created("p1"), { kind: "variant_missing", productId: polo, identification: identified(polo) }]);
  const scene = { pendings: [waiting("p1", polo)], lines: [...lines], products };

  test("stays through another decline, another unit, silence and the next run", () => {
    expectPending(run({ ...scene, turns: [first, otherDeclined] }));
    expectPending(run({ ...scene, turns: [first, turn("m2", [added("cap-1", cap)])], lines: [...lines, line("cap-1", cap)] }));
    expectPending(run({ ...scene, turns: [first] }));
    expectPending(run({ ...scene, turns: [otherDeclined] }));
  });

  test("declining it solves it", () => {
    expect(run({ ...scene, pendings: [], turns: [first, turn("m2", [declined("p1")])] }).notices).toEqual([]);
  });
});

describe("a line of the order short of stock", () => {
  const short = line("cap-1", cap, 0);

  test("never gives the link while the line is there", () => {
    const other = line("sock-S", sock);
    const first = turn("m1", [added("cap-1", cap)]);
    expectPending(run({ lines: [short], turns: [first] }));
    expectPending(run({ lines: [short], turns: [first, otherDeclined] }));
    expectPending(run({ lines: [short, other], turns: [turn("m2", [added("sock-S", sock)])] }));
  });

  test("removing it solves it", () => {
    const result = run({ lines: [line("sock-S", sock)], turns: [turn("m1", [{ kind: "removed", variantId: id<VariantId>("cap-1"), namedItem: true }])] });
    expect(result).toMatchObject({ link: true, notices: [] });
  });
});

/** A change of a line that failed leaves no pending; only an order has lines. */
describe("a failed change of variant", () => {
  const capLine = line("cap-1", cap);
  const failed: ChatMessageOutcome = { kind: "variant_not_available", productId: cap, identification: null };
  const first = turn("m1", [failed], reading([red]));
  const afterPolo = turn("m1", [created("p1"), { kind: "variant_missing", productId: polo, identification: identified(polo) }, failed], reading([red]));
  const afterUpdate = turn("m1", [{ kind: "pending_updated", pendingId: pendingId("p1") }, failed], reading([red]));

  test.each([["alone", first], ["after a new pending", afterPolo], ["after an updated pending", afterUpdate]] as const)("%s: declining the other product keeps it", (_name, message) => {
    const result = run({ lines: [capLine], turns: [message, turn("m2", [declined("p1")])] });
    expectPending(result);
    expect(result.content?.unavailable).toMatchObject([red]);
  });

  test("another unit, silence and another pending answered keep it", () => {
    const more = run({ lines: [capLine, line("cap-2", cap)], turns: [first, turn("m2", [added("cap-2", cap)])] });
    expectPending(more);
    expect(more.content?.unavailable).toMatchObject([red]);
    expectPending(run({ lines: [capLine], turns: [first] }));
    expectPending(run({ lines: [capLine, line("cap-2", cap)], turns: [first, turn("m2", [completed("p1"), added("cap-2", cap)])] }));
  });

  test("a waiting product of the same kind does not swallow it", () => {
    const result = run({ lines: [capLine], pendings: [waiting("p1", sock)], turns: [turn("m1", [failed, created("p1")], reading([red]))] });
    expectPending(result);
    const missing = run({ lines: [capLine], pendings: [waiting("p1", cap)],
      turns: [turn("m1", [{ kind: "variant_missing", productId: cap, identification: null }])],
      products: [sized(cap, "Gorra")] });
    expect(missing.notices.length).toBeGreaterThan(0);
  });

  test("a waiting unit of the same product is still asked or told to the seller", () => {
    const result = run({ lines: [capLine], pendings: [waiting("p1", cap)], products: [sized(cap, "Gorra")],
      turns: [turn("m1", [created("p1"), { kind: "variant_missing", productId: cap, identification: identified(cap) }, failed], reading([red]))] });
    expect(result.content).toMatchObject({ question: { kind: "options", pendingId: "p1", product: "Gorra", options: [{ name: "Talla", values: ["S", "M"] }] },
      unavailable: [{ kind: "value", productId: cap, value: "Roja" }], complete: null });
    expect(result.link).toBe(false);
  });

  test("changing the variant or removing the line solves it", () => {
    const changed: ChatMessageOutcome = { kind: "variant_changed", fromVariantId: id<VariantId>("cap-1"), toVariantId: id<VariantId>("cap-2"), namedItem: true };
    expect(run({ lines: [line("cap-2", cap)], turns: [first, turn("m2", [changed])] })).toMatchObject({ link: true, notices: [], content: { unavailable: [] } });
    const removed: ChatMessageOutcome = { kind: "removed", variantId: id<VariantId>("cap-1"), namedItem: true };
    expect(run({ lines: [line("sock-S", sock)], turns: [first, turn("m2", [removed])] })).toMatchObject({ link: true, notices: [], content: { unavailable: [] } });
  });
});

describe("a value refused without a pending outcome", () => {
  const refusal = turn("m1", [{ kind: "variant_not_available", productId: polo, identification: identified(polo) }], reading([sizeXL]));

  test("is solved by answering that pending, not while one of the product waits", () => {
    const answer = turn("m2", [completed("p1"), added("polo-M", polo)]);
    expect(run({ lines: [line("polo-M", polo)], turns: [refusal, answer] })).toMatchObject({ link: true, notices: [], content: { unavailable: [] } });
    const still = run({ lines: [line("polo-M", polo)], pendings: [waiting("p2", polo, true)], turns: [refusal, answer] });
    expectPending(still);
    expect(still.content?.unavailable).toMatchObject([sizeXL]);
  });
});
