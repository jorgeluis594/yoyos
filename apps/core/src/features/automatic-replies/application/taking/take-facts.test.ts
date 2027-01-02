import { describe, expect, test } from "vitest";
import { ok } from "@shared/functional";
import { locationsFor } from "@shared/countries/locations";
import type { CompanyId } from "@shared/identity";
import { takeFacts, type TakeFactsDependencies } from "@core/src/features/automatic-replies/application/taking/take-facts";
import type { OrderTaking } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import { planTaking, type TakingMessage } from "@core/src/features/automatic-replies/domain/taking/plan-taking";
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
        buyer: { name: "Ana" }, buyerContact: null }, payment: { status: "unpaid", paidAmount: money(0) }, stock: { kind: "ready" } }),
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

const everywhere = { departmentCodes: locationsFor("PE")!.departments.map(({ code }) => code), provinceCodes: [], districtCodes: [] };
type Saved = Readonly<{ paid?: boolean; buyerAt?: Date; delivery?: unknown; data: object; said?: readonly unknown[]; quote: object; payments?: readonly unknown[]; returned?: boolean; partly?: boolean }>;

/** The facts of a taking of an order, from what the buyer gave, what the messages said and what the store offers now. */
function factsOf({ delivery = null, data, said = [], quote, payments = [], returned = false, paid = false, partly = false, buyerAt = now }: Saved) {
  const deps = {
    capabilities: {
      readTakenOrder: async () => ok({ order: { delivery, deliveryCost: money(8), deliveryCharge: money(8), discounts: null, itemsTotal: money(35), total: money(43), items: [], payments,
        cancelled: false, buyer: { name: "Ana", phone: "+51987654321" }, buyerContact: null }, payment: { status: paid ? "paid" : "unpaid", paidAmount: money(paid ? 46 : partly ? 20 : 0) }, stock: { kind: "ready" } }),
      offeredDelivery: async () => ok({ country: "PE", locations: locationsFor("PE"), coverage: { home: everywhere, agency: everywhere }, pickupPoint: null }),
      paymentMethods: async () => ok([]),
      quoteForChat: async () => ok(quote),
    },
    readReplyState: async () => ok({ outcomes: new Map(), order: null, pendings: [], unrecognized: 0, link: null, countryLanguage: "es", variants: new Map(), products: new Map() }),
    findLastTurn: async () => ok(null),
    findLastBuyerMessage: async () => ok({ at: buyerAt, sentAt: buyerAt }),
    findLastBuyerLanguage: async () => ok(null),
    findTakingMessages: async () => ok(said),
    clock: () => now,
  } as unknown as TakeFactsDependencies;
  const given = { ...taking, returnedAt: returned ? now : null, data: { ...emptyTakenData, ...data } } as unknown as OrderTaking;
  return takeFacts("company" as CompanyId, given, false, deps, new Map()).then((read) => {
    if (!read.success) throw new Error(read.error.message);
    return read.data;
  });
}

/** What is saved of it, and the delivery datum that cannot be. */
const savedOf = (given: Saved) => factsOf(given).then(({ save, state }) => ({ delivery: save?.delivery ?? null, gone: state.notSaved?.datum ?? null }));

const addresses: Readonly<Record<string, string>> = { "Shalom Plaza": "Av. Ejército 100", "Shalom Sur": "Av. Puente Norte 120" };
const addressOf = (agency: string) => addresses[agency] ?? "Calle Lima 1";
const cayma = { deliveryDistrict: () => ({ district: "CAYMA", province: "AREQUIPA", department: "AREQUIPA" }) };
const message = (id: string, content: object, options: unknown = null) => ({ id, purpose: "total", state: "sent", sendStartedAt: now, settledAt: now, options,
  content: { question: null, total: null, subtotal: null, missing: [], stillMissing: [], products: [], list: null, quoted: [], ...content } as unknown as TakingContent }) as unknown as TakingMessage;

