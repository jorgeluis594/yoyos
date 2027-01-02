import { describe, expect, test } from "vitest";
import { contentFor, planTaking, type TakingMessage, type TakingState } from "@core/src/features/automatic-replies/domain/taking/plan-taking";
import type { TakingContent } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { OrderTakingId, TakingPurpose } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import type { VariantId, ProductId } from "@core/src/features/products/domain/product";

const now = new Date("2027-01-04T15:00:00Z");
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
const money = (amount: number) => ({ amount, currency: "PEN" as const });

const draft: TakingContent = {
  language: "es", products: [{ variantId: "variant" as VariantId, product: "Polo básico", values: ["Negro", "M"], quantity: 1 }],
  stillMissing: [], question: null, missing: [], methods: [], subtotal: money(35), discount: null,
  delivery: { method: "home", cost: money(8), paidAtDestination: false, extraFee: null }, total: money(43), paymentMethods: [], list: null,
  destination: { method: "home", address: "Av. Lima 1", district: "Cayma" }, dispatch: null,
};
const missingName: TakingContent = { ...draft, missing: ["name"] };

const state = (changes: Partial<TakingState> = {}): TakingState => ({
  takingId: "taking" as OrderTakingId, now, finished: false, stopped: false, returned: false, handedOverAt: minutesAgo(60),
  order: { cancelled: false, paid: "none" }, productsAlive: false, held: false, withoutStock: [], windowOpen: true, captured: false,
  buyerLastAt: minutesAgo(50), messages: [], missingNotified: false, districtNotCovered: false, computable: true, chosenChanged: false, savedRow: null, closing: null,
  draft, missingProducts: [], ...changes,
});
const message = (purpose: TakingPurpose, sentMinutesAgo: number, content: TakingContent = draft, changes: Partial<TakingMessage> = {}): TakingMessage =>
  ({ id: "message", purpose, state: "sent", sendStartedAt: minutesAgo(sentMinutesAgo), settledAt: minutesAgo(sentMinutesAgo), content: contentFor(content, purpose, false), options: null, ...changes });
const stepOf = (changes: Partial<TakingState>) => planTaking(state(changes)).step;

describe("a message that would ask for nothing", () => {
  const blocked = { ...draft, missing: ["delivery_option" as const], list: null, stillMissing: [], question: null };
  const held = [{ productId: "polo" as ProductId, options: [] }];

  test.each([{ draft: blocked }, { draft: { ...blocked, missing: [] } }])("is not written and the seller is told what is missing", ({ draft: asked }) => {
    expect(planTaking(state({ draft: asked, computable: false, missingProducts: held }))).toMatchObject({ step: { kind: "rest" },
      notices: [{ kind: "data_missing", data: { missing: asked.missing, products: held }, dedupeKey: "asks_nothing:taking" }] });
  });
});

describe("a delivery that cannot be saved", () => {
  const notSaved = { datum: "agency" as const, districtCode: "040103", choice: "touched" };
  const told = { kind: "data_missing", data: { missing: ["agency"], products: [] }, dedupeKey: expect.stringContaining("touched") };
  const agencyDraft = { ...draft, missing: ["agency" as const], total: null, delivery: null };
  const paid = { captured: true, notSaved, draft: agencyDraft, computable: false, messages: [message("total", 40)], buyerLastAt: minutesAgo(5) };

  test("tells the seller and goes on asking while a message is left", () => {
    expect(planTaking(state(paid))).toMatchObject({ step: { kind: "write", purpose: "still_missing" }, notices: [told] });
  });

  test("tells the seller once when no message is left, and in a returned taking", () => {
    const spent = [message("data", 60), message("total", 50), message("still_missing", 40)];
    expect(planTaking(state({ ...paid, messages: spent })).notices).toEqual([expect.objectContaining(told)]);
    expect(planTaking(state({ ...paid, returned: true }))).toMatchObject({ step: { kind: "rest" }, notices: [told] });
  });
});

