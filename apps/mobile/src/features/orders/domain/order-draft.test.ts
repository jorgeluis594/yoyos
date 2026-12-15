import { addDraftItem, catalogVariantPricing, newDraftItem, changeDraftQuantity, draftPaidAmount, emptyOrderDraft, exceedsShownStock, paymentsDeductStock, paymentsOverLeft, prepareOrder, removeDraftItem } from "@mobile/features/orders/domain/order-draft";
import type { Currency } from "@shared/money";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const item = (n: number, amount: number, currency: Currency = "PEN", stock = 3) => ({
  variantId: id(n), productName: `Product ${n}`, variantAttributes: {}, sku: null,
  shownUnitPrice: { amount, currency }, shownStock: stock, quantity: 1,
});

test("cart keeps its ID while quantities change, and sends only references", () => {
  const first = addDraftItem(emptyOrderDraft(), item(1, 0.1), () => id(9));
  expect(first.success).toBe(true);
  if (!first.success) return;
  expect(addDraftItem(first.data, item(1, 0.1), () => id(8)).success).toBe(false);
  const changed = changeDraftQuantity(first.data, id(1), 3);
  expect(changed.success).toBe(true);
  if (!changed.success) return;
  expect(prepareOrder(changed.data)).toEqual({ success: true, data: {
    request: { id: id(9), items: [{ variantId: id(1), quantity: 3 }] },
    shownTotal: { amount: 0.3, currency: "PEN" },
  } });
  expect(removeDraftItem(changed.data, id(1))).toMatchObject({ kind: "empty", id: id(9) });
});

test("cart allows pending orders beyond stock but rejects invalid quantities and mixed currencies", () => {
  expect(addDraftItem(emptyOrderDraft(), item(1, 1, "PEN", 0), () => id(9)).success).toBe(true);
  const first = addDraftItem(emptyOrderDraft(), item(1, 1), () => id(9));
  expect(first.success).toBe(true);
  if (!first.success) return;
  expect(changeDraftQuantity(first.data, id(1), 4).success).toBe(true);
  expect(changeDraftQuantity(first.data, id(1), 0).success).toBe(false);
  expect(addDraftItem(first.data, item(2, 1, "USD"), () => id(8)).success).toBe(false);
});

test("complete draft validates payment identity and amount while preserving separate delivery intent", () => {
  const first = addDraftItem(emptyOrderDraft(), item(1, 10), () => id(9));
  if (!first.success) throw new Error("Invalid fixture");
  const payment = { paymentId: id(5), amount: "4.50", method: "bank_transfer" as const, deductStockIfPartial: false };
  const draft = { ...first.data, payments: [payment], deliverImmediately: false };
  expect(prepareOrder(draft)).toMatchObject({ success: true, data: { request: { payments: [{ paymentId: id(5),
    amount: { amount: 4.5, currency: "PEN" }, method: "bank_transfer", deductStockIfPartial: false }], deliverImmediately: false } } });
  expect(prepareOrder({ ...draft, payments: [{ ...payment, amount: "9,50" }] }))
    .toMatchObject({ success: true, data: { request: { payments: [{ amount: { amount: 9.5, currency: "PEN" } }] } } });
  expect(prepareOrder({ ...draft, payments: [{ ...payment, amount: "10,501" }] })).toMatchObject({ success: false });
  expect(prepareOrder({ ...draft, payments: [payment, payment] })).toMatchObject({ success: false });
  expect(prepareOrder({ ...draft, payments: [{ ...payment, amount: "-1" }] })).toMatchObject({ success: false });
  expect(changeDraftQuantity({ ...draft, payments: [{ ...payment, amount: "" }] }, id(1), 2)).toMatchObject({ success: true });
});