/** What is saved of a taking whose buyer touched the row "two", which now totals S/ 52.00. */
function touched({ listed = [50] as readonly (number | null)[], payments = [] as readonly unknown[], returned = false, data = {} } = {}) {
  const option = (optionId: string, orderTotal: number) =>
    ({ id: `rate-${optionId}`, optionId, name: optionId, price: money(8), deliveryPayment: "prepaid", extraFee: null, orderTotal: money(orderTotal) });
  const said = listed.map((total) => message("list", { missing: ["delivery_option"] }, [{ optionId: "two", agencyId: null, total: total === null ? null : money(total) }]));
  return savedOf({ delivery: homeByOne, said, payments, returned, data: { chosen: { optionId: "two", agencyId: null, replyId: "list" }, ...data },
    quote: { freeDeliveryOfRate: new Map(), optionsOfAgency: new Map(), home: [option("one", 43), option("two", 52)], locations: cayma } }).then((saved) => saved.delivery);
}

/** Agencies by name, each under the options that offer it now; the cheapest, the last one, is the one the quote shows. */
function agencyQuote(offered: Readonly<Record<string, readonly string[]>>) {
  const choices = Object.entries(offered).map(([name, options]) => ({ rateId: `rate-${options.at(-1)}-now`, price: money(11), orderTotal: money(46), deliveryPayment: "prepaid",
    extraFee: null, deliveryCharge: money(11), agency: { id: name, name, address: addressOf(name), location: cayma.deliveryDistrict(), courier: { id: "courier", name: "Shalom" } } }));
  return { freeDeliveryOfRate: new Map(), home: [], agencies: { level: "district", choices }, locations: cayma,
    optionOfRate: new Map(Object.values(offered).map((options) => [`rate-${options.at(-1)}-now`, options.at(-1)!])),
    optionsOfAgency: new Map(Object.entries(offered)) };
}
const row = (agencyId: string, optionId: string, price: number) => ({ optionId, agencyId, districtCode: "040103", rateId: `rate-${optionId}`, price: money(price), freeDelivery: null });
const agencyList = (id: string, ...rows: ReturnType<typeof row>[]) => message(id, { quoted: rows, list: { widened: null, offers: rows.map(({ agencyId, optionId }) =>
  ({ optionId, agencyId, name: agencyId, courier: "Shalom", address: addressOf(agencyId), total: money(45), atDestination: { amount: null, unpricedDelivery: false } })) } });
const byAgency = (agencyId: string, optionId: string) => ({ method: "agency", recipient: { name: "Ana", phone: "+51987654321", identity: { kind: "document", documentType: "national_id", document: "45678912" } },
  pricing: { optionId, rateId: `rate-${optionId}`, deliveryPayment: "prepaid", extraFee: null }, agency: { id: agencyId, name: agencyId, address: "Av. Ejército 100" },
  destination: { districtCode: "040103", district: "CAYMA" } });
const inCayma = { method: "agency", place: { district: "Cayma", province: null }, document: "45678912" };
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

describe("an agency that several options offer", () => {
  const touchedP = { ...inCayma, chosen: { optionId: "first", agencyId: "P", replyId: "list" } };
  const said = [agencyList("list", row("P", "first", 10), row("Q", "first", 10))];

  test("is saved at what was told under the option touched, though the quote now shows it under another", async () => {
    expect(await savedOf({ data: touchedP, said, quote: agencyQuote({ P: ["first", "second"], Q: ["first"] }), payments: [reported] }))
      .toMatchObject({ gone: null, delivery: { selection: { agencyId: "P", rateId: "rate-first" }, expectedPrice: money(10) } });
  });

  test("keeps the price of the order that holds it when only the document changes", async () => {
    expect(await savedOf({ delivery: byAgency("P", "first"), data: { document: "11112222" }, quote: agencyQuote({ P: ["first", "second"] }), payments: [reported] }))
      .toMatchObject({ gone: null, delivery: { selection: { agencyId: "P", rateId: "rate-first" }, expectedPrice: money(8) } });
  });

  test("is gone when the option touched no longer carries it", async () => {
    expect(await savedOf({ data: touchedP, said, quote: agencyQuote({ P: ["second"], Q: ["first"] }), payments: [reported] })).toEqual({ gone: "agency", delivery: null });
  });
});

/** Home options with these names, all at S/ 11.00. */
const homeQuote = (...options: string[]) => ({ freeDeliveryOfRate: new Map(), optionsOfAgency: new Map(), locations: cayma,
  home: options.map((optionId) => ({ id: `rate-${optionId}-now`, optionId, name: optionId, price: money(11), deliveryPayment: "prepaid", extraFee: null, orderTotal: money(46) })) });

