import { expect, test } from "vitest";
import { confirmPayment, noticeAmountMismatch, parsePayment, parseRejectionReason, rejectPayment, reportPayment, voidPayment, type AmountMismatch, type ConfirmationActor, type ImageId, type PaymentMethodId, type RejectionReason, type WalletPaymentId } from "@core/src/features/orders/domain/payment";
import type { OrderId, PaymentId, UserId } from "@core/src/features/orders/domain/order";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const paymentId = id(1) as PaymentId;
const orderId = id(2) as OrderId;
const imageId = id(3) as ImageId;
const seller = "seller" as UserId;
const sellerActor: ConfirmationActor = { kind: "seller", userId: seller };
const reportedAt = new Date("2026-10-05T10:00:00Z");
const confirmedAt = new Date("2026-10-05T11:00:00Z");
const input = { id: paymentId, orderId, source: "buyer_report" as const, amount: { amount: 10.25, currency: "PEN" as const },
  method: "bank_transfer" as const, deductStockIfPartial: false, confirmedBy: sellerActor, confirmedAt };

test("report preserves evidence across retries and confirmation", () => {
  const reported = reportPayment({ id: paymentId, orderId, currency: "PEN", receiptImageId: imageId, reportedAt }, null);
  expect(reported).toMatchObject({ success: true, data: { status: "reported", amount: null, method: null,
    data: { receiptImageId: imageId, reportedAt } } });
  if (!reported.success) return;
  expect(reportPayment({ id: paymentId, orderId, currency: "PEN", receiptImageId: imageId, reportedAt: new Date() }, reported.data))
    .toEqual(reported);
  expect(reportPayment({ id: paymentId, orderId, currency: "PEN", receiptImageId: id(4) as ImageId, reportedAt }, reported.data))
    .toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
  expect(confirmPayment({ ...input, amount: { amount: 10.25, currency: "USD" } }, reported.data))
    .toMatchObject({ success: false, error: { code: "CURRENCY_MISMATCH" } });
  const confirmed = confirmPayment(input, reported.data);
  expect(confirmed).toMatchObject({ success: true, data: { status: "confirmed", amount: input.amount, method: "bank_transfer",
    data: { confirmedAt, confirmedBy: { kind: "seller", userId: seller }, evidence: { kind: "buyer_report", report: { receiptImageId: imageId, reportedAt } } } } });
  if (!confirmed.success) return;
  expect(reportPayment({ id: paymentId, orderId, currency: "PEN", receiptImageId: imageId, reportedAt }, confirmed.data))
    .toEqual(confirmed);
  expect(confirmPayment({ ...input, confirmedAt: new Date() }, confirmed.data)).toEqual(confirmed);
  expect(confirmPayment({ ...input, amount: { amount: 10, currency: "PEN" } }, confirmed.data))
    .toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
});

test("manual payment can be voided once while reports cannot", () => {
  const manual = confirmPayment({ ...input, source: "manual" }, null);
  expect(manual).toMatchObject({ success: true, data: { status: "confirmed", data: { evidence: { kind: "manual" } } } });
  if (!manual.success) return;
  const voidedAt = new Date("2026-10-06T10:00:00Z");
  const voided = voidPayment(manual.data, seller, voidedAt);
  expect(voided).toMatchObject({ success: true, data: { status: "voided", amount: input.amount,
    data: { confirmedAt, voidedAt, voidedBy: seller } } });
  if (!voided.success) return;
  expect(voidPayment(voided.data, "other" as UserId, new Date())).toEqual(voided);
  expect(confirmPayment({ ...input, source: "manual" }, voided.data)).toMatchObject({ success: false, error: { code: "INVALID_TRANSITION" } });
  const reported = reportPayment({ id: paymentId, orderId, currency: "PEN", receiptImageId: imageId, reportedAt }, null);
  if (reported.success) expect(voidPayment(reported.data, seller, voidedAt)).toMatchObject({ success: false, error: { code: "INVALID_TRANSITION" } });
  expect(confirmPayment(input, null)).toMatchObject({ success: false, error: { code: "PAYMENT_NOT_FOUND" } });
});

test("rejects malformed state combinations, dates and monetary precision", () => {
  const manual = confirmPayment({ ...input, source: "manual" }, null);
  if (!manual.success) return;
  for (const invalid of [
    { ...manual.data, status: "reported" },
    { ...manual.data, method: "card" },
    { ...manual.data, amount: null },
    { ...manual.data, data: { ...manual.data.data, confirmedAt: new Date("invalid") } },
    { ...manual.data, data: { ...manual.data.data, evidence: { kind: "buyer_report" } } },
  ]) expect(parsePayment(invalid)).toMatchObject({ success: false, error: { code: "INVALID_PAYMENT" } });
  expect(confirmPayment({ ...input, source: "manual", amount: { amount: 0.001, currency: "PEN" } }, null))
    .toMatchObject({ success: false, error: { code: "INVALID_PAYMENT" } });
  expect(confirmPayment({ ...input, source: "manual", amount: { amount: 0, currency: "PEN" } }, null))
    .toMatchObject({ success: false, error: { code: "INVALID_PAYMENT" } });
});