describe("a paid buyer who has not chosen", () => {
  const notChosen = { datum: "agency" as const, districtCode: "040103", choice: null };
  const missing = { ...draft, missing: ["agency" as const, "document" as const], total: null, delivery: null };
  const paid = { captured: true, notSaved: notChosen, draft: missing, computable: false, messages: [message("total", 40)], buyerLastAt: minutesAgo(5) };
  const told = { kind: "data_missing", data: { missing: ["agency", "document"] } };

  test("is waited for and asked without telling the seller", () => {
    expect(planTaking(state(paid))).toMatchObject({ step: { kind: "write" }, notices: [] });
    expect(planTaking(state({ ...paid, buyerLastAt: minutesAgo(1) }))).toMatchObject({ step: { kind: "wait" }, notices: [] });
  });

  test.each([{ returned: true }, { order: { cancelled: false, paid: "full" as const } }, { order: { cancelled: false, paid: "partly" as const } }])(
    "is told to the seller when nobody will ask: %o", (changes) => {
      expect(planTaking(state({ ...paid, ...changes })).notices).toMatchObject([{ ...told, dedupeKey: expect.stringContaining("not_chosen") }]);
      expect(planTaking(state({ ...paid, ...changes, missingNotified: true })).notices).toEqual([]);
    });

  test("gives one notice with the agency and the document when no message is left", () => {
    const spent = [message("data", 60), message("total", 50), message("still_missing", 40)];
    expect(planTaking(state({ ...paid, messages: spent })).notices).toMatchObject([told]);
  });
});

describe("a chosen delivery that is gone", () => {
  const notSaved = { datum: "agency" as const, districtCode: "040103", choice: "touched" };
  const spent = [message("data", 60), message("total", 50), message("still_missing", 40)];
  const paid = { captured: true, notSaved, computable: false, messages: spent, buyerLastAt: minutesAgo(35),
    draft: { ...draft, missing: ["agency" as const, "document" as const], total: null, delivery: null } };
  const missingOf = (changes: Partial<TakingState>) => planTaking(state({ ...paid, ...changes })).notices.map((notice) => notice.kind === "data_missing" && notice.data);

  test("does not hide the document that is also missing", () => {
    expect(missingOf({})).toEqual([{ missing: ["agency"], products: [] }, { missing: ["document"], products: [] }]);
  });

  test("does not hide a product that waits", () => {
    const products = [{ productId: "polo" as ProductId, options: ["Talla"] }];
    expect(missingOf({ draft: { ...paid.draft, missing: ["agency"] }, missingProducts: products }))
      .toEqual([{ missing: ["agency"], products: [] }, { missing: [], products }]);
  });

  test("with nothing left in the district gives the one notice of the district", () => {
    expect(planTaking(state({ ...paid, districtNotCovered: true })).notices.map(({ kind }) => kind)).toEqual(["district_not_covered"]);
  });

  test("is told again for another datum or district", () => {
    const key = (changes: object) => planTaking(state({ ...paid, notSaved: { ...notSaved, ...changes } })).notices[0]!.dedupeKey;
    expect(new Set([key({}), key({ districtCode: "150122" }), key({ datum: "delivery_option" })]).size).toBe(3);
  });
});

describe("a district that is no longer covered", () => {
  test.each([{ captured: true }, { returned: true }, { captured: true, order: { cancelled: false, paid: "full" as const } }])(
    "tells the seller after a capture or in a returned taking: %o", (changes) => {
      expect(planTaking(state({ ...changes, districtNotCovered: true })).notices.map(({ kind }) => kind)).toEqual(["district_not_covered"]);
    });
});