describe("a delivery the order holds that the store no longer offers", () => {
  test.each([false, true])("is not replaced by the other home option when the address changes (returned: %s)", async (returned) => {
    expect(await savedOf({ delivery: homeByOne, data: { address: "Av. Cayma 500" }, quote: homeQuote("two"), returned, payments: returned ? [] : [reported] }))
      .toEqual({ gone: "delivery_option", delivery: null });
  });

  test.each([false, true])("is not replaced by the other agency when the document changes (returned: %s)", async (returned) => {
    expect(await savedOf({ delivery: byAgency("P", "first"), data: { document: "11112222" }, quote: agencyQuote({ Q: ["first"] }), returned, payments: returned ? [] : [reported] }))
      .toEqual({ gone: "agency", delivery: null });
  });

  test("does not hold back an option of a new district", async () => {
    expect(await savedOf({ delivery: homeByOne, data: { place: { district: "Miraflores", province: "Lima" }, address: "Av. Larco 1" }, quote: homeQuote("two"), payments: [reported] }))
      .toMatchObject({ gone: null, delivery: { selection: { rateId: "rate-two-now" } } });
  });
});

describe("a row touched in the list of another district", () => {
  const moved = { method: "home", place: { district: "Miraflores", province: "Lima" }, address: "Av. Larco 1", chosen: { optionId: "one", agencyId: null, replyId: "list" } };
  const old = { optionId: "one", agencyId: null, districtCode: "040103", rateId: "rate-one", price: money(8), freeDelivery: null };

  test.each([{ quoted: [old] }, { quoted: [], list: { offers: [], widened: null, districtCode: "040103" } }])(
    "does not hold back the option of the new district", async (content) => {
      expect(await savedOf({ data: moved, said: [message("list", content)], quote: homeQuote("three"), payments: [reported] }))
        .toMatchObject({ gone: null, delivery: { selection: { rateId: "rate-three-now" } } });
    });

  test("is still meant when the same district is said again", async () => {
    const repeated = { ...moved, place: { district: "Cayma", province: null } };
    expect(await savedOf({ data: repeated, said: [message("list", { quoted: [old] })], quote: homeQuote("two"), payments: [reported] }))
      .toEqual({ gone: "delivery_option", delivery: null });
  });
});

describe("an agency the buyer wrote", () => {
  const list = agencyList("list", row("Shalom Plaza", "first", 10), row("Shalom Plaza Norte", "first", 10));
  const left = { said: [list], quote: agencyQuote({ "Shalom Plaza Norte": ["first"] }), payments: [reported] };

  test.each(["av. ejército", "Shalom Plaza"])("is gone when it was named as '%s' and another is still offered", async (agencyWords) => {
    expect(await savedOf({ ...left, data: { ...inCayma, agencyWords } })).toEqual({ gone: "agency", delivery: null });
  });

  const touchedGone = { ...inCayma, chosen: { optionId: "first", agencyId: "Shalom Plaza", replyId: "list" } };

  test("after a touched one that is gone is saved at what was told", async () => {
    expect(await savedOf({ ...left, data: { ...touchedGone, agencyWords: "Plaza Norte" } }))
      .toMatchObject({ gone: null, delivery: { selection: { agencyId: "Shalom Plaza Norte", rateId: "rate-first" }, expectedPrice: money(10) } });
  });

  test("with words that name none keeps the touched one", async () => {
    const data = { ...touchedGone, chosen: { ...touchedGone.chosen, agencyId: "Shalom Plaza Norte" }, agencyWords: "la de siempre" };
    expect(await savedOf({ ...left, data })).toMatchObject({ gone: null, delivery: { selection: { agencyId: "Shalom Plaza Norte" }, expectedPrice: money(10) } });
  });
});

describe("a fully paid order whose touched agency is gone", () => {
  test("is seen also while the document is missing", async () => {
    const data = { ...inCayma, document: null, chosen: { optionId: "first", agencyId: "P", replyId: "list" } };
    expect(await savedOf({ data, said: [agencyList("list", row("P", "first", 10))], quote: agencyQuote({ Q: ["first"] }), payments: [reported], paid: true }))
      .toEqual({ gone: "agency", delivery: null });
  });
});

