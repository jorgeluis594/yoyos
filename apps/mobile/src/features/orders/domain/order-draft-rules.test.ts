import { addDraftItem, catalogVariantPricing, changeDraftQuantity, draftPaidAmount, emptyOrderDraft, exceedsShownStock, newDraftItem, paymentsDeductStock, paymentsOverLeft, prepareOrder, removeDraftItem,
  type DraftPayment, type OrderDraft, type OrderDraftItem } from "@mobile/features/orders/domain/order-draft";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const item = (n: number, amount = 10, overrides: Partial<OrderDraftItem> = {}): OrderDraftItem => ({
  variantId: id(n), productName: `Product ${n}`, variantAttributes: {}, sku: null, shownUnitPrice: pen(amount), shownStock: 3, quantity: 1, ...overrides,
});
const payment = (n: number, amount: string, overrides: Partial<DraftPayment> = {}): DraftPayment => ({ paymentId: id(n), amount, method: "bank_transfer", deductStockIfPartial: false, ...overrides });
const draftOf = (...items: OrderDraftItem[]): OrderDraft => {
  let draft = emptyOrderDraft();
  for (const next of items) {
    const added = addDraftItem(draft, next, () => id(90));
    if (!added.success) throw new Error("Invalid fixture");
    draft = added.data;
  }
  return draft;
};
const invalid = { success: false, error: { code: "INVALID_CART", message: "Invalid order selection" } };
const recipient = { name: "Ana", phone: "999", identity: { kind: "absent" as const } };

describe("cart lines", () => {
  test.each([
    ["zero quantity", { quantity: 0 }], ["fractional quantity", { quantity: 1.5 }], ["unsafe quantity", { quantity: Number.MAX_SAFE_INTEGER + 1 }],
    ["negative stock", { shownStock: -1 }], ["fractional stock", { shownStock: 1.5 }], ["zero price", { shownUnitPrice: pen(0) }],
  ])("a line with %s cannot be added", (_name, overrides) => {
    expect(addDraftItem(emptyOrderDraft(), item(1, 10, overrides as Partial<OrderDraftItem>), () => id(9))).toMatchObject(invalid);
  });

  test("a line with exactly one unit and zero stock is allowed, since sales beyond stock stay pending", () => {
    expect(addDraftItem(emptyOrderDraft(), item(1, 10, { shownStock: 0 }), () => id(9)).success).toBe(true);
  });

  test("lines in different currencies cannot share a cart", () => {
    const first = draftOf(item(1));
    expect(addDraftItem(first, item(2, 5, { shownUnitPrice: { amount: 5, currency: "USD" } }), () => id(9))).toMatchObject(invalid);
  });

  test("a second line keeps the cart ID, payments and delivery choices", () => {
    const base = { ...draftOf(item(1)), payments: [payment(5, "5")], deliverImmediately: true };
    const next = addDraftItem(base, item(2), () => id(8));
    expect(next).toMatchObject({ success: true, data: { id: id(90), payments: [payment(5, "5")], deliverImmediately: true } });
    expect(next.success && next.data.items.map((line) => line.variantId)).toEqual([id(1), id(2)]);
  });

  test("the first line takes the new ID only when the empty cart had none, otherwise keeps its own", () => {
    expect(addDraftItem(emptyOrderDraft(), item(1), () => id(7))).toMatchObject({ success: true, data: { id: id(7), kind: "items" } });
    expect(addDraftItem({ ...emptyOrderDraft(), id: id(6) }, item(1), () => id(7))).toMatchObject({ success: true, data: { id: id(6) } });
  });

  test("a cart whose lines repeat a variant cannot be prepared", () => {
    const base = draftOf(item(1));
    expect(prepareOrder({ ...base, items: [item(1), item(1)] } as OrderDraft)).toMatchObject(invalid);
  });

  test("an empty cart cannot be prepared", () => {
    expect(prepareOrder(emptyOrderDraft())).toMatchObject(invalid);
  });

  test("a line with a pricing tier resolves its unit price from the quantity, and a new line starts at its quantity's tier", () => {
    const pricing = catalogVariantPricing("PEN", { price: 10, volumePrices: [{ minQuantity: 5, unitPrice: 8 }] });
    expect(pricing).toEqual({ salePrice: pen(10), volumePrices: [{ minQuantity: 5, unitPrice: pen(8) }] });
    const line = newDraftItem({ ...item(1), quantity: 6 }, pricing);
    expect(line.shownUnitPrice).toEqual(pen(8));
    expect(line.pricing).toEqual(pricing);
    const draft = draftOf(newDraftItem({ ...item(1), quantity: 1 }, pricing));
    expect(changeDraftQuantity(draft, id(1), 5)).toMatchObject({ success: true, data: { items: [{ quantity: 5, shownUnitPrice: pen(8) }] } });
    const back = changeDraftQuantity(draft, id(1), 4);
    expect(back).toMatchObject({ success: true, data: { items: [{ quantity: 4, shownUnitPrice: pen(10) }] } });
  });
});

