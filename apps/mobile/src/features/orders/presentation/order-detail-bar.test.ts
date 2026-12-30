import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { detailBarAction, linkButtons, linkMenuActions, nextStep } from "@mobile/features/orders/presentation/order-detail-bar";

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const orderId = "00000000-0000-4000-8000-000000000003";
const home = { method: "home", recipient: { name: "Ana", phone: "+51987654321" }, destination: { address: "Av. 1", district: "MIRAFLORES", province: "LIMA", districtCode: "150122", instructions: null },
  pricing: { deliveryPayment: "upfront", extraFee: null }, recordedBy: { kind: "seller", userId: "seller" } } as unknown as NonNullable<OrderAggregateResponse["delivery"]>;
const store = { ...home, method: "store" } as unknown as NonNullable<OrderAggregateResponse["delivery"]>;
const confirmed = (id: string, amount: number) => ({ id, orderId, status: "confirmed", amount: pen(amount), method: "digital_wallet",
  data: { confirmedAt: "2026-12-21T10:00:00.000Z", confirmedBy: { kind: "legacy" }, evidence: { kind: "manual" } } }) as const;
const reported = (id: string, reportedAt: string) => ({ id, orderId, status: "reported", currency: "PEN", amount: null, method: null,
  data: { receiptImageId: "00000000-0000-4000-8000-000000000098", reportedAt, amountMismatch: null } }) as const;

function order(change: Partial<OrderAggregateResponse> = {}): OrderAggregateResponse {
  return { id: orderId, number: 1017, status: "active", cancelled: false, deliveryStatus: "pending", delivery: home, stockDue: null,
    total: pen(25), paidAmount: pen(0), balanceDue: pen(25), payments: [], ...change } as OrderAggregateResponse;
}

describe("detailBarAction", () => {
  test("an unpaid order offers Registrar pago with what is left to collect", () => {
    expect(detailBarAction(order())).toEqual({ kind: "collect", firstPayment: true, amount: { label: "toCollect", amount: pen(25) } });
  });

  test("a reported payment comes first and names the oldest report", () => {
    const action = detailBarAction(order({ payments: [reported("b", "2026-12-21T11:00:00.000Z"), reported("a", "2026-12-21T10:00:00.000Z")] }));
    expect(action).toEqual({ kind: "review", paymentId: "a", amount: { label: "toReview", amount: pen(25) } });
  });

  test("a report outranks an allowed shipment", () => {
    expect(detailBarAction(order({ paidAmount: pen(25), balanceDue: pen(0), payments: [confirmed("p", 25), reported("r", "2026-12-21T10:00:00.000Z")] }))?.kind).toBe("review");
  });

  test("a paid order ships next and shows what was paid", () => {
    expect(detailBarAction(order({ paidAmount: pen(25), balanceDue: pen(0), payments: [confirmed("p", 25)] })))
      .toEqual({ kind: "fulfill", operation: "ship", enabled: true, amount: { label: "paid", amount: pen(25) } });
  });

  test("a partly paid order still ships from the bar and shows what is left", () => {
    expect(detailBarAction(order({ paidAmount: pen(10), balanceDue: pen(15) })))
      .toEqual({ kind: "fulfill", operation: "ship", enabled: true, amount: { label: "toCollect", amount: pen(15) } });
  });

  test("a store pickup and a shipped order deliver next", () => {
    expect(detailBarAction(order({ delivery: store, paidAmount: pen(25), balanceDue: pen(0) }))).toMatchObject({ kind: "fulfill", operation: "deliver" });
    expect(detailBarAction(order({ deliveryStatus: "shipped", paidAmount: pen(25), balanceDue: pen(0) }))).toMatchObject({ kind: "fulfill", operation: "deliver" });
  });

  test("a paid order waiting for stock shows the next step disabled", () => {
    const waiting = { kind: "waiting" as const, shortItems: [{ variantId: "00000000-0000-4000-8000-000000000002", available: 0 }] };
    expect(detailBarAction(order({ paidAmount: pen(25), balanceDue: pen(0), stockDue: waiting })))
      .toEqual({ kind: "fulfill", operation: "ship", enabled: false, amount: { label: "paid", amount: pen(25) } });
  });

  test("a balance with stock waiting collects first; Cobrar saldo after a payment", () => {
    const waiting = { kind: "waiting" as const, shortItems: [{ variantId: "00000000-0000-4000-8000-000000000002", available: 0 }] };
    expect(detailBarAction(order({ paidAmount: pen(10), balanceDue: pen(15), stockDue: waiting })))
      .toEqual({ kind: "collect", firstPayment: false, amount: { label: "toCollect", amount: pen(15) } });
  });

  test("completed and cancelled orders have no bar", () => {
    expect(detailBarAction(order({ status: "completed", deliveryStatus: "delivered", paidAmount: pen(25), balanceDue: pen(0) }))).toBeNull();
    expect(detailBarAction(order({ status: "cancelled", cancelled: true, payments: [reported("r", "2026-12-21T10:00:00.000Z")] }))).toBeNull();
  });

  test("a delivered and paid active order has nothing left for the bar", () => {
    expect(detailBarAction(order({ deliveryStatus: "delivered", paidAmount: pen(25), balanceDue: pen(0) }))).toBeNull();
  });
});

describe("nextStep", () => {
  test("names the payment reason while nothing is paid and hides other blocks", () => {
    expect(nextStep(order())).toEqual({ operation: "ship", reason: "PAYMENT_REQUIRED" });
    expect(nextStep(order({ deliveryStatus: "delivered", paidAmount: pen(25) }))).toBeNull();
    expect(nextStep(order({ cancelled: true }))).toBeNull();
  });
});

describe("link buttons", () => {
  test("print leads when the label can be printed, then send or copy", () => {
    expect(linkButtons("label", true)).toEqual(["print", "send"]);
    expect(linkButtons("label", false)).toEqual(["print", "copy"]);
  });

  test("an in-store sale leads with its ticket", () => {
    expect(linkButtons("ticket", true)).toEqual(["ticket", "send"]);
    expect(linkButtons("ticket", false)).toEqual(["ticket", "copy"]);
  });

  test("without a label: send and copy, or copy and share without a sendable contact", () => {
    expect(linkButtons(null, true)).toEqual(["send", "copy"]);
    expect(linkButtons(null, false)).toEqual(["copy", "share"]);
  });

  test("the menu adds only the link actions not on screen, then Abrir enlace", () => {
    expect(linkMenuActions(["send", "copy"])).toEqual(["share", "open"]);
    expect(linkMenuActions(["print", "send"])).toEqual(["copy", "share", "open"]);
    expect(linkMenuActions(["copy", "share"])).toEqual(["open"]);
  });
});