describe("a total said again after the touch", () => {
  test("is what the buyer pays after a capture", async () => {
    const data = { ...inCayma, chosen: { optionId: "first", agencyId: "P", replyId: "list" } };
    const said = [agencyList("list", row("P", "first", 10)), message("total", { quoted: [row("P", "first", 12)] })];
    expect(await savedOf({ data, said, quote: agencyQuote({ P: ["first"] }), payments: [reported] }))
      .toMatchObject({ gone: null, delivery: { expectedPrice: money(12) } });
  });
});

/** The rules of the delivery a paid buyer means, each case from what they wrote or touched and what is offered now. */
describe("the delivery a paid buyer means", () => {
  const told = (...names: string[]) => [agencyList("list", ...names.map((name) => row(name, "first", 10)))];
  const both = told("Shalom Plaza", "Shalom Puente");
  const offers = (...names: string[]) => agencyQuote(Object.fromEntries(names.map((name) => [name, ["first"]])));
  const touch = (agencyId: string, replyId = "list") => ({ optionId: "first", agencyId, replyId });
  const saved = (agencyId: string, price: number) => ({ gone: null, delivery: { selection: { agencyId }, expectedPrice: money(price) } });
  const nothing = { gone: "agency", delivery: null };

  test.each([
    { rule: "1: words that fit one", words: "puente", said: both, offered: ["Shalom Plaza", "Shalom Puente"], expected: saved("Shalom Puente", 10) },
    { rule: "1: an exact name wins over a told address with the words", words: "Puente Norte", said: told("Shalom Sur"), offered: ["Shalom Sur", "Puente Norte"],
      expected: saved("Puente Norte", 11) },
    { rule: "2: several told and gone", words: "Shalom", said: both, offered: ["Olva Centro"], expected: nothing },
    { rule: "2: several, the only one left never told", words: "Shalom", said: told("Shalom Plaza"), offered: ["Shalom Nuevo"], expected: nothing },
    { rule: "2: a told one gone and one left", words: "Shalom", said: told("Shalom Plaza"), offered: ["Shalom Puente"], expected: nothing },
    { rule: "2: the touched one among them", words: "Shalom", chosen: touch("Shalom Plaza"), said: both, offered: ["Shalom Plaza", "Shalom Puente"],
      expected: saved("Shalom Plaza", 10) },
    { rule: "2: the touched one among them, searched with its district", words: "Cayma", chosen: touch("Shalom Plaza"), said: told("Shalom Plaza"),
      offered: ["Shalom Plaza", "Shalom Cayma"], expected: saved("Shalom Plaza", 10) },
    { rule: "2: the touched one among them and gone", words: "Shalom", chosen: touch("Shalom Plaza"), said: both, offered: ["Shalom Puente"], expected: nothing },
    { rule: "2: the touched one not among them", words: "Olva", chosen: touch("Shalom Plaza"), said: told("Shalom Plaza"),
      offered: ["Shalom Plaza", "Olva Centro", "Olva Sur"], expected: nothing },
    { rule: "3: words that fit none keep the touched one", words: "la de siempre", chosen: touch("Shalom Puente"), said: both,
      offered: ["Shalom Plaza", "Shalom Puente"], expected: saved("Shalom Puente", 10) },
    { rule: "4: the touched one gone", chosen: touch("Shalom Plaza"), said: both, offered: ["Shalom Puente"], expected: nothing },
    { rule: "5: the only one left of a told choice", said: both, offered: ["Shalom Puente"], expected: nothing },
    { rule: "5: the only one, with nothing told or held", said: [], offered: ["Shalom Puente"], expected: saved("Shalom Puente", 11) },
  ])("$rule", async ({ words = null, chosen = null, said, offered, expected }) => {
    expect(await savedOf({ data: { ...inCayma, agencyWords: words, chosen }, said, quote: offers(...offered), payments: [reported] })).toMatchObject(expected);
  });

  const elsewhere = { quoted: [{ ...row("P", "first", 10), districtCode: "150122" }], list: { widened: null, offers: [], districtCode: "150122" } };
  const oldTouch = { ...inCayma, chosen: touch("P", "old") };

  test.each([false, true])("is the agency the order holds after a touch of another district (returned: %s)", async (returned) => {
    expect(await savedOf({ delivery: byAgency("Q", "first"), data: oldTouch, said: [message("old", elsewhere)], quote: offers("P", "Q"), returned,
      payments: returned ? [] : [reported] })).toMatchObject(saved("Q", returned ? 11 : 8));
  });

  const oldHome = { method: "home", place: { district: "Cayma", province: null }, address: "Av. Cayma 500", chosen: { optionId: "two", agencyId: null, replyId: "old" } };
  const homeElsewhere = [message("old", { quoted: [], list: { widened: null, offers: [], districtCode: "150122" } })];

  test("is the home option the order holds in a returned taking", async () => {
    expect(await savedOf({ delivery: homeByOne, data: oldHome, said: homeElsewhere, quote: homeQuote("one", "two"), returned: true }))
      .toMatchObject({ gone: null, delivery: { selection: { rateId: "rate-one-now" } } });
  });

  test("before a capture an old touch still chooses its option in a district that offers it too", async () => {
    expect(await savedOf({ data: oldHome, said: homeElsewhere, quote: homeQuote("one", "two") }))
      .toMatchObject({ delivery: { selection: { rateId: "rate-two-now" } } });
  });
});