test("pending draft with expectedPrice null parses and syncs", () => {
  const first = addDraftItem(emptyOrderDraft(), item(1, 50), () => id(9));
  if (!first.success) throw new Error("Invalid fixture");
  const ratedDelivery = { expectedPrice: null, delivery: { method: "home" as const, rateId: id(6), recipient: { name: "Ana", phone: "999", identity: { kind: "absent" as const } },
    destination: { districtCode: "150122", address: "Calle 123", instructions: null } } };
  expect(prepareOrder({ ...first.data, ratedDelivery })).toEqual({ success: true, data: {
    request: { id: id(9), items: [{ variantId: id(1), quantity: 1 }], delivery: ratedDelivery }, shownTotal: { amount: 50, currency: "PEN" } } });
  expect(prepareOrder({ ...first.data, ratedDelivery: { ...ratedDelivery, delivery: { method: "store" as const, recipient: ratedDelivery.delivery.recipient } } })).toMatchObject({ success: false });
});

test("rated creation reviews one full delivery price and keeps only its selected rate", () => {
  const first = addDraftItem(emptyOrderDraft(), item(1, 50), () => id(9));
  if (!first.success) throw new Error("Invalid fixture");
  const ratedDelivery = { expectedPrice: { amount: 8, currency: "PEN" as const }, delivery: {
    method: "home" as const, rateId: id(6), recipient: { name: "Ana", phone: "999", identity: { kind: "absent" as const } },
    destination: { districtCode: "150122", address: "Calle 123", instructions: null },
  } };
  const draft = { ...first.data, ratedDelivery };
  expect(prepareOrder(draft)).toEqual({ success: true, data: {
    request: { id: id(9), items: [{ variantId: id(1), quantity: 1 }], delivery: ratedDelivery },
    shownTotal: { amount: 58, currency: "PEN" },
  } });
  expect(prepareOrder({ ...draft, ratedDelivery: { ...ratedDelivery, expectedPrice: { amount: 0, currency: "PEN" } } }))
    .toMatchObject({ success: true, data: { shownTotal: { amount: 50, currency: "PEN" } } });
  expect(prepareOrder({ ...draft, ratedDelivery: { ...ratedDelivery, expectedPrice: { amount: 8.001, currency: "PEN" } } })).toMatchObject({ success: false });
  expect(prepareOrder({ ...draft, ratedDelivery: { ...ratedDelivery, expectedPrice: { amount: 8, currency: "USD" } } })).toMatchObject({ success: false });
  expect(prepareOrder({ ...draft, ratedDelivery: { ...ratedDelivery, delivery: { ...ratedDelivery.delivery,
    destination: { ...ratedDelivery.delivery.destination, districtCode: "999999" } } } })).toMatchObject({ success: false });
  const changed = changeDraftQuantity(draft, id(1), 2);
  expect(changed.success && prepareOrder(changed.data)).toMatchObject({ success: true, data: { shownTotal: { amount: 108, currency: "PEN" } } });
  const pickup = { expectedPrice: { amount: 0, currency: "PEN" as const }, delivery: {
    method: "store" as const, recipient: ratedDelivery.delivery.recipient,
  } };
  expect(prepareOrder({ ...draft, ratedDelivery: pickup })).toMatchObject({ success: true, data: { shownTotal: { amount: 50, currency: "PEN" } } });
  expect(prepareOrder({ ...draft, ratedDelivery: { ...pickup, expectedPrice: { amount: 1, currency: "PEN" } } })).toMatchObject({ success: false });
});

test.each([true, false])("new drafts reject manual delivery instead of silently omitting it (charge: %s)", (charge) => {
  const first = addDraftItem(emptyOrderDraft(), item(1, 10), () => id(9));
  if (!first.success) throw new Error("Invalid fixture");
  const manual = { ...first.data, delivery: { method: "store", name: "Ana", phone: "999", documentType: "absent", document: "",
    courierId: "", agency: "", address: "", district: "", instructions: "", charge } };
  expect(prepareOrder(manual)).toMatchObject({ success: false, error: { code: "INVALID_CART" } });
  expect(prepareOrder({ ...manual, ratedDelivery: { expectedPrice: { amount: 0, currency: "PEN" },
    delivery: { method: "store", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } } } } })).toMatchObject({ success: false });
});