describe("changing and removing lines", () => {
  test("changing the quantity of a line that is not in the cart, or of an empty cart, is refused", () => {
    expect(changeDraftQuantity(draftOf(item(1)), id(2), 2)).toMatchObject(invalid);
    expect(changeDraftQuantity(emptyOrderDraft(), id(1), 2)).toMatchObject(invalid);
  });

  test("an invalid quantity is refused, leaving the cart unchanged", () => {
    const draft = draftOf(item(1));
    for (const quantity of [0, -2, 1.5]) expect(changeDraftQuantity(draft, id(1), quantity)).toMatchObject(invalid);
  });

  test("only the changed line moves, and payments and delivery choices survive", () => {
    const base = { ...draftOf(item(1), item(2, 5)), payments: [payment(5, "3")], deliverImmediately: false, shipImmediately: true };
    const changed = changeDraftQuantity(base, id(2), 4);
    expect(changed).toMatchObject({ success: true, data: { payments: [payment(5, "3")], deliverImmediately: false, shipImmediately: true } });
    expect(changed.success && changed.data.items.map((line) => line.quantity)).toEqual([1, 4]);
  });

  test("removing a line keeps the others, and removing an unknown line changes nothing", () => {
    const draft = draftOf(item(1), item(2));
    expect(removeDraftItem(draft, id(1))).toMatchObject({ kind: "items", id: id(90), items: [{ variantId: id(2) }] });
    expect(removeDraftItem(draft, id(9))).toMatchObject({ kind: "items", items: [{ variantId: id(1) }, { variantId: id(2) }] });
    const empty = emptyOrderDraft();
    expect(removeDraftItem(empty, id(1))).toBe(empty);
  });

  test("removing the last line leaves an empty cart that keeps payments", () => {
    const base = { ...draftOf(item(1)), payments: [payment(5, "3")] };
    expect(removeDraftItem(base, id(1))).toMatchObject({ kind: "empty", id: id(90), items: [], payments: [payment(5, "3")] });
  });
});

describe("submission", () => {
  test("customer, payments and both delivery flags are included only when set, and false flags are kept", () => {
    const base = draftOf(item(1));
    expect(prepareOrder(base)).toEqual({ success: true, data: { request: { id: id(90), items: [{ variantId: id(1), quantity: 1 }] }, shownTotal: pen(10) } });
    const full = prepareOrder({ ...base, customer: { name: "Ana", phone: "+51999999999" }, deliverImmediately: false, shipImmediately: false, scheduledDispatchDate: "2026-10-20" });
    expect(full).toMatchObject({ success: true, data: { request: { customer: { name: "Ana", phone: "+51999999999" }, deliverImmediately: false, shipImmediately: false, scheduledDispatchDate: "2026-10-20" } } });
    expect(prepareOrder({ ...base, deliverImmediately: true })).toMatchObject({ success: true, data: { request: { deliverImmediately: true } } });
    expect(prepareOrder({ ...base, shipImmediately: true })).toMatchObject({ success: true, data: { request: { shipImmediately: true } } });
    const omitted = prepareOrder({ ...base, scheduledDispatchDate: "" });
    expect(omitted.success && "scheduledDispatchDate" in omitted.data.request).toBe(false);
  });

  test("payments are sent as numbers in the cart currency, accepting a comma decimal separator", () => {
    const result = prepareOrder({ ...draftOf(item(1, 20)), payments: [payment(5, "7,5"), payment(6, "2.25", { method: "digital_wallet", walletProvider: "yape", deductStockIfPartial: true })] });
    expect(result).toMatchObject({ success: true, data: { request: { payments: [
      { paymentId: id(5), amount: pen(7.5), method: "bank_transfer", deductStockIfPartial: false },
      { paymentId: id(6), amount: pen(2.25), method: "digital_wallet", walletProvider: "yape", deductStockIfPartial: true },
    ] } } });
  });

  test("two payments with the same ID, an amount with too many decimals or zero, or a wallet provider on a bank transfer are refused", () => {
    const base = draftOf(item(1, 20));
    expect(prepareOrder({ ...base, payments: [payment(5, "1"), payment(5, "2")] })).toMatchObject(invalid);
    expect(prepareOrder({ ...base, payments: [payment(5, "1.234")] })).toMatchObject(invalid);
    expect(prepareOrder({ ...base, payments: [payment(5, "0")] })).toMatchObject(invalid);
    expect(prepareOrder({ ...base, payments: [payment(5, "1", { walletProvider: "yape" })] })).toMatchObject(invalid);
  });

  test("a manual delivery on the draft is refused", () => {
    expect(prepareOrder({ ...draftOf(item(1)), delivery: { method: "store" } } as never)).toMatchObject(invalid);
  });

  test("a delivery is added to the total, and a delivery that fails validation is refused", () => {
    const base = draftOf(item(1, 50));
    const home = { expectedPrice: pen(8), delivery: { method: "home" as const, rateId: id(6), recipient, destination: { districtCode: "150122", address: "Calle 1", instructions: null } } };
    expect(prepareOrder({ ...base, ratedDelivery: home })).toMatchObject({ success: true, data: { shownTotal: pen(58) } });
    expect(prepareOrder({ ...base, ratedDelivery: { ...home, delivery: { ...home.delivery, rateId: "nope" } } })).toMatchObject(invalid);
    expect(prepareOrder({ ...base, ratedDelivery: { ...home, delivery: { ...home.delivery, destination: { ...home.delivery.destination, address: "  " } } } })).toMatchObject(invalid);
    expect(prepareOrder({ ...base, ratedDelivery: { ...home, expectedPrice: { amount: 8, currency: "USD" } } })).toMatchObject(invalid);
    const agency = { expectedPrice: pen(6), delivery: { method: "agency" as const, rateId: id(6), districtCode: "150122", agencyId: id(7),
      recipient: { ...recipient, identity: { kind: "document" as const, documentType: "national_id" as const, document: "12345678" } } } };
    expect(prepareOrder({ ...base, ratedDelivery: agency })).toMatchObject({ success: true, data: { shownTotal: pen(56) } });
    expect(prepareOrder({ ...base, ratedDelivery: { ...agency, delivery: { ...agency.delivery, recipient } } as never })).toMatchObject(invalid);
  });

  test("an invalid dispatch date is refused", () => {
    expect(prepareOrder({ ...draftOf(item(1)), scheduledDispatchDate: "not-a-date" })).toMatchObject(invalid);
  });
});