const rejection = { rejectedBy: seller, rejectedAt: new Date("2026-10-05T12:00:00Z"), reason: null };
const reported = () => {
  const result = reportPayment({ id: paymentId, orderId, currency: "PEN", receiptImageId: imageId, reportedAt }, null);
  if (!result.success) throw new Error("Expected report");
  return result.data;
};
const rejected = () => {
  const result = rejectPayment(reported(), rejection);
  if (!result.success) throw new Error("Expected rejection");
  return result.data;
};

test("rejects a reported payment keeping its receipt and an optional trimmed reason", () => {
  const reason = parseRejectionReason("  El monto no coincide  ");
  expect(reason).toEqual({ success: true, data: "El monto no coincide" });
  if (!reason.success) return;
  expect(rejectPayment(reported(), { ...rejection, reason: reason.data })).toEqual({ success: true, data: {
    id: paymentId, orderId, status: "rejected", currency: "PEN", amount: null, method: null,
    data: { report: { receiptImageId: imageId, reportedAt }, rejectedAt: rejection.rejectedAt, rejectedBy: seller, reason: "El monto no coincide" } } });
});

test("treats an empty rejection reason as no reason", () => {
  expect(parseRejectionReason("   ")).toEqual({ success: true, data: null });
  expect(parseRejectionReason(null)).toEqual({ success: true, data: null });
});

test("refuses a rejection reason longer than 200 characters", () => {
  expect(parseRejectionReason("a".repeat(200))).toMatchObject({ success: true });
  expect(parseRejectionReason(` ${"a".repeat(201)} `)).toMatchObject({ success: false, error: { code: "INVALID_PAYMENT" } });
});

test("returns an already rejected payment unchanged with its original reason", () => {
  const first = rejectPayment(reported(), { ...rejection, reason: "Primero" as RejectionReason });
  if (!first.success) throw new Error("Expected rejection");
  expect(rejectPayment(first.data, { ...rejection, rejectedAt: new Date(), reason: "Otro" as RejectionReason })).toEqual(first);
});

test("refuses to reject a confirmed or voided payment", () => {
  const confirmed = confirmPayment(input, reported());
  if (!confirmed.success) throw new Error("Expected confirmation");
  expect(rejectPayment(confirmed.data, rejection)).toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
  const voided = voidPayment(confirmed.data, seller, new Date());
  if (!voided.success) throw new Error("Expected void");
  expect(rejectPayment(voided.data, rejection)).toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
});

test("refuses to confirm a rejected payment", () => {
  expect(confirmPayment(input, rejected())).toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
});

test("replaying a buyer report whose payment was rejected returns it without writing", () => {
  expect(reportPayment({ id: paymentId, orderId, currency: "PEN", receiptImageId: imageId, reportedAt: new Date() }, rejected()))
    .toEqual({ success: true, data: rejected() });
});

test("refuses a buyer report with the id of a rejected payment and another receipt", () => {
  expect(reportPayment({ id: paymentId, orderId, currency: "PEN", receiptImageId: id(4) as ImageId, reportedAt }, rejected()))
    .toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
});

test("refuses to void a rejected payment with INVALID_TRANSITION", () => {
  expect(voidPayment(rejected(), seller, new Date())).toMatchObject({ success: false, error: { code: "INVALID_TRANSITION" } });
});

const walletPayment = { id: id(30) as WalletPaymentId, code: "482", occurredAt: new Date("2026-10-05T10:59:00Z") };
const walletInput = { ...input, amount: { amount: 10.25, currency: "PEN" as const }, method: "digital_wallet" as const, walletProvider: "yape" as const,
  confirmedBy: { kind: "system" } as ConfirmationActor, walletPayment };

test("confirms a report with the system actor and the read payment reference", () => {
  const confirmed = confirmPayment(walletInput, reported());
  expect(confirmed).toMatchObject({ success: true, data: { status: "confirmed", walletProvider: "yape",
    data: { confirmedBy: { kind: "system" }, walletPayment, evidence: { kind: "buyer_report" } } } });
  if (confirmed.success) expect(parsePayment(confirmed.data)).toEqual(confirmed);
  const plin = confirmPayment({ ...walletInput, walletPayment: { ...walletPayment, code: null } }, reported());
  expect(plin).toMatchObject({ success: true, data: { data: { walletPayment: { code: null } } } });
});