test("replacing the last cart item preserves the order and payment identities", () => {
  const first = addDraftItem(emptyOrderDraft(), item(1, 10), () => id(9));
  if (!first.success) throw new Error("Invalid fixture");
  const payments = [{ paymentId: id(5), amount: "4.50", method: "bank_transfer" as const, deductStockIfPartial: false }];
  const emptied = removeDraftItem({ ...first.data, payments }, id(1));
  expect(emptied).toMatchObject({ kind: "empty", id: id(9), payments });
  const newId = jest.fn(() => id(8));
  const replaced = addDraftItem(emptied, item(2, 12), newId);
  expect(newId).not.toHaveBeenCalled();
  if (!replaced.success) throw new Error("Expected replacement");
  expect(prepareOrder(replaced.data)).toMatchObject({ success: true, data: {
    request: { id: id(9), items: [{ variantId: id(2), quantity: 1 }], payments: [{ paymentId: id(5) }] },
    shownTotal: { amount: 12, currency: "PEN" },
  } });
});

test("prepareOrder sends a valid scheduled dispatch date and omits it when absent or invalid", () => {
  const added = addDraftItem(emptyOrderDraft(), item(1, 10), () => id(9));
  if (!added.success) throw new Error("Expected item");
  expect(prepareOrder({ ...added.data, scheduledDispatchDate: "2026-10-20" })).toMatchObject({ success: true, data: { request: { scheduledDispatchDate: "2026-10-20" } } });
  const plain = prepareOrder(added.data);
  expect(plain.success && "scheduledDispatchDate" in plain.data.request).toBe(false);
  expect(prepareOrder({ ...added.data, scheduledDispatchDate: "2026-02-30" }).success).toBe(false);
});

describe("stock at creation", () => {
  const payment = (amount: string, deductStockIfPartial = false) => ({ paymentId: id(5), amount, method: "bank_transfer" as const, deductStockIfPartial });
  const total = { amount: 10, currency: "PEN" as const };

  test("payments deduct stock when they cover the total or any opts into partial deduction", () => {
    expect(paymentsDeductStock([payment("10")], total)).toBe(true);
    expect(paymentsDeductStock([payment("4.5"), { ...payment("5.5"), paymentId: id(6) }], total)).toBe(true);
    expect(paymentsDeductStock([payment("4,5", true)], total)).toBe(true);
    expect(paymentsDeductStock([payment("9.99")], total)).toBe(false);
  });

  test("no payments and invalid amounts do not deduct stock", () => {
    expect(paymentsDeductStock([], total)).toBe(false);
    expect(paymentsDeductStock([payment("")], total)).toBe(false);
    expect(paymentsDeductStock([payment("abc", true)], total)).toBe(false);
    expect(paymentsDeductStock([payment("-10")], total)).toBe(false);
    expect(paymentsDeductStock([payment("10")], null)).toBe(false);
  });

  test("a quantity above the shown stock is detected", () => {
    expect(exceedsShownStock([{ ...item(1, 1, "PEN", 3), quantity: 3 }])).toBe(false);
    expect(exceedsShownStock([{ ...item(1, 1, "PEN", 3), quantity: 4 }])).toBe(true);
    expect(exceedsShownStock([{ ...item(1, 1, "PEN", 0), quantity: 1 }])).toBe(true);
  });
});

test("a draft whose payments exceed the total is invalid", () => {
  const first = addDraftItem(emptyOrderDraft(), item(1, 10), () => id(9));
  if (!first.success) throw new Error("Invalid fixture");
  const pay = (paymentId: string, amount: string) => ({ paymentId, amount, method: "bank_transfer" as const, deductStockIfPartial: false });
  const draft = { ...first.data, deliverImmediately: false };
  expect(prepareOrder({ ...draft, payments: [pay(id(5), "10")] })).toMatchObject({ success: true });
  expect(prepareOrder({ ...draft, payments: [pay(id(5), "4.50"), pay(id(6), "5.50")] })).toMatchObject({ success: true });
  expect(prepareOrder({ ...draft, payments: [pay(id(5), "10.01")] })).toMatchObject({ success: false });
  expect(prepareOrder({ ...draft, payments: [pay(id(5), "4.50"), pay(id(6), "5.51")] })).toMatchObject({ success: false });
  expect(prepareOrder({ ...draft, payments: [pay(id(5), "0.1"), pay(id(6), "0.2"), pay(id(7), "9.7")] })).toMatchObject({ success: true });
});