describe("payment amounts", () => {
  test("only the payments above what earlier ones leave are reported, in order, and invalid amounts are skipped", () => {
    const over = paymentsOverLeft([payment(1, "6"), payment(2, "5"), payment(3, "abc"), payment(4, "4"), payment(5, "1")], pen(10));
    expect(over).toEqual([{ paymentId: id(2), left: pen(4) }, { paymentId: id(5), left: pen(0) }]);
    expect(paymentsOverLeft([payment(1, "10")], pen(10))).toEqual([]);
  });

  test("a payment above the cart total makes a draft that cannot be prepared", () => {
    expect(prepareOrder({ ...draftOf(item(1, 10)), payments: [payment(1, "10.01")] })).toMatchObject(invalid);
    expect(prepareOrder({ ...draftOf(item(1, 10)), payments: [payment(1, "10")] }).success).toBe(true);
  });

  test("the paid amount counts valid payments even above the items total and ignores the chosen delivery", () => {
    const base = { ...draftOf(item(1, 10)), payments: [payment(1, "7"), payment(2, "8,5")] };
    expect(draftPaidAmount(base)).toEqual(pen(15.5));
    expect(draftPaidAmount({ ...base, payments: undefined })).toEqual(pen(0));
    expect(draftPaidAmount(emptyOrderDraft())).toBeNull();
    expect(draftPaidAmount({ ...base, payments: [payment(1, "x")] })).toBeNull();
  });

  test("stock is deducted when payments reach the total in cents, or when one opts in, but never without a total", () => {
    expect(paymentsDeductStock([payment(1, "0.1"), payment(2, "0.2")], pen(0.3))).toBe(true);
    expect(paymentsDeductStock([payment(1, "9.99")], pen(10))).toBe(false);
    expect(paymentsDeductStock([payment(1, "1", { deductStockIfPartial: true })], pen(10))).toBe(true);
    expect(paymentsDeductStock([payment(1, "0", { deductStockIfPartial: true })], pen(10))).toBe(false);
    expect(paymentsDeductStock([payment(1, "-3", { deductStockIfPartial: true })], pen(10))).toBe(false);
    expect(paymentsDeductStock([payment(1, "10")], null)).toBe(false);
    expect(paymentsDeductStock([], pen(10))).toBe(false);
  });

  test("a quantity equal to the shown stock is not above it", () => {
    expect(exceedsShownStock([item(1, 10, { quantity: 3, shownStock: 3 })])).toBe(false);
    expect(exceedsShownStock([item(1, 10, { quantity: 3, shownStock: 3 }), item(2, 10, { quantity: 4, shownStock: 3 })])).toBe(true);
  });
});