describe("a fully paid order whose delivery is gone", () => {
  test("tells the seller while the closing waits for the delivery", () => {
    const closing = { stock: { kind: "ready" as const }, content: null, confirmedByHand: false };
    expect(planTaking(state({ order: { cancelled: false, paid: "full" }, closing, captured: true, notSaved: { datum: "agency", districtCode: "040103", choice: "" } })))
      .toMatchObject({ step: { kind: "rest" }, notices: [{ kind: "data_missing", data: { missing: ["agency"] } }] });
  });
});

describe("planning an order taking", () => {
  test("everything known at the handover gives the total as first message", () => {
    expect(stepOf({})).toMatchObject({ kind: "write", purpose: "total", content: { total: money(43) } });
  });

  test("only the name missing gives one message that asks for it and says the total", () => {
    expect(stepOf({ draft: missingName })).toMatchObject({ kind: "write", purpose: "total", content: { missing: ["name"], total: money(43) } });
    expect(stepOf({ draft: missingName, messages: [message("total", 40, missingName)] })).toEqual({ kind: "rest" });
  });

  test("it waits two minutes of silence before asking again", () => {
    const asked = { draft: missingName, computable: false, messages: [message("data", 40, missingName)] };
    expect(stepOf({ ...asked, buyerLastAt: minutesAgo(1) })).toEqual({ kind: "wait", until: new Date(minutesAgo(1).getTime() + 120_000) });
    expect(stepOf({ ...asked, buyerLastAt: minutesAgo(3) })).toMatchObject({ kind: "write", purpose: "still_missing", content: { total: null, subtotal: null } });
  });

  test("a third request is never made and the seller is notified once", () => {
    const messages = [message("data", 45, missingName), message("still_missing", 40, missingName)];
    const planned = planTaking(state({ draft: missingName, computable: false, messages, buyerLastAt: minutesAgo(3) }));
    expect(planned.step).toEqual({ kind: "rest" });
    expect(planned.notices).toEqual([{ kind: "data_missing", data: { missing: ["name"], products: [] }, dedupeKey: "data_missing:taking" }]);
    expect(planTaking(state({ draft: missingName, computable: false, messages, buyerLastAt: minutesAgo(3), missingNotified: true })).notices).toEqual([]);
  });

  test("a buyer who never answered gets no second message and the seller no notice", () => {
    const planned = planTaking(state({ draft: missingName, computable: false, buyerLastAt: minutesAgo(50), messages: [message("data", 40, missingName)] }));
    expect(planned).toEqual({ step: { kind: "rest" }, notices: [] });
  });

  test("after a capture with only the DNI missing it asks for the DNI", () => {
    expect(stepOf({ captured: true, draft: { ...draft, missing: ["document"] } }))
      .toMatchObject({ kind: "write", purpose: "still_missing", content: { missing: ["document"] } });
  });

  test("after a capture no message says a total or asks to pay", () => {
    const pay = [{ kind: "wallet" as const, provider: "Yape", holder: "Kira", phone: "999111222" }];
    const step = stepOf({ captured: true, draft: { ...draft, missing: ["address"], paymentMethods: pay } });
    expect(step).toMatchObject({ kind: "write", content: { total: null, subtotal: null, discount: null, paymentMethods: [] } });
  });

  test("after a capture the agency is asked once, after two minutes, and no later message or edit asks again", () => {
    const agency = { ...draft, missing: ["agency" as const], total: null };
    const first = message("total", 40, draft);
    const captured = { captured: true, computable: false, draft: agency };
    expect(stepOf({ ...captured, messages: [first], buyerLastAt: minutesAgo(1) })).toMatchObject({ kind: "wait" });
    expect(stepOf({ ...captured, messages: [first], buyerLastAt: minutesAgo(3) })).toMatchObject({ kind: "write", purpose: "still_missing" });
    const asked = [first, message("still_missing", 2, agency)];
    expect(stepOf({ ...captured, messages: asked, buyerLastAt: minutesAgo(1), missingNotified: true })).toEqual({ kind: "rest" });
  });

  test("a returned taking writes nothing", () => {
    expect(stepOf({ returned: true })).toEqual({ kind: "rest" });
    expect(stepOf({ stopped: true })).toEqual({ kind: "rest" });
  });

  test("a taking continued by a new handover repeats nothing", () => {
    const messages = [message("total", 100)];
    expect(stepOf({ messages, handedOverAt: minutesAgo(5), buyerLastAt: minutesAgo(5) })).toEqual({ kind: "rest" });
  });

  test("a product without stock or a closed window writes nothing and tells the seller", () => {
    const short = planTaking(state({ withoutStock: ["product" as ProductId] }));
    expect(short.step).toEqual({ kind: "rest" });
    expect(short.notices.map(({ kind }) => kind)).toEqual(["out_of_stock"]);
    const closed = planTaking(state({ windowOpen: false }));
    expect(closed.step).toEqual({ kind: "rest" });
    expect(closed.notices.map(({ kind }) => kind)).toEqual(["message_not_sent"]);
  });

  test("a message that did not leave is not tried again until the buyer writes", () => {
    const failed = message("total", 10, draft, { state: "not_sent" });
    expect(stepOf({ messages: [failed] })).toEqual({ kind: "rest" });
    expect(stepOf({ messages: [failed], buyerLastAt: minutesAgo(1) })).toMatchObject({ kind: "write", purpose: "total" });
  });

  test("another total than the one said is written again", () => {
    expect(stepOf({ messages: [message("total", 40)], draft: { ...draft, total: money(50), subtotal: money(42) } }))
      .toMatchObject({ kind: "write", purpose: "total" });
  });

  test("a new total is said while a message is left and notified otherwise", () => {
    const said = message("total", 50);
    const other = { ...draft, total: money(50), subtotal: money(42) };
    expect(stepOf({ messages: [said], draft: other })).toMatchObject({ kind: "write", purpose: "total" });
    const spent = [message("data", 60), said, message("still_missing", 40)];
    expect(planTaking(state({ messages: spent, draft: other }))).toEqual({ step: { kind: "rest" },
      notices: [{ kind: "total_changed", data: {}, dedupeKey: expect.stringContaining("total_changed:taking:") }] });
  });

  test("a partly paid order rests", () => {
    expect(stepOf({ order: { cancelled: false, paid: "partly" } })).toEqual({ kind: "rest" });
  });
});