describe("a paid buyer who names a delivery the store does not offer", () => {
  const data = { ...inCayma, agencyWords: "Olva Centro" };
  const quote = agencyQuote({ "Shalom Plaza": ["first"], "Shalom Puente": ["first"] });

  test("does not keep the one the order holds in silence", async () => {
    expect(await savedOf({ delivery: byAgency("Shalom Plaza", "first"), data, quote, payments: [reported] })).toEqual({ gone: "agency", delivery: null });
  });

  test("does not take the only one Yoyos had told", async () => {
    const said = [message("total", { quoted: [row("Shalom Plaza", "first", 10)], destination: { method: "agency", name: "Shalom Plaza", address: "Av. Ejército 100" } })];
    expect(await savedOf({ data, said, quote, payments: [reported] })).toEqual({ gone: "agency", delivery: null });
  });
});

describe("a choice of a paid buyer", () => {
  const list = agencyList("list", row("Shalom Plaza", "first", 10), row("Shalom Puente", "first", 10));
  const single = message("total", { quoted: [row("Shalom Plaza", "first", 10)] });
  const left = agencyQuote({ "Shalom Puente": ["first"] });
  const choiceOf = (given: Omit<Saved, "quote" | "payments">) => factsOf({ quote: left, payments: [reported], ...given }).then(({ state }) => state.notSaved?.choice);

  test("is only what they touched or wrote, were told alone, or the order holds", async () => {
    expect(await choiceOf({ data: inCayma, said: [list] })).toBeNull();
    expect(await choiceOf({ data: { ...inCayma, chosen: { optionId: "first", agencyId: "Shalom Plaza", replyId: "list" } }, said: [list] })).toEqual(expect.any(String));
    expect(await choiceOf({ data: { ...inCayma, agencyWords: "Olva" }, said: [list] })).toEqual(expect.any(String));
    expect(await choiceOf({ data: inCayma, said: [single] })).toEqual(expect.any(String));
    expect(await choiceOf({ data: inCayma, delivery: byAgency("Shalom Plaza", "first") })).toEqual(expect.any(String));
  });
});

/**
 * Every way a paid buyer can stand, with and without the DNI and with and without a message left: what is saved, what the seller is told and
 * whether the buyer is asked.
 */