test("lists each payment above what the earlier ones leave, with the amount left", () => {
  const pay = (paymentId: string, amount: string) => ({ paymentId, amount, method: "bank_transfer" as const, deductStockIfPartial: false });
  const total = { amount: 55, currency: "PEN" } as const;
  expect(paymentsOverLeft([pay(id(5), "40"), pay(id(6), "20")], total)).toEqual([{ paymentId: id(6), left: { amount: 15, currency: "PEN" } }]);
  expect(paymentsOverLeft([pay(id(5), "40"), pay(id(6), "15")], total)).toEqual([]);
  expect(paymentsOverLeft([pay(id(5), "abc"), pay(id(6), "55")], total)).toEqual([]);
});

test("the paid amount of a draft counts payments above the items total", () => {
  const first = addDraftItem(emptyOrderDraft(), item(1, 10), () => id(9));
  if (!first.success) throw new Error("Invalid fixture");
  const draft = { ...first.data, deliverImmediately: false, payments: [{ paymentId: id(5), amount: "5", method: "bank_transfer" as const, deductStockIfPartial: false },
    { paymentId: id(6), amount: "13", method: "bank_transfer" as const, deductStockIfPartial: false }] };
  expect(prepareOrder(draft)).toMatchObject({ success: false });
  expect(draftPaidAmount(draft)).toEqual({ amount: 18, currency: "PEN" });
});

test("a draft line follows the volume price of its quantity: 12 units show 8.00 and 96.00, 9 show 10.00 and 90.00", () => {
  const pricing = catalogVariantPricing("PEN", { price: 10, volumePrices: [{ minQuantity: 10, unitPrice: 8 }] });
  const first = addDraftItem(emptyOrderDraft(), newDraftItem({ variantId: id(1), productName: "Polo", variantAttributes: {}, sku: null, shownStock: 20, quantity: 1 }, pricing), () => id(9));
  if (!first.success) throw new Error("Invalid fixture");
  expect(first.data.items[0]?.shownUnitPrice).toEqual({ amount: 10, currency: "PEN" });
  const twelve = changeDraftQuantity(first.data, id(1), 12);
  expect(twelve).toMatchObject({ success: true, data: { items: [{ shownUnitPrice: { amount: 8, currency: "PEN" } }] } });
  if (!twelve.success) return;
  expect(prepareOrder(twelve.data)).toMatchObject({ success: true, data: { shownTotal: { amount: 96, currency: "PEN" } } });
  const nine = changeDraftQuantity(twelve.data, id(1), 9);
  expect(nine.success && prepareOrder(nine.data)).toMatchObject({ success: true, data: { shownTotal: { amount: 90, currency: "PEN" } } });
});

test("builds a new sale submission with the chosen method id or the catalog choice", () => {
  const first = addDraftItem(emptyOrderDraft(), item(1, 10), () => id(9));
  if (!first.success) throw new Error("Invalid fixture");
  const listed = { paymentId: id(5), amount: "4.50", paymentMethodId: id(70), methodName: "Yape Rosa", deductStockIfPartial: false };
  const catalog = { paymentId: id(6), amount: "2", method: "digital_wallet" as const, walletProvider: "plin" as const, deductStockIfPartial: true };
  const prepared = prepareOrder({ ...first.data, payments: [listed, catalog] });
  expect(prepared).toMatchObject({ success: true });
  if (!prepared.success) return;
  expect(prepared.data.request.payments).toEqual([
    { paymentId: id(5), amount: { amount: 4.5, currency: "PEN" }, paymentMethodId: id(70), deductStockIfPartial: false },
    { paymentId: id(6), amount: { amount: 2, currency: "PEN" }, method: "digital_wallet", walletProvider: "plin", deductStockIfPartial: true },
  ]);
  expect(prepareOrder({ ...first.data, payments: [{ ...listed, paymentMethodId: "not-an-id" }] })).toMatchObject({ success: false });
});