test("replaying a confirmation with the same read payment returns the stored payment", () => {
  const confirmed = confirmPayment(walletInput, reported());
  if (!confirmed.success) throw new Error("Expected confirmation");
  expect(confirmPayment({ ...walletInput, confirmedAt: new Date() }, confirmed.data)).toEqual(confirmed);
});

test("confirming with another read payment after a confirmation is a conflict", () => {
  const confirmed = confirmPayment(walletInput, reported());
  if (!confirmed.success) throw new Error("Expected confirmation");
  expect(confirmPayment({ ...walletInput, walletPayment: { ...walletPayment, id: id(31) as WalletPaymentId } }, confirmed.data))
    .toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
  expect(confirmPayment({ ...walletInput, walletPayment: undefined, confirmedBy: sellerActor }, confirmed.data))
    .toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
});

test("parses stored confirmations without a read payment reference", () => {
  const confirmed = confirmPayment(input, reported());
  if (!confirmed.success) throw new Error("Expected confirmation");
  expect(confirmed.data.data).not.toHaveProperty("walletPayment");
  expect(parsePayment(confirmed.data)).toEqual(confirmed);
  const legacy = { ...confirmed.data, data: { ...confirmed.data.data, confirmedBy: { kind: "legacy" } } };
  expect(parsePayment(legacy)).toMatchObject({ success: true });
  expect(parsePayment({ ...confirmed.data, data: { ...confirmed.data.data, walletPayment: { id: "not-a-uuid", code: null, occurredAt: new Date() } } }))
    .toMatchObject({ success: false, error: { code: "INVALID_PAYMENT" } });
});

const notice: AmountMismatch = { provider: "yape", amount: { amount: 20, currency: "PEN" }, code: null, occurredAt: new Date("2026-10-05T10:30:00Z") };
const pendingReport = () => {
  const reported = reportPayment({ id: paymentId, orderId, currency: "PEN", receiptImageId: imageId, reportedAt }, null);
  if (!reported.success) throw new Error("Invalid fixture");
  return reported.data;
};
const noticedReport = () => {
  const noticed = noticeAmountMismatch(pendingReport(), notice);
  if (!noticed.success) throw new Error("Invalid fixture");
  return noticed.data;
};

test("parses a report with and without the notice and refuses extra fields", () => {
  const base = { id: paymentId, orderId, status: "reported", currency: "PEN", amount: null, method: null, data: { receiptImageId: imageId, reportedAt } };
  expect(parsePayment(base).success).toBe(true);
  expect(parsePayment({ ...base, data: { ...base.data, amountMismatch: notice } }).success).toBe(true);
  expect(parsePayment({ ...base, data: { ...base.data, amountMismatch: { ...notice, code: "482" } } }).success).toBe(true);
  expect(parsePayment({ ...base, data: { ...base.data, amountMismatch: { ...notice, sender: "Ana" } } }).success).toBe(false);
  expect(parsePayment({ ...base, data: { ...base.data, amountMismatch: { ...notice, code: "bad code" } } }).success).toBe(false);
  expect(parsePayment({ ...base, data: { ...base.data, extra: 1 } }).success).toBe(false);
});

test("noticeAmountMismatch adds the notice to a pending report", () => {
  expect(noticeAmountMismatch(pendingReport(), notice)).toMatchObject({ success: true,
    data: { status: "reported", data: { receiptImageId: imageId, reportedAt, amountMismatch: notice } } });
});

test("noticeAmountMismatch refuses a decided report, a noticed report and another currency", () => {
  const confirmed = confirmPayment(input, pendingReport());
  const rejected = rejectPayment(pendingReport(), { rejectedBy: seller, rejectedAt: confirmedAt, reason: null });
  if (!confirmed.success || !rejected.success) throw new Error("Invalid fixture");
  expect(noticeAmountMismatch(confirmed.data, notice)).toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
  expect(noticeAmountMismatch(rejected.data, notice)).toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
  expect(noticeAmountMismatch(noticedReport(), notice)).toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
  expect(noticeAmountMismatch(pendingReport(), { ...notice, amount: { amount: 20, currency: "USD" } }))
    .toMatchObject({ success: false, error: { code: "CURRENCY_MISMATCH" } });
});

