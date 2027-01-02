import { describe, expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { takeFacts, type TakeFactsDependencies } from "@core/src/features/automatic-replies/application/taking/take-facts";
import type { OrderTaking } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import type { TakingMessage } from "@core/src/features/automatic-replies/domain/taking/plan-taking";
import type { TakingContent } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import { emptyTakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import type { ReplyOrdersState, ReplyPendingState } from "@core/src/features/orders/domain/reply-state";

const startedAt = new Date("2027-01-04T10:00:00Z");
const now = new Date("2027-01-04T12:00:00Z");
const money = (amount: number) => ({ amount, currency: "PEN" as const });

const taking = { id: "taking", chatId: "chat", contactId: "contact", orderId: "order", handoverMessageId: "handover", handedOverAt: startedAt, startedAt,
  data: emptyTakenData, savedDay: null, returnedAt: null, finishedAt: null, captureWithoutOrderAt: null, missingNotifiedAt: null, dueAt: null } as unknown as OrderTaking;

const product = (id: string) => [id, { productId: id, name: id, options: [], variants: [{ variantId: `${id}-v`, attributes: {}, stock: 5 }] }] as const;
const doubtful = (id: string, ...candidates: string[]) =>
  ({ id, subject: { kind: "product", candidates }, known: {}, quantity: 1, refused: false }) as unknown as ReplyPendingState;
const pendings = [doubtful("first", "Polo", "Gorra"), doubtful("second", "Medias", "Bolso")];
const asking = (pendingId: string) => ({ id: "asking", purpose: "data", state: "sent", options: null, sendStartedAt: now, settledAt: now,
  content: { question: { kind: "which_product", pendingId, products: [] }, total: null, missing: [], stillMissing: [] } as unknown as TakingContent }) as TakingMessage;
const rejected = (reportedAt: Date) => ({ status: "rejected", data: { report: { reportedAt } } });

function facts({ waiting = [] as readonly ReplyPendingState[], messages = [] as readonly TakingMessage[], payments = [] as readonly unknown[],
  language = null as string | null, spoken = null as Readonly<{ language: "es" | "pt"; otherLanguage: boolean }> | null } = {}) {
  const orders: ReplyOrdersState = { outcomes: new Map(), order: null, pendings: waiting, unrecognized: 0, link: null, countryLanguage: "es", variants: new Map(),
    products: new Map(["Polo", "Gorra", "Medias", "Bolso"].map(product)) as never };
  const deps = {
    capabilities: {
      readTakenOrder: async () => ok({ order: { delivery: null, discounts: null, itemsTotal: money(35), total: money(35), items: [], payments, cancelled: false,
        buyer: { name: "Ana" }, buyerContact: null }, payment: { status: "unpaid", paidAmount: money(0) } }),
      offeredDelivery: async () => ok({ country: "PE", locations: null, coverage: { home: null, agency: null }, pickupPoint: null }),
      paymentMethods: async () => ok([]),
    },
    readReplyState: async () => ok(orders),
    findLastTurn: async () => ok(null),
    findLastBuyerMessage: async () => ok({ at: now, sentAt: now }),
    findLastBuyerLanguage: async () => ok(spoken),
    findTakingMessages: async () => ok(messages),
    clock: () => now,
  } as unknown as TakeFactsDependencies;
  const given = { ...taking, data: { ...emptyTakenData, language: language as "pt" | null } };
  return takeFacts("company" as CompanyId, given, false, deps, new Map()).then((read) => {
    if (!read.success) throw new Error(read.error.message);
    return read.data.state;
  });
}

describe("the products of a taking", () => {
  test("only the first doubtful product is asked and the other holds nothing", async () => {
    const state = await facts({ waiting: pendings });
    expect(state.draft.question).toMatchObject({ kind: "which_product", pendingId: "first" });
    expect(state.draft.stillMissing).toEqual([]);
  });

  test("the one already asked stays the one asked, and a second is never asked", async () => {
    expect((await facts({ waiting: pendings, messages: [asking("second")] })).draft.question).toMatchObject({ pendingId: "second" });
    const answered = await facts({ waiting: [pendings[1]!], messages: [asking("first")] });
    expect(answered.draft.question).toBeNull();
    expect(answered.draft.subtotal).toEqual(money(35));
  });
});

describe("the payment of a taking", () => {
  test("a rejected payment counts only when reported since the taking started", async () => {
    expect((await facts({ payments: [rejected(new Date(startedAt.getTime() - 1))] })).captured).toBe(false);
    expect((await facts({ payments: [rejected(now)] })).captured).toBe(true);
  });
});

describe("the language of a taking", () => {
  test("the last read wins over the handover's, and the handover's over the country's", async () => {
    expect((await facts()).draft.language).toBe("es");
    expect((await facts({ language: "pt" })).draft.language).toBe("pt");
    expect((await facts({ language: "pt", spoken: { language: "es", otherLanguage: false } })).draft.language).toBe("es");
  });
});

/** The delivery the order already has, by the option "one". */
const homeByOne = { method: "home", recipient: { name: "Ana", phone: "+51987654321", identity: { kind: "absent" } }, pricing: { optionId: "one", deliveryPayment: "prepaid", extraFee: null },
  destination: { districtCode: "040103", district: "CAYMA", address: "Av. Cayma 412", instructions: null } };

/** What is saved of a taking whose buyer touched the row "two", which now totals S/ 52.00. */
function touched({ listed = [50] as readonly (number | null)[], payments = [] as readonly unknown[], returned = false, data = {} } = {}) {
  const option = (optionId: string, orderTotal: number) =>
    ({ id: `rate-${optionId}`, optionId, name: optionId, price: money(8), deliveryPayment: "prepaid", extraFee: null, orderTotal: money(orderTotal) });
  const said = listed.map((total) => ({ id: "list", purpose: "total", state: "sent", sendStartedAt: now, settledAt: now, options: [{ optionId: "two", agencyId: null, total: total === null ? null : money(total) }],
    content: { question: null, total: null, subtotal: null, missing: ["delivery_option"], stillMissing: [], products: [] } as unknown as TakingContent }) as unknown as TakingMessage);
  const deps = {
    capabilities: {
      readTakenOrder: async () => ok({ order: { delivery: homeByOne, deliveryCost: money(8), deliveryCharge: money(8), discounts: null, itemsTotal: money(35), total: money(43), items: [], payments,
        cancelled: false, buyer: { name: "Ana", phone: "+51987654321" }, buyerContact: null }, payment: { status: "unpaid", paidAmount: money(0) } }),
      offeredDelivery: async () => ok({ country: "PE", locations: null, coverage: { home: {}, agency: null }, pickupPoint: null }),
      paymentMethods: async () => ok([]),
      quoteForChat: async () => ok({ freeDeliveryOfRate: new Map(), home: [option("one", 43), option("two", 52)], locations: { deliveryDistrict: () => ({ district: "CAYMA" }) } }),
    },
    readReplyState: async () => ok({ outcomes: new Map(), order: null, pendings: [], unrecognized: 0, link: null, countryLanguage: "es", variants: new Map(), products: new Map() }),
    findLastTurn: async () => ok(null),
    findLastBuyerMessage: async () => ok({ at: now, sentAt: now }),
    findLastBuyerLanguage: async () => ok(null),
    findTakingMessages: async () => ok(said),
    clock: () => now,
  } as unknown as TakeFactsDependencies;
  const given = { ...taking, returnedAt: returned ? now : null,
    data: { ...emptyTakenData, chosen: { optionId: "two", agencyId: null, replyId: "list" }, ...data } } as unknown as OrderTaking;
  return takeFacts("company" as CompanyId, given, false, deps, new Map()).then((read) => {
    if (!read.success) throw new Error(read.error.message);
    return read.data.save?.delivery ?? null;
  });
}
const reported = { status: "reported", data: { report: { reportedAt: now } } };
describe("a touched row whose price changed", () => {
  const atCurrentPrice = { selection: { method: "home" }, expectedPrice: money(8) };

  test("saves nothing while Yoyos can still say the new amount", async () => {
    expect(await touched()).toBeNull();
  });

  test("is saved at the current price after a capture, also when the newest list said no amounts", async () => {
    expect(await touched({ payments: [reported] })).toMatchObject(atCurrentPrice);
    expect(await touched({ payments: [reported], listed: [50, null] })).toMatchObject(atCurrentPrice);
  });

  test("is saved at the current price in a returned taking", async () => {
    expect(await touched({ returned: true })).toMatchObject(atCurrentPrice);
  });
});

describe("a way of receiving the store does not offer", () => {
  test("saves no delivery again", async () => {
    expect(await touched({ data: { chosen: null, method: "store" } })).toBeNull();
  });
});