describe("the closing of a fully paid order", () => {
  const content: TakingContent = { ...draft, subtotal: null, total: null };
  const closing = { stock: { kind: "ready" as const }, content, confirmedByHand: false };
  const paid = { order: { cancelled: false, paid: "full" as const }, closing };
  const notSent = { kind: "closing_not_sent", dedupeKey: "closing_not_sent:taking" };

  test("is written with what the order says, whatever was sent before", () => {
    expect(planTaking(state({ ...paid, messages: [message("data", 60), message("total", 50), message("still_missing", 40)] })))
      .toEqual({ step: { kind: "write", purpose: "closing", content }, notices: [] });
  });

  test("waits for the stock and for the delivery", () => {
    expect(planTaking(state({ ...paid, closing: { ...closing, stock: { kind: "deducting" } } }))).toEqual({ step: { kind: "rest" }, notices: [] });
    expect(planTaking(state({ ...paid, closing: { ...closing, content: null } }))).toEqual({ step: { kind: "rest" }, notices: [] });
  });

  test("of an order short of stock ends and tells the seller which products", () => {
    const productIds = ["polo" as ProductId];
    expect(planTaking(state({ ...paid, closing: { ...closing, stock: { kind: "short", productIds } } })))
      .toMatchObject({ step: { kind: "end" }, notices: [{ kind: "paid_waiting_stock", data: { productIds } }] });
  });

  test.each([{ stopped: true }, { returned: true }, { windowOpen: false }])("does not go out and the seller is told: %o", (changes) => {
    expect(planTaking(state({ ...paid, ...changes }))).toMatchObject({ step: { kind: "end" }, notices: [notSent] });
  });

  test("of a chat taken back whose seller approved the payment ends without a notice", () => {
    expect(planTaking(state({ ...paid, returned: true, closing: { ...closing, confirmedByHand: true } }))).toEqual({ step: { kind: "end" }, notices: [] });
  });

  test("always keeps its message: the fourth is the last", () => {
    const four = [message("data", 60), message("total", 50), message("still_missing", 40), message("total", 30)];
    expect(planTaking(state({ ...paid, messages: four }))).toMatchObject({ step: { kind: "end" }, notices: [notSent] });
  });

  test("is never repeated, and one that may not have arrived is told", () => {
    const ran = (status: TakingMessage["state"]) => planTaking(state({ ...paid, messages: [message("closing", 5, content, { state: status })] }));
    expect(ran("sent")).toEqual({ step: { kind: "end" }, notices: [] });
    expect(ran("in_doubt")).toMatchObject({ step: { kind: "end" }, notices: [{ kind: "message_not_sent", dedupeKey: "not_sent:message" }] });
    expect(ran("not_sent")).toMatchObject({ step: { kind: "end" }, notices: [notSent] });
    expect(ran("cancelled")).toMatchObject({ step: { kind: "write", purpose: "closing" } });
  });
});