test("approving, picking or rejecting a noticed report keeps no notice on the decided payment", () => {
  const approved = confirmPayment(input, noticedReport());
  const picked = confirmPayment({ ...input, confirmedBy: { kind: "system" },
    walletPayment: { id: id(5) as WalletPaymentId, code: null, occurredAt: notice.occurredAt } }, noticedReport());
  const rejected = rejectPayment(noticedReport(), { rejectedBy: seller, rejectedAt: confirmedAt, reason: null });
  for (const decided of [approved, picked]) {
    expect(decided).toMatchObject({ success: true, data: { data: { evidence: { kind: "buyer_report", report: { receiptImageId: imageId, reportedAt } } } } });
    if (decided.success && decided.data.data.evidence.kind === "buyer_report")
      expect(Object.keys(decided.data.data.evidence.report).sort()).toEqual(["receiptImageId", "reportedAt"]);
  }
  expect(rejected).toMatchObject({ success: true, data: { status: "rejected", data: { report: { receiptImageId: imageId, reportedAt } } } });
  if (rejected.success && rejected.data.status === "rejected") expect(Object.keys(rejected.data.data.report).sort()).toEqual(["receiptImageId", "reportedAt"]);
});

const walletMethod = { id: id(20) as PaymentMethodId, name: "Yape Rosa", kind: "digital_wallet" as const, provider: "Yape", holder: "Rosa Quispe" };
const cashMethod = { id: id(21) as PaymentMethodId, name: "Efectivo", kind: "cash" as const };
const manual = { ...input, source: "manual" as const };

test("confirms a payment with a listed method keeping its id and a copy of its name and data", () => {
  const confirmed = confirmPayment({ ...manual, method: "digital_wallet", walletProvider: "yape", paymentMethod: walletMethod }, null);
  expect(confirmed).toMatchObject({ success: true, data: { status: "confirmed", method: "digital_wallet", walletProvider: "yape", paymentMethod: walletMethod } });
});

test("records cash as the payment kind of a cash method", () => {
  const confirmed = confirmPayment({ ...manual, method: "cash", paymentMethod: cashMethod }, null);
  expect(confirmed).toMatchObject({ success: true, data: { method: "cash", paymentMethod: cashMethod } });
  expect(confirmPayment({ ...manual, method: "cash", walletProvider: "yape", paymentMethod: cashMethod }, null))
    .toMatchObject({ success: false, error: { code: "INVALID_PAYMENT" } });
});

test("replays a confirmed payment with the same method id even after the method was renamed", () => {
  const first = confirmPayment({ ...manual, method: "digital_wallet", walletProvider: "yape", paymentMethod: walletMethod }, null);
  if (!first.success) throw new Error("Invalid fixture");
  const renamed = { ...walletMethod, name: "Yape nuevo", holder: "Otra persona" };
  expect(confirmPayment({ ...manual, method: "digital_wallet", walletProvider: "plin", paymentMethod: renamed }, first.data)).toEqual(first);
});

test("replays a listed payment after its method's provider changed", () => {
  const first = confirmPayment({ ...manual, method: "digital_wallet", walletProvider: "yape", paymentMethod: walletMethod }, null);
  if (!first.success) throw new Error("Invalid fixture");
  expect(confirmPayment({ ...manual, method: "digital_wallet", paymentMethod: walletMethod }, first.data)).toEqual(first);
});

test("treats the same payment id with another method id as a conflict", () => {
  const first = confirmPayment({ ...manual, method: "digital_wallet", walletProvider: "yape", paymentMethod: walletMethod }, null);
  if (!first.success) throw new Error("Invalid fixture");
  const other = { ...walletMethod, id: id(22) as PaymentMethodId };
  expect(confirmPayment({ ...manual, method: "digital_wallet", walletProvider: "yape", paymentMethod: other }, first.data))
    .toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
  expect(confirmPayment({ ...manual, method: "digital_wallet", walletProvider: "yape" }, first.data))
    .toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
});

test("keeps the method copy when a payment is voided", () => {
  const first = confirmPayment({ ...manual, method: "cash", paymentMethod: cashMethod }, null);
  if (!first.success) throw new Error("Invalid fixture");
  expect(voidPayment(first.data, seller, new Date())).toMatchObject({ success: true, data: { status: "voided", paymentMethod: cashMethod } });
});

test("refuses a copied method whose kind differs from the payment kind", () => {
  expect(confirmPayment({ ...manual, method: "bank_transfer", paymentMethod: walletMethod }, null)).toMatchObject({ success: false, error: { code: "INVALID_PAYMENT" } });
});

test("refuses cash without the copy of the method that received it", () => {
  expect(confirmPayment({ ...manual, method: "cash" }, null)).toMatchObject({ success: false, error: { code: "INVALID_PAYMENT" } });
});

test("a card payment requires a listed method", () => {
  const stored = { id: paymentId, orderId, status: "confirmed", amount: input.amount, method: "card", deductStockIfPartial: false,
    data: { confirmedAt, confirmedBy: sellerActor, evidence: { kind: "manual" } } };
  expect(parsePayment(stored)).toMatchObject({ success: false, error: { code: "INVALID_PAYMENT" } });
  expect(parsePayment({ ...stored, paymentMethod: { id: id(9), name: "Tarjeta", kind: "card" } })).toMatchObject({ success: true, data: { method: "card" } });
});