describe("the notices of a paid buyer", () => {
  const minutes = (count: number) => new Date(now.getTime() - count * 60_000);
  const sentAt = (sent: TakingMessage, count: number) => ({ ...sent, sendStartedAt: minutes(count), settledAt: minutes(count) });
  const spent = (first: TakingMessage) => [sentAt(first, 30), sentAt(message("data", {}), 20), sentAt({ ...message("more", {}), purpose: "still_missing" }, 15)];
  const outcome = async (data: object, first: TakingMessage, quote: object, asked: boolean, returned = false, partly = false) => {
    const facts = await factsOf({ data, returned, partly, said: asked ? [sentAt(first, 10)] : spent(first), quote, payments: [reported], buyerAt: minutes(5) });
    const { step, notices } = planTaking(facts.state);
    return { saved: facts.save?.delivery !== undefined && facts.save.delivery !== null, asked: step.kind === "write",
      told: notices.map((notice) => notice.kind === "data_missing" ? [...notice.data.missing] : notice.kind) };
  };

  const plaza = "Shalom Plaza", puente = "Shalom Puente";
  const both = agencyQuote({ [plaza]: ["first"], [puente]: ["first"] });
  const onlyPuente = agencyQuote({ [puente]: ["first"] });
  const agencies = agencyList("list", row(plaza, "first", 10), row(puente, "first", 10));
  const touch = { chosen: { optionId: "first", agencyId: plaza, replyId: "list" } };
  type Row = Readonly<{ name: string; given: object; quote: object; chosen: "saved" | "not_chosen" | "lost" }>;
  const agencyRows: readonly Row[] = [
    { name: "never chose", given: {}, quote: both, chosen: "not_chosen" },
    { name: "touched and offered", given: touch, quote: both, chosen: "saved" },
    { name: "touched and gone", given: touch, quote: onlyPuente, chosen: "lost" },
    { name: "words fit one", given: { agencyWords: "puente" }, quote: both, chosen: "saved" },
    { name: "words fit several", given: { agencyWords: "Shalom" }, quote: both, chosen: "lost" },
    { name: "words fit none", given: { agencyWords: "Olva" }, quote: both, chosen: "lost" },
  ];
  const expected = (chosen: Row["chosen"], datum: string, dni: boolean, asked: boolean) => {
    const document = dni ? [] : ["document"];
    if (chosen === "saved") return { saved: dni, asked: !dni && asked, told: dni || asked ? [] : [document] };
    if (chosen === "not_chosen") return { saved: false, asked, told: asked ? [] : [[datum, ...document]] };
    return { saved: false, asked, told: [[datum], ...(!asked && !dni ? [document] : [])] };
  };

  describe.each([true, false])("of an agency, DNI given: %s", (dni) => {
    describe.each([true, false])("a message left: %s", (asked) => {
      test.each(agencyRows)("$name", async ({ given, quote, chosen }) => {
        const data = { ...inCayma, document: dni ? "45678912" : null, ...given };
        expect(await outcome(data, agencies, quote, asked)).toEqual(expected(chosen, "agency", dni, asked));
      });
    });
  });

  test.each(agencyRows)("of an agency in a chat taken back, DNI given: $name", async ({ given, quote, chosen }) => {
    expect(await outcome({ ...inCayma, ...given }, agencies, quote, true, true)).toEqual(expected(chosen, "agency", true, false));
  });

  // Nobody will ask the buyer, so a delivery that cannot be saved is told with all that is missing, also without the document.
  describe.each([{ state: "a chat taken back", returned: true, partly: false }, { state: "an order partly paid", returned: false, partly: true }])(
    "of an agency in $state, without the DNI", ({ returned, partly }) => {
      test.each(agencyRows)("$name", async ({ given, quote, chosen }) => {
        const data = { ...inCayma, document: null, ...given };
        expect(await outcome(data, agencies, quote, true, returned, partly))
          .toEqual({ saved: false, asked: false, told: chosen === "saved" ? [] : [["agency", "document"]] });
      });
    });

  const options = (...ids: string[]) => message("list", { missing: ["delivery_option"], list: { widened: null, offers: ids.map((optionId) =>
    ({ optionId, agencyId: null, name: optionId, courier: null, address: null, total: money(46), atDestination: { amount: null, unpricedDelivery: false } })) } });
  const optionTouch = (optionId: string) => ({ chosen: { optionId, agencyId: null, replyId: "list" } });

  describe.each([true, false])("of a home option, a message left: %s", (asked) => {
    test.each([
      { name: "never chose", given: {}, chosen: "not_chosen" as const },
      { name: "touched and offered", given: optionTouch("two"), chosen: "saved" as const },
      { name: "touched and gone", given: optionTouch("three"), chosen: "lost" as const },
    ])("$name", async ({ given, chosen }) => {
      const data = { method: "home", place: inCayma.place, address: "Av. Cayma 412", ...given };
      expect(await outcome(data, options("one", "two", "three"), homeQuote("one", "two"), asked)).toEqual(expected(chosen, "delivery_option", true, asked));
      // A chat taken back is never asked.
      expect(await outcome(data, options("one", "two", "three"), homeQuote("one", "two"), asked, true)).toEqual(expected(chosen, "delivery_option", true, false));
    });
  });
});

describe("a way of receiving the store does not offer", () => {
  test("saves no delivery again", async () => {
    expect(await touched({ data: { chosen: null, method: "store" } })).toBeNull();
  });
});