describe("the choice of a delivery option", () => {
  const choosing: TakingContent = { ...draft, missing: ["delivery_option"], total: null, delivery: null,
    list: { widened: null, offers: [{ optionId: "one" as never, agencyId: null, name: "Express", courier: null, address: null, total: money(43),
      atDestination: { amount: null, unpricedDelivery: false } }] } };

  test("with only the option missing and no total said, the total goes out at once", () => {
    expect(stepOf({ draft: choosing, buyerLastAt: minutesAgo(0), messages: [message("data", 40, missingName)] }))
      .toMatchObject({ kind: "write", purpose: "total", content: { list: { offers: [{ name: "Express" }] } } });
  });

  test("its list stays after a capture, without totals", () => {
    expect(contentFor(choosing, "still_missing", true).list?.offers).toMatchObject([{ total: null }]);
  });

  test("its list keeps its district after a capture", () => {
    const listed = { ...choosing, list: { ...choosing.list!, districtCode: "040103" as never } };
    expect(contentFor(listed, "still_missing", true).list?.districtCode).toBe("040103");
  });

  test("before a capture every message that misses the option carries its list with totals", () => {
    const said = message("total", 40, choosing);
    expect(stepOf({ draft: choosing, buyerLastAt: minutesAgo(3), messages: [said] }))
      .toMatchObject({ kind: "write", purpose: "still_missing", content: { missing: ["delivery_option"], total: null, list: { offers: [{ total: money(43) }] } } });
  });

  test("without a list the option is not named and the rest of what is missing is", () => {
    expect(contentFor({ ...choosing, list: null, missing: ["name", "delivery_option"] }, "data", false).missing).toEqual(["name"]);
  });

  test("the agency is still asked in words before a capture", () => {
    const agency = contentFor({ ...choosing, missing: ["agency"] }, "still_missing", false);
    expect(agency).toMatchObject({ missing: ["agency"], list: null });
  });

  test("the total of the saved row changed although another row says the same amount", () => {
    const options = [{ optionId: "one" as never, agencyId: null, total: money(43) }, { optionId: "two" as never, agencyId: null, total: money(50) }];
    const said = message("total", 40, choosing, { content: { ...choosing, missing: [] }, options });
    const changed = { draft: { ...draft, total: money(43) }, messages: [said] };
    expect(stepOf({ ...changed, savedRow: { optionId: "two", agencyId: null } })).toMatchObject({ kind: "write", purpose: "total" });
    expect(stepOf({ ...changed, savedRow: { optionId: "one", agencyId: null } })).toEqual({ kind: "rest" });
  });
});
