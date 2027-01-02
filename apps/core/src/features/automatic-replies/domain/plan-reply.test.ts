import { describe, expect, test } from "vitest";
import { effectOf, planReply, type PlannedTurn, type ReplyPlan, type ReplyState } from "@core/src/features/automatic-replies/domain/plan-reply";
import { chooseNoticeDecision } from "@core/src/features/automatic-replies/domain/choose-notice-decision";
import { fixedReplyText } from "@core/src/features/automatic-replies/presentation/reply-texts";
import type { PaymentStanding } from "@core/src/features/orders/domain/payment-standing";
import type { ReplyOrderLine, ReplyPendingState, ReplyProductState } from "@core/src/features/orders/domain/reply-state";
import { chatMessageOutcomesSchema, type ChatMessageOutcome, type ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { NoticeDecision } from "@core/src/features/orders/domain/notice-decision";
import type { ReplyReading, UnavailableChoice } from "@core/src/features/orders/domain/reply-facts";
import { noticeOfDecision } from "@core/src/features/orders/domain/seller-notice";
import type { OrderId, PositiveInteger } from "@core/src/features/orders/domain/order";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

const link = "https://kira.yoyos.lat/checkout/o1";
const orderId = "order-1" as OrderId;
const polo = "polo" as ProductId;
const cap = "cap" as ProductId;
const jacket = "jacket" as ProductId;
const juice = "juice" as ProductId;
const id = <T extends string>(value: string) => value as T;

const variant = (variantId: string, attributes: Record<string, string>, stock = 5) => ({ variantId: id<VariantId>(variantId), attributes, stock });
function product(productId: ProductId, name: string, options: ReplyProductState["options"], variants: ReplyProductState["variants"]): ReplyProductState {
  return { productId, name, options, variants };
}
const sizes = (stock: Record<string, number>) => product(polo, "Polo básico", [{ name: "Talla", values: Object.keys(stock) }],
  Object.entries(stock).map(([size, units]) => variant(`polo-${size}`, { Talla: size }, units)));
const basicPolo = sizes({ S: 5, M: 5, L: 5, XL: 0 });
const capProduct = product(cap, "Gorra trucker", [], [variant("cap-1", {})]);

const line = (variantId: string, productId: ProductId, name: string, values: string[], quantity: number, stock = 5, undeducted = quantity): ReplyOrderLine =>
  ({ variantId: id<VariantId>(variantId), productId, product: name, values, quantity, undeducted, stock });
const poloLine = (quantity = 1, stock = 5) => line("polo-M", polo, "Polo básico", ["Negro", "M"], quantity, stock);
const capLine = line("cap-1", cap, "Gorra trucker", ["Negra"], 1);

const orderOf = (lines: ReplyOrderLine[], total: number) => ({ orderId, lines, total: { amount: total, currency: "PEN" as const }, confirmed: false, standing: { kind: "none" } as const });
const pending = (pendingId: string, productId: ProductId, known: Record<string, string> = {}, quantity = 1): ReplyPendingState =>
  ({ id: id<ChatPendingId>(pendingId), subject: { kind: "variant", productId }, known, quantity, refused: false });

const facts = { language: "es" as const, otherLanguage: false, alsoForSeller: false, complaint: false, waitsForSeller: false };
const reading = (over: Partial<ReplyReading> = {}): ReplyReading => ({ facts, intent: "requests", payment: null, lowerPrice: false, unavailable: [], ...over });
const added = (variantId: string, productId: ProductId, quantity = 1): ChatMessageOutcome =>
  ({ kind: "added", variantId: id<VariantId>(variantId), quantity: quantity as PositiveInteger, identification: { method: "text", productId, confidence: null } });
const asksSize = (pendingId: string, productId = polo): ChatMessageOutcome[] => [
  { kind: "pending_created", pendingId: id<ChatPendingId>(pendingId) }, { kind: "variant_missing", productId, identification: null }];
const completed = (pendingId: string): ChatMessageOutcome => ({ kind: "pending_completed", pendingId: id<ChatPendingId>(pendingId) });
const noIntent: ChatMessageOutcome = { kind: "no_intent" };

function turn(outcomes: ChatMessageOutcome[], over: Partial<ReplyReading> = {}, messageId = "m1", waitedForPause = false): PlannedTurn {
  return { messageId: id<ChatMessageId>(messageId), outcomes: outcomes as unknown as PlannedTurn["outcomes"], reading: reading(over), waitedForPause };
}

function state(over: Partial<ReplyState>): ReplyState {
  const names = new Map<VariantId, { productId: ProductId; product: string; values: string[] }>(
    (over.order?.lines ?? []).map((item) => [item.variantId, { productId: item.productId, product: item.product, values: [...item.values] }]));
  return { turns: [], order: null, pendings: [], unrecognized: 0, products: new Map(), variants: names, link, countryLanguage: "es", asked: [], denied: [], lastLanguage: null, ...over };
}
const catalog = (...products: ReplyProductState[]) => new Map(products.map((entry) => [entry.productId, entry]));

const contentOf = (plan: ReplyPlan) => {
  if (plan.kind !== "reply") throw new Error("expected a reply");
  return plan.content;
};
/** What the push would say of each message: its notice, if any. */
const noticeOf = (plan: ReplyPlan, message: PlannedTurn) => noticeOfDecision(message.outcomes, plan.notices.get(message.messageId) as NoticeDecision);
const textOf = (plan: ReplyPlan) => fixedReplyText(contentOf(plan));

const sizeQuestion = { kind: "options" as const, pendingId: id<ChatPendingId>("p1"), quantity: 1, product: "Polo básico", known: {}, options: [{ name: "Talla", values: ["S", "M", "L"] }] };

test("two polos in M get their total and link, and the seller no notice", () => {
  const message = turn([added("polo-M", polo, 2)]);
  const plan = planReply(state({ turns: [message], order: orderOf([poloLine(2)], 70), products: catalog(basicPolo) }));
  expect(contentOf(plan).complete).toMatchObject({ total: { amount: 70, currency: "PEN" }, link });
  expect(textOf(plan)).toBe(`Tu pedido: 2 × Polo básico · Negro · M. Total: S/ 70.00. Revísalo y confírmalo aquí: ${link}`);
  expect(noticeOf(plan, message)).toBeNull();
});

test("an order with a doubtful change gets its link and stays to review", () => {
  // The doubt lives on the order's change, which the plan never reads nor settles.
  const message = turn([added("polo-M", polo, 2)]);
  const plan = planReply(state({ turns: [message], order: orderOf([poloLine(2)], 70), products: catalog(basicPolo) }));
  expect(contentOf(plan).complete?.link).toBe(link);
  expect(noticeOf(plan, message)).toBeNull();
});

test("a missing size is asked with the sizes in stock, and its answer gets the total and link", () => {
  const first = turn(asksSize("p1"));
  const asked = planReply(state({ turns: [first], pendings: [pending("p1", polo)], products: catalog(basicPolo) }));
  expect(contentOf(asked).question).toEqual(sizeQuestion);
  expect(textOf(asked)).toBe("Polo básico: ¿en qué talla? Hay S, M y L.");
  expect(noticeOf(asked, first)).toBeNull();

  const second = turn([completed("p1"), added("polo-M", polo)]);
  const done = planReply(state({ turns: [second], order: orderOf([poloLine()], 35), products: catalog(basicPolo), asked: [sizeQuestion] }));
  expect(contentOf(done).complete?.total.amount).toBe(35);
  expect(noticeOf(done, second)).toBeNull();
});

test("an answer that does not clarify gets no second question and one notice", () => {
  const base = { pendings: [pending("p1", polo)], products: catalog(basicPolo), asked: [sizeQuestion] };
  const other = turn([noIntent], { intent: "other" });
  const unclear = planReply(state({ ...base, turns: [other] }));
  expect(unclear.kind).toBe("none");
  expect(noticeOf(unclear, other)).toEqual({ kind: "needs_answer" });

  const again = turn([{ kind: "pending_updated", pendingId: id<ChatPendingId>("p1") }]);
  const repeated = planReply(state({ ...base, turns: [again] }));
  expect(repeated.kind).toBe("none");
  expect(noticeOf(repeated, again)).toEqual({ kind: "needs_answer" });
});

test("a product with flavors is asked by flavor, without size or color", () => {
  const drink = product(juice, "Jugo", [{ name: "Sabor", values: ["Fresa", "Vainilla"] }], [variant("j1", { Sabor: "Fresa" }), variant("j2", { Sabor: "Vainilla" })]);
  const plan = planReply(state({ turns: [turn(asksSize("p1", juice))], pendings: [pending("p1", juice)], products: catalog(drink) }));
  expect(textOf(plan)).toBe("Jugo: ¿en qué sabor? Hay Fresa y Vainilla.");
});

describe("values offered", () => {
  const colored = (entries: [string, string, number][]) => product(polo, "Polo básico", [{ name: "Talla", values: ["S", "M"] }, { name: "Color", values: ["Negro", "Rojo", "Blanco"] }],
    entries.map(([size, color, stock]) => variant(`${size}-${color}`, { Talla: size, Color: color }, stock)));

  test("only values in stock for what is known are offered, one option at a time when a combination lacks stock", () => {
    const black = colored([["S", "Negro", 3], ["M", "Blanco", 3], ["M", "Negro", 0]]);
    const known = planReply(state({ turns: [turn(asksSize("p1"))], pendings: [pending("p1", polo, { Color: "Negro" })], products: catalog(black) }));
    expect(contentOf(known).question).toMatchObject({ options: [{ name: "Talla", values: ["S"] }] });

    const missingCombination = colored([["S", "Negro", 3], ["S", "Rojo", 0], ["M", "Negro", 3], ["M", "Rojo", 3]]);
    const both = planReply(state({ turns: [turn(asksSize("p1"))], pendings: [pending("p1", polo)], products: catalog(missingCombination) }));
    expect(contentOf(both).question).toMatchObject({ options: [{ name: "Talla", values: ["S", "M"] }] });

    const complete = colored([["S", "Negro", 3], ["S", "Rojo", 3], ["M", "Negro", 3], ["M", "Rojo", 3]]);
    const once = planReply(state({ turns: [turn(asksSize("p1"))], pendings: [pending("p1", polo)], products: catalog(complete) }));
    expect(textOf(once)).toBe("Polo básico: ¿en qué talla y color? Talla: S y M. Color: Negro y Rojo.");
  });

  test("more than 20 values are not listed, and no value with stock gives no question and the stock notice", () => {
    const numbers = Array.from({ length: 21 }, (_, index) => String(index));
    const many = sizes(Object.fromEntries(numbers.map((value) => [value, 1])));
    const listed = planReply(state({ turns: [turn(asksSize("p1"))], pendings: [pending("p1", polo)], products: catalog(many) }));
    expect(contentOf(listed).question).toMatchObject({ options: [{ name: "Talla", values: [] }] });

    const message = turn(asksSize("p1"));
    const none = planReply(state({ turns: [message], pendings: [pending("p1", polo)], products: catalog(sizes({ S: 0, M: 0 })) }));
    expect(none.kind).toBe("none");
    expect(noticeOf(none, message)).toEqual({ kind: "without_stock", productId: polo });
  });

  test("an option without stock gives no question", () => {
    const sold = colored([["S", "Negro", 0]]);
    expect(planReply(state({ turns: [turn(asksSize("p1"))], pendings: [pending("p1", polo, { Color: "Negro" })], products: catalog(sold) })).kind).toBe("none");
  });
});

test("similar products are listed in the pending's order, and one alone is not listed", () => {
  const oversize = product(cap, "Polo oversize", [], [variant("o1", {})]);
  const doubtful: ReplyPendingState = { id: id<ChatPendingId>("p1"), subject: { kind: "product", candidates: [polo, cap] }, known: {}, quantity: 1, refused: false };
  const outcomes: ChatMessageOutcome[] = [{ kind: "pending_created", pendingId: doubtful.id }, { kind: "not_clear", productIds: [polo, cap], silent: false }];
  const message = turn(outcomes);
  const plan = planReply(state({ turns: [message], pendings: [doubtful], products: catalog(basicPolo, oversize) }));
  expect(textOf(plan)).toBe("¿Cuál de estos quieres? 1. Polo básico 2. Polo oversize");
  expect(noticeOf(plan, message)).toBeNull();
  expect(planReply(state({ turns: [message], pendings: [doubtful], products: catalog(basicPolo) })).kind).toBe("none");
});

test("a second doubtful product goes to the seller", () => {
  const message = turn([...asksSize("p1"), ...asksSize("p2", juice)]);
  const drink = product(juice, "Jugo", [{ name: "Sabor", values: ["Fresa"] }], [variant("j1", { Sabor: "Fresa" })]);
  const plan = planReply(state({ turns: [message], pendings: [pending("p1", polo), pending("p2", juice)], products: catalog(basicPolo, drink) }));
  expect(contentOf(plan).question?.pendingId).toBe("p1");
  expect(noticeOf(plan, message)).toEqual({ kind: "variant_missing", productId: juice, newOrderId: null });
});

test("a discount request, a complaint, a lower price and instructions get no reply and one notice each", () => {
  const order = orderOf([poloLine()], 35);
  const cases: PlannedTurn[] = [
    turn([{ kind: "request_not_allowed", orderId }]),
    turn([noIntent], { intent: "other", facts: { ...facts, complaint: true } }),
    turn([noIntent], { lowerPrice: true }),
    turn([{ kind: "request_not_allowed", orderId: null }], { intent: "other", facts: { ...facts, waitsForSeller: true } }),
  ];
  const kinds = cases.map((message) => {
    const plan = planReply(state({ turns: [message], order, products: catalog(basicPolo) }));
    expect(plan.kind).toBe("none");
    return noticeOf(plan, message)?.kind;
  });
  expect(kinds).toEqual(["not_applied", "needs_answer", "lower_price", "not_applied"]);
});

test("an order with a shipping question gets its link and one notice; with a complaint, no reply", () => {
  const order = orderOf([poloLine()], 35);
  const asking = turn([added("polo-M", polo)], { facts: { ...facts, alsoForSeller: true } });
  const plan = planReply(state({ turns: [asking], order, products: catalog(basicPolo) }));
  expect(contentOf(plan).complete?.total.amount).toBe(35);
  expect(noticeOf(plan, asking)).toEqual({ kind: "needs_answer" });

  const complaining = turn([added("polo-M", polo)], { facts: { ...facts, complaint: true } });
  const stopped = planReply(state({ turns: [complaining], order, products: catalog(basicPolo) }));
  expect(stopped.kind).toBe("none");
  expect(noticeOf(stopped, complaining)).toEqual({ kind: "needs_answer" });
});

test("thanks, a greeting, thinking about it and other matters are silent; a payment screenshot notifies and a selfie does not", () => {
  const silent: Partial<ReplyReading>[] = [{ intent: "thanks" }, { intent: "greeting" }, { intent: "other" }, { intent: "not_sales" },
    { facts: "no_text", intent: null, payment: "no" }];
  for (const over of silent) {
    const message = turn([noIntent], over);
    const plan = planReply(state({ turns: [message] }));
    expect([plan.kind, noticeOf(plan, message)]).toEqual(["none", null]);
  }
  const receipt = turn([noIntent], { facts: "no_text", intent: null, payment: "yes" });
  expect(noticeOf(planReply(state({ turns: [receipt] })), receipt)).toEqual({ kind: "payment_reported" });
});

test("a complete product with an earlier question unanswered is confirmed and names what is missing", () => {
  const message = turn([added("cap-1", cap)]);
  const plan = planReply(state({ turns: [message], order: orderOf([capLine], 20), pendings: [pending("p1", polo)], products: catalog(basicPolo, capProduct), asked: [sizeQuestion] }));
  expect(contentOf(plan).complete).toBeNull();
  expect(textOf(plan)).toBe("Agregamos 1 × Gorra trucker · Negra. Para terminar tu pedido falta: Polo básico (talla).");
  expect(noticeOf(plan, message)).toBeNull();
});

test("a buyer who writes in Portuguese gets the fixed text in Portuguese", () => {
  const message = turn(asksSize("p1"), { facts: { ...facts, language: "pt" } });
  const plan = planReply(state({ turns: [message], pendings: [pending("p1", polo)], products: catalog(basicPolo) }));
  expect(textOf(plan)).toBe("Polo básico: qual talla? Temos S, M e L.");

  const complete = planReply(state({ turns: [turn([added("polo-M", polo)], { facts: { ...facts, language: "pt" } })], order: orderOf([poloLine()], 35), products: catalog(basicPolo) }));
  expect(textOf(complete)).toBe(`Seu pedido: 1 × Polo básico · Negro · M. Total: S/ 35.00. Revise e confirme aqui: ${link}`);

  const english = planReply(state({ turns: [turn(asksSize("p1"), { facts: { ...facts, language: "pt", otherLanguage: true } })], pendings: [pending("p1", polo)], products: catalog(basicPolo) }));
  expect(contentOf(english).language).toBe("es");
});

test("an order that asks for the link gets it without a notice; with something missing the payment notice stays", () => {
  const payment: ChatMessageOutcome = { kind: "payment_requested", order: { kind: "open", orderId }, productIds: [], unnamed: 0 };
  const complete = turn([added("polo-M", polo), payment]);
  const plan = planReply(state({ turns: [complete], order: orderOf([poloLine()], 35), products: catalog(basicPolo) }));
  expect(contentOf(plan).complete?.link).toBe(link);
  expect(noticeOf(plan, complete)).toBeNull();

  const missing = turn([...asksSize("p1"), payment]);
  const asked = planReply(state({ turns: [missing], pendings: [pending("p1", polo)], products: catalog(basicPolo) }));
  expect(contentOf(asked).question).not.toBeNull();
  expect(noticeOf(asked, missing)).toMatchObject({ kind: "payment_request" });
});

test("an unrecognized photo leaves only the size question, and no link once it is answered", () => {
  const first = turn([{ kind: "not_identified", source: "photo", identification: null, silent: false }, ...asksSize("p1")]);
  const asked = planReply(state({ turns: [first], pendings: [pending("p1", polo)], unrecognized: 1, products: catalog(basicPolo) }));
  expect(contentOf(asked).question).toEqual(sizeQuestion);
  expect(noticeOf(asked, first)).toMatchObject({ kind: "not_identified" });

  const second = turn([completed("p1"), added("polo-M", polo)]);
  const done = planReply(state({ turns: [second], order: orderOf([poloLine()], 35), unrecognized: 1, products: catalog(basicPolo), asked: [sizeQuestion] }));
  expect(done.kind).toBe("none");
  expect(noticeOf(done, second)).toEqual({ kind: "needs_answer" });
});

test("an unanswered discount request stops its own message, and the whole group only after a pause", () => {
  const discount = turn([{ kind: "request_not_allowed", orderId }], {}, "m1");
  const cap1 = turn([added("cap-1", cap)], {}, "m2");
  const base = { order: orderOf([capLine], 20), products: catalog(capProduct) };
  expect(planReply(state({ ...base, turns: [discount, cap1] })).kind).toBe("reply");
  const paused = planReply(state({ ...base, turns: [{ ...discount, waitedForPause: true }, { ...cap1, waitedForPause: true }] }));
  expect(paused.kind).toBe("none");
});

test("a stopped message that did not wait for a pause leaves the others their reply", () => {
  const complaint = turn([noIntent], { intent: "other", facts: { ...facts, complaint: true } }, "m1");
  const order = turn([added("cap-1", cap)], {}, "m2");
  const plan = planReply(state({ turns: [complaint, order], order: orderOf([capLine], 20), products: catalog(capProduct) }));
  expect(contentOf(plan).complete).not.toBeNull();
  expect(noticeOf(plan, complaint)).toEqual({ kind: "needs_answer" });
  expect(noticeOf(plan, order)).toBeNull();
});

test("thinking about it notifies only while a question of Yoyos waits", () => {
  const message = turn([noIntent], { intent: "other" });
  expect(noticeOf(planReply(state({ turns: [message] })), message)).toBeNull();
  const waiting = planReply(state({ turns: [message], pendings: [pending("p1", polo)], asked: [sizeQuestion], products: catalog(basicPolo) }));
  expect(noticeOf(waiting, message)).toEqual({ kind: "needs_answer" });
});

test("a lower price stops its message, and the next answer gets the real total and link", () => {
  const cheap = turn(asksSize("p1"), { lowerPrice: true });
  const stopped = planReply(state({ turns: [cheap], pendings: [pending("p1", polo)], products: catalog(basicPolo) }));
  expect(stopped.kind).toBe("none");
  expect(noticeOf(stopped, cheap)).toMatchObject({ kind: "variant_missing", alsoWrote: true });

  const next = turn([completed("p1"), added("polo-M", polo)]);
  const plan = planReply(state({ turns: [next], order: orderOf([poloLine()], 35), products: catalog(basicPolo) }));
  expect(textOf(plan)).toContain("Total: S/ 35.00.");
});

test("a short product and a question give the stock notice, which says something else was written", () => {
  const message = turn([added("cap-1", cap)], { facts: { ...facts, alsoForSeller: true } });
  const plan = planReply(state({ turns: [message], order: orderOf([poloLine(2, 1), capLine], 90), products: catalog(basicPolo, capProduct) }));
  expect(plan.kind).toBe("none");
  expect(noticeOf(plan, message)).toEqual({ kind: "short_stock", orderId, productIds: [polo], more: 0, alsoWrote: true });
});

test("stock is judged over all the lines of a variant", () => {
  const message = turn([added("polo-M", polo)]);
  const twice = orderOf([poloLine(1, 1), poloLine(1, 1)], 70);
  expect(planReply(state({ turns: [message], order: twice, products: catalog(basicPolo) })).kind).toBe("none");
});

test("only undeducted units count as short", () => {
  const message = turn([added("cap-1", cap)]);
  // The polo is already taken from stock, which has none left.
  const taken = line("polo-M", polo, "Polo básico", ["Negro", "M"], 1, 0, 0);
  expect(planReply(state({ turns: [message], order: orderOf([taken, capLine], 60), products: catalog(basicPolo, capProduct) })).kind).toBe("reply");
  const short = planReply(state({ turns: [message], order: orderOf([taken, line("cap-1", cap, "Gorra trucker", ["Negra"], 1, 0)], 60), products: catalog(basicPolo, capProduct) }));
  expect(noticeOf(short, message)).toMatchObject({ kind: "short_stock", productIds: [cap] });
});

describe("the reply of an order with payments", () => {
  const pen = (amount: number) => ({ amount, currency: "PEN" as const });
  const message = turn([added("cap-1", cap)]);
  const replyOf = (confirmed: boolean, standing: PaymentStanding, total = 120) =>
    planReply(state({ turns: [message], order: { ...orderOf([capLine], total), confirmed, standing }, products: catalog(capProduct) }));
  const paid = (amount: number, balance: number): PaymentStanding => ({ kind: "confirmed", paid: pen(amount), balance: pen(balance) });

  test("the complete reply says what was paid and what is left, in es and pt", () => {
    const owing = contentOf(replyOf(true, paid(95, 25)));
    expect(fixedReplyText(owing)).toContain(`Total: S/ 120.00. Ya pagaste S/ 95.00, te falta S/ 25.00. Paga aquí: ${link}`);
    expect(fixedReplyText(owing, "pt")).toContain(`Total: S/ 120.00. Você já pagou S/ 95.00, faltam S/ 25.00. Pague aqui: ${link}`);
    const covered = contentOf(replyOf(true, paid(110, 0), 103));
    expect(fixedReplyText(covered)).toContain(`Total: S/ 103.00. Tu pedido ya está pagado. Míralo aquí: ${link}`);
    expect(fixedReplyText(covered, "pt")).toContain(`Total: S/ 103.00. Seu pedido já está pago. Veja aqui: ${link}`);
    expect(fixedReplyText(contentOf(replyOf(true, { kind: "none" })))).toContain(`Total: S/ 120.00. Paga aquí: ${link}`);
    expect(fixedReplyText(contentOf(replyOf(false, { kind: "none" })))).toContain(`Total: S/ 120.00. Revísalo y confírmalo aquí: ${link}`);
  });

  test("a receipt to review leaves only the total and the see link", () => {
    const content = contentOf(replyOf(true, { kind: "to_review" }));
    expect(content.complete).toMatchObject({ payment: null, linkPurpose: "see" });
    expect(fixedReplyText(content)).toContain(`Total: S/ 120.00. Míralo aquí: ${link}`);
  });
});

test("a photo that may be a payment screenshot notifies without stating a payment", () => {
  const message = turn([noIntent], { facts: "no_text", intent: null, payment: "unsure" });
  expect(noticeOf(planReply(state({ turns: [message] })), message)).toEqual({ kind: "needs_answer" });
});

test("the fixed text joins what was added, what does not exist and the question, in that order", () => {
  const jeans: UnavailableChoice = { kind: "value", productId: jacket, attribute: "Talla", value: "XL" };
  const message = turn([added("cap-1", cap), { kind: "variant_not_available", productId: jacket, identification: null }, ...asksSize("p1")], { unavailable: [jeans] });
  const coat = product(jacket, "Casaca jean", [{ name: "Talla", values: ["M"] }], [variant("c1", { Talla: "M" })]);
  const plan = planReply(state({ turns: [message], order: orderOf([capLine], 20), pendings: [pending("p1", polo)], products: catalog(basicPolo, coat, capProduct) }));
  expect(textOf(plan)).toBe("Agregamos 1 × Gorra trucker · Negra. Casaca jean no viene en XL. Polo básico: ¿en qué talla? Hay S, M y L.");
  expect(contentOf(plan).complete).toBeNull();
  expect(noticeOf(plan, message)).toBeNull();
});

test("a size no variant has is said not to exist without naming other sizes, and a missing combination denies only the combination", () => {
  const refused = { ...pending("p1", polo), refused: true };
  const outcomes: ChatMessageOutcome[] = [{ kind: "pending_created", pendingId: refused.id }, { kind: "variant_not_available", productId: polo, identification: null }];
  const size: UnavailableChoice = { kind: "value", productId: polo, attribute: "Talla", value: "XL" };
  const message = turn(outcomes, { unavailable: [size] });
  const plan = planReply(state({ turns: [message], pendings: [refused], products: catalog(basicPolo) }));
  expect(contentOf(plan).question).toBeNull();
  expect(textOf(plan)).toBe("Polo básico no viene en XL.");
  expect(noticeOf(plan, message)).toBeNull();

  const combination: UnavailableChoice = { kind: "combination", productId: polo, values: [{ attribute: "Color", value: "Blanco" }, { attribute: "Talla", value: "M" }] };
  const denied = planReply(state({ turns: [turn(outcomes, { unavailable: [combination] })], pendings: [refused], products: catalog(basicPolo) }));
  expect(textOf(denied)).toBe("Polo básico no viene en esta combinación: Blanco · M.");

  const again = planReply(state({ turns: [message], pendings: [refused], products: catalog(basicPolo), denied: [size] }));
  expect(again.kind).toBe("none");
  expect(noticeOf(again, message)).toMatchObject({ kind: "variant_not_available" });
});

test("a photo's model without the asked value is denied without a list", () => {
  const doubtful: ReplyPendingState = { id: id<ChatPendingId>("p1"), subject: { kind: "product", candidates: [polo, cap] }, known: {}, quantity: 1, refused: false };
  const message = turn([{ kind: "pending_created", pendingId: doubtful.id }, { kind: "asked_variant_not_found", productIds: [polo, cap] }],
    { unavailable: [{ kind: "photo_model", value: "blanco" }] });
  const plan = planReply(state({ turns: [message], pendings: [doubtful], products: catalog(basicPolo, capProduct) }));
  expect(textOf(plan)).toBe("No encontramos ese modelo en blanco.");
  expect(noticeOf(plan, message)).toBeNull();
});

test("a part of the order nobody resolved takes the link away", () => {
  const message = turn([added("polo-M", polo), { kind: "unclear_item", orderId, namedItem: false, namedProductId: null }]);
  const plan = planReply(state({ turns: [message], order: orderOf([poloLine()], 35), products: catalog(basicPolo) }));
  expect(plan.kind).toBe("none");
  expect(noticeOf(plan, message)).toMatchObject({ kind: "unclear_item" });

  const change = turn([{ kind: "variant_missing", productId: polo, identification: null }]);
  const stuck = planReply(state({ turns: [change], order: orderOf([poloLine()], 35), products: catalog(basicPolo) }));
  expect(stuck.kind).toBe("none");
  expect(noticeOf(stuck, change)).toMatchObject({ kind: "variant_missing" });
});

test("a message nobody can tell, told as a doubt of the delivery, takes the link away", () => {
  const delivery: ChatMessageOutcome = { kind: "delivery_doubt", orderId: "order-0" as OrderId, reason: "not_clear", told: true };
  const planAfter = (intent: ReplyReading["intent"]) => {
    const first = turn([delivery, noIntent], { intent }, "m1");
    const plan = planReply(state({ turns: [first, turn([added("cap-1", cap)], {}, "m2")], order: orderOf([capLine], 20), products: catalog(capProduct) }));
    return { plan, notice: noticeOf(plan, first) };
  };

  const unsure = planAfter("unsure");
  expect(unsure.plan.kind).toBe("none");
  expect(unsure.notice).toMatchObject({ kind: "delivery_unclear" });

  const thanks = planAfter("thanks");
  expect(contentOf(thanks.plan).complete?.link).toBe(link);
  expect(thanks.notice).toMatchObject({ kind: "delivery_unclear" });
});

test("changes are told by the units each variant has now", () => {
  const removed = { kind: "removed" as const, variantId: id<VariantId>("cap-1"), namedItem: true };
  const changed = { kind: "quantity_changed" as const, variantId: id<VariantId>("polo-M"), quantity: 3 as PositiveInteger, namedItem: true };
  const base = state({ turns: [turn([changed, removed])], order: orderOf([poloLine(3)], 105), pendings: [pending("p1", juice)], asked: [{ ...sizeQuestion }],
    products: catalog(basicPolo), variants: new Map([[id<VariantId>("polo-M"), { productId: polo, product: "Polo básico", values: ["M"] }],
      [id<VariantId>("cap-1"), { productId: cap, product: "Gorra trucker", values: ["Negra"] }]]) });
  expect(textOf(planReply(base))).toBe("Ahora tu pedido lleva 3 × Polo básico · M. Quitamos Gorra trucker · Negra.");
});

test("only units that were nothing but added are said as added", () => {
  const set = { kind: "quantity_changed" as const, variantId: id<VariantId>("polo-M"), quantity: 3 as PositiveInteger, namedItem: true };
  const changesAfter = (...turns: Parameters<typeof state>[0]["turns"] & object) =>
    contentOf(planReply(state({ turns, order: orderOf([poloLine(3)], 105), products: catalog(basicPolo) }))).changes;
  const first = added("polo-M", polo);
  expect(changesAfter(turn([first]), turn([set], {}, "m2"))).toMatchObject([{ kind: "changed", quantity: 3 }]);
  expect(changesAfter(turn([set]), turn([first], {}, "m2"))).toMatchObject([{ kind: "changed", quantity: 3 }]);
  expect(changesAfter(turn([first]), turn([added("polo-M", polo, 2)], {}, "m2"))).toMatchObject([{ kind: "added", quantity: 3 }]);
});

test("a change answered without the link tells the change and needs no notice", () => {
  const message = turn([added("cap-1", cap), { kind: "changed_after_link", orderId }]);
  const plan = planReply(state({ turns: [message], order: orderOf([capLine], 20), pendings: [pending("p1", polo)], asked: [sizeQuestion], products: catalog(basicPolo, capProduct) }));
  expect(noticeOf(plan, message)).toBeNull();
});

test("«listo» with nothing new keeps today's notice", () => {
  const message = turn([{ kind: "ready", orderId }]);
  const plan = planReply(state({ turns: [message], order: orderOf([poloLine()], 35), products: catalog(basicPolo) }));
  expect(plan.kind).toBe("none");
  expect(noticeOf(plan, message)).toEqual({ kind: "ready", orderId });
});

test("a message whose facts are missing gets no reply and one notice", () => {
  const message = turn([added("polo-M", polo)], { facts: "unavailable" });
  const plan = planReply(state({ turns: [message], order: orderOf([poloLine()], 35), products: catalog(basicPolo) }));
  expect(plan.kind).toBe("none");
  expect(noticeOf(plan, message)).toEqual({ kind: "needs_answer" });
});

test("every outcome kind has an effect on the plan", () => {
  const kinds = ["added", "removed", "quantity_lowered", "quantity_changed", "variant_changed", "mentioned_price_set", "ready", "only_item_kept", "order_closed", "no_intent", "not_sales",
    "variant_only", "unnamed_add", "image_with_request", "no_open_order", "not_identified", "not_clear", "variant_missing", "quantity_above_limit", "variant_not_available",
    "asked_variant_not_found", "unclear_item", "new_order_after_closed", "pending_created", "pending_updated", "pending_completed", "pending_split", "pending_ended", "reader_doubt",
    "request_not_allowed", "invalid_action", "product_not_available", "variant_for_several_pendings", "ready_with_pendings", "caption_not_applied", "payment_requested",
    "changed_after_link", "questions", "failed"] as const;
  expect(new Set(kinds).size).toBe(chatMessageOutcomesSchema ? kinds.length : 0);
  for (const kind of kinds) expect(effectOf({ kind } as ChatMessageOutcome), kind).toBeDefined();
  expect(effectOf({ kind: "pending_ended", pendingId: id<ChatPendingId>("p1"), reason: "expired" })).toBe("none");
  expect(effectOf({ kind: "pending_ended", pendingId: id<ChatPendingId>("p1"), reason: "declined" })).toBe("reply");
});

test("one notice is chosen by precedence", () => {
  const outcomes = [{ kind: "failed", errorCode: "INVALID_ORDER" }] as const;
  const all = { outcomes, positions: [0], stock: { kind: "without_stock" as const, productId: polo }, lowerPrice: true, paymentReported: true, needsAnswer: true, unanswered: true };
  expect(chooseNoticeDecision(all)).toEqual({ kind: "reply", notice: all.stock, alsoWrote: true });
  expect(chooseNoticeDecision({ ...all, stock: null })).toEqual({ kind: "outcomes", positions: [0], others: [{ kind: "lower_price" }, { kind: "payment_reported" }, { kind: "needs_answer" }] });
  expect(chooseNoticeDecision({ ...all, stock: null, positions: [] })).toEqual({ kind: "reply", notice: { kind: "lower_price" }, alsoWrote: true });
  expect(chooseNoticeDecision({ ...all, stock: null, positions: [], lowerPrice: false })).toEqual({ kind: "reply", notice: { kind: "payment_reported" }, alsoWrote: true });
  expect(chooseNoticeDecision({ ...all, stock: null, positions: [], lowerPrice: false, paymentReported: false })).toEqual({ kind: "reply", notice: { kind: "needs_answer" }, alsoWrote: false });
  expect(chooseNoticeDecision({ ...all, stock: null, positions: [], lowerPrice: false, paymentReported: false, needsAnswer: false, unanswered: false })).toEqual({ kind: "none" });
});

describe("a problem a later covered message solved", () => {
  const order = orderOf([poloLine()], 35);
  const answered = [completed("p1"), added("polo-M", polo)];

  test("a missing size answered in the same run leaves the total and link and no notice", () => {
    const [first, second] = [turn(asksSize("p1"), {}, "m1"), turn(answered, {}, "m2")];
    const plan = planReply(state({ turns: [first, second], order, products: catalog(basicPolo) }));
    expect(contentOf(plan).complete?.link).toBe(link);
    expect([noticeOf(plan, first), noticeOf(plan, second)]).toEqual([null, null]);
  });

  test("a size that does not exist, followed by one that does, is not denied", () => {
    const size: UnavailableChoice = { kind: "value", productId: polo, attribute: "Talla", value: "XL" };
    const first = turn([{ kind: "pending_created", pendingId: id<ChatPendingId>("p1") }, { kind: "variant_not_available", productId: polo, identification: null }], { unavailable: [size] }, "m1");
    const plan = planReply(state({ turns: [first, turn(answered, {}, "m2")], order, products: catalog(basicPolo) }));
    expect(contentOf(plan)).toMatchObject({ unavailable: [], complete: { link } });
    expect(noticeOf(plan, first)).toBeNull();
  });

  test("declining the pending solves it", () => {
    const declined = turn([{ kind: "pending_ended", pendingId: id<ChatPendingId>("p1"), reason: "declined" }], {}, "m2");
    const first = turn(asksSize("p1"), {}, "m1");
    const plan = planReply(state({ turns: [first, declined], order: orderOf([capLine], 20), products: catalog(basicPolo, capProduct) }));
    expect(contentOf(plan).complete?.link).toBe(link);
    expect(noticeOf(plan, first)).toBeNull();
  });

  test("short stock is still found after it", () => {
    const second = turn(answered, {}, "m2");
    const plan = planReply(state({ turns: [turn(asksSize("p1"), {}, "m1"), second], order: orderOf([poloLine(2, 1)], 70), products: catalog(basicPolo) }));
    expect(plan.kind).toBe("none");
    expect(noticeOf(plan, second)).toMatchObject({ kind: "short_stock" });
  });
});

test("a question is repeated when what is known changes, not when only the stock does", () => {
  const colors = product(polo, "Polo básico", [{ name: "Color", values: ["Negro", "Blanco"] }, { name: "Talla", values: ["S", "M"] }],
    ["Negro", "Blanco"].flatMap((color) => ["S", "M"].map((size) => variant(`polo-${color}-${size}`, { Color: color, Talla: size }, 5))));
  const askedWith = (color: string, values: readonly string[]) => ({ ...sizeQuestion, known: { Color: color }, options: [{ name: "Talla", values }] });
  const question = (color: string, asked: ReturnType<typeof askedWith>) => {
    const plan = planReply(state({ turns: [turn(asksSize("p1"))], pendings: [pending("p1", polo, { Color: color })], products: catalog(colors), asked: [asked] }));
    return plan.kind === "reply" ? plan.content.question : null;
  };
  expect(question("Blanco", askedWith("Negro", ["S", "M"]))).toMatchObject({ known: { Color: "Blanco" } });
  expect(question("Negro", askedWith("Negro", ["S", "M", "L"]))).toBeNull();
  // Only the last question of the pending counts: Negro, then Blanco, then Negro again is asked.
  const back = planReply(state({ turns: [turn(asksSize("p1"))], pendings: [pending("p1", polo, { Color: "Negro" })], products: catalog(colors),
    asked: [askedWith("Negro", ["S", "M"]), askedWith("Blanco", ["S", "M"])] }));
  expect(contentOf(back).question).toMatchObject({ known: { Color: "Negro" } });
});

describe("a doubtful product that still waits", () => {
  const classic = id<ProductId>("classic");
  const visor = id<ProductId>("visor");
  const oneSize = (productId: ProductId, name: string) => product(productId, name, [], [variant(`${productId}-1`, {}, 5)]);
  const products = catalog(capProduct, oneSize(classic, "Gorra clásica"), oneSize(visor, "Visera"), basicPolo);
  const doubtful = (...candidates: ProductId[]): ReplyPendingState =>
    ({ id: id<ChatPendingId>("p2"), subject: { kind: "product", candidates: candidates as [ProductId, ProductId] }, known: {}, quantity: 1, refused: false });
  const listed = { kind: "which_product" as const, pendingId: id<ChatPendingId>("p2"), products: [{ productId: cap, name: "Gorra trucker" }, { productId: classic, name: "Gorra clásica" }] };
  const message = turn([added("polo-M", polo)]);
  const plan = (pendings: readonly ReplyPendingState[], asked: Parameters<typeof state>[0]["asked"], language: "es" | "pt" = "es", known = products) =>
    planReply(state({ turns: [turn([added("polo-M", polo)], { facts: { ...facts, language } })], order: orderOf([poloLine()], 35), pendings, asked, products: known }));
  const missing = (result: ReplyPlan) => textOf(result)?.split(". ").slice(1).join(". ");

  test("it is named when its list was already sent", () => {
    const named = plan([doubtful(cap, classic)], [listed]);
    expect(missing(named)).toBe("Para terminar tu pedido falta: Gorra trucker o Gorra clásica (cuál).");
    expect(noticeOf(named, message)).toBeNull();
    expect(missing(plan([doubtful(cap, classic)], [listed], "pt"))).toBe("Para terminar seu pedido falta: Gorra trucker ou Gorra clásica (qual).");
  });

  test("three names and several products", () => {
    const size = { ...sizeQuestion, pendingId: id<ChatPendingId>("p1") };
    expect(missing(plan([pending("p1", polo), doubtful(cap, classic, visor)], [size, listed])))
      .toBe("Para terminar tu pedido falta: Polo básico (talla); Gorra trucker, Gorra clásica o Visera (cuál).");
  });

  test("«u» before a name that sounds with an o", () => {
    const known = catalog(capProduct, oneSize(classic, "Oversize"), basicPolo);
    expect(missing(plan([doubtful(cap, classic)], [listed], "es", known))).toBe("Para terminar tu pedido falta: Gorra trucker u Oversize (cuál).");
    expect(missing(plan([doubtful(cap, classic)], [listed], "pt", known))).toBe("Para terminar seu pedido falta: Gorra trucker ou Oversize (qual).");
    // «Hoodie» sounds with a j, so it takes «o»; «Hombre» takes «u».
    for (const [name, joined] of [["Hoodie", "o Hoodie"], ["Hombre", "u Hombre"]] as const) {
      expect(missing(plan([doubtful(cap, classic)], [listed], "es", catalog(capProduct, oneSize(classic, name), basicPolo)))).toBe(`Para terminar tu pedido falta: Gorra trucker ${joined} (cuál).`);
    }
  });

  test("never asked, or with one candidate left on sale, it is not named and the seller hears", () => {
    for (const result of [plan([doubtful(cap, classic)], []), plan([doubtful(cap, classic)], [listed], "es", catalog(capProduct, basicPolo))]) {
      expect(contentOf(result).stillMissing).toEqual([]);
      expect(noticeOf(result, message)).not.toBeNull();
    }
  });
});

describe("declining a pending product", () => {
  const declined: ChatMessageOutcome = { kind: "pending_ended", pendingId: id<ChatPendingId>("p1"), reason: "declined" };
  const asked = [sizeQuestion];

  test("with no order there is no reply and no notice, also when its question waited", () => {
    const message = turn([declined]);
    const plan = planReply(state({ turns: [message], asked, products: catalog(basicPolo) }));
    expect(plan.kind).toBe("none");
    expect(noticeOf(plan, message)).toBeNull();
  });

  test("another matter in the same message still notifies", () => {
    const message = turn([declined], { facts: { ...facts, alsoForSeller: true } });
    expect(noticeOf(planReply(state({ turns: [message], asked, products: catalog(basicPolo) })), message)).toEqual({ kind: "needs_answer" });
  });

  test("completing an order gets the link, or the stock notice", () => {
    const message = turn([declined, { kind: "ready", orderId }]);
    const complete = (stock: number) => planReply(state({ turns: [message], order: orderOf([{ ...poloLine(), stock }], 35), asked, products: catalog(basicPolo) }));
    expect(contentOf(complete(5)).complete?.link).toBe(link);
    expect(noticeOf(complete(0), message)).toMatchObject({ kind: "short_stock" });
  });

  test.each(["only_item_kept", "order_closed", "no_open_order"] as const)("%s keeps today's notice", (kind) => {
    const message = turn([declined, kind === "no_open_order" ? { kind } : { kind, orderId }]);
    const plan = planReply(state({ turns: [message], asked, products: catalog(basicPolo) }));
    expect(noticeOf(plan, message)).not.toBeNull();
  });
});
