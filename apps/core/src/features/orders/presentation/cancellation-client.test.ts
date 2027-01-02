import { afterEach, expect, test, vi } from "vitest";
import { err } from "@shared/functional";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { createQueryClient } from "@core/app/lib/query-client";
import { readOrderCheck, verifyCancellation, type CancellationUiState } from "@core/src/features/orders/presentation/cancellation-client";
const id = "00000000-0000-4000-8000-000000000001";
const money = { amount: 10, currency: "PEN" as const };
const read = () => readOrderCheck(createQueryClient(), id, "cancellation");
afterEach(() => vi.unstubAllGlobals());
function order(): OrderAggregateResponse {
  return { id, companyId: id, sellerId: "seller", revisions: { items: "A".repeat(43) }, number: 1001, buyerContact: null, buyer: null, source: "manual", checkoutEnabledAt: null, checkoutConfirmedAt: null,
    createdAt: "2026-10-07T10:00:00Z", scheduledDispatchDate: null, shippedAt: null, deliveredAt: null, deliveredBy: null, shippedByVoucher: null, completedAt: null, cancelledAt: null, stockDeductedAt: null, status: "active", cancelled: false,
    deliveryStatus: "pending", stockDeducted: false, stockDue: null, delivery: null, payments: [], items: [{ id, variantId: id, productName: "Item", variantAttributes: {}, sku: null, quantity: 1, unitPrice: money, subtotal: money, mentionedPrice: null }],
    total: money, itemsTotal: money, deliveryCost: { ...money, amount: 0 }, deliveryCharge: { ...money, amount: 0 }, extraFeeCharge: { ...money, amount: 0 },
    paymentStatus: "pending", paidAmount: { ...money, amount: 0 }, balanceDue: money, overpaidAmount: { ...money, amount: 0 }, taxSubmissionLock: null, billing: null };
}

test.each(["cancelled", "active", "shipped"] as const)("verification resolves %s with one read", async state => {
  const data: OrderAggregateResponse = state === "cancelled" ? { ...order(), cancelled: true, status: "cancelled" }
    : state === "shipped" ? { ...order(), deliveryStatus: "shipped", stockDeducted: true } : order();
  const fetcher = vi.fn(async () => Response.json(data));
  vi.stubGlobal("fetch", fetcher);
  const result = verifyCancellation(id, { code: "INTERNAL_ERROR", message: "Response lost" }, await read());
  expect(result).toMatchObject({ operation: "cancellation", orderId: id, outcome: { kind: state === "cancelled" ? "confirmed" : "failed", order: data } });
  expect(fetcher).toHaveBeenCalledOnce();
});

test("unavailability stays uncertain but absence remains a known failure", () => {
  expect(verifyCancellation(id, { code: "INTERNAL_ERROR", message: "Lost" }, err({ code: "INTERNAL_ERROR", message: "Offline" })))
    .toMatchObject({ outcome: { kind: "uncertain" } });
  expect(verifyCancellation(id, { code: "INTERNAL_ERROR", message: "Lost" }, err({ code: "ORDER_NOT_FOUND", message: "Missing" })))
    .toMatchObject({ outcome: { kind: "failed", error: { code: "ORDER_NOT_FOUND" } } });
});

test.each(["other_id", "cancelled_shipped", "malformed"])("rejects %s read response", async variant => {
  const body = variant === "other_id" ? { ...order(), id: "00000000-0000-4000-8000-000000000002" }
    : variant === "cancelled_shipped" ? { ...order(), cancelled: true, status: "cancelled", deliveryStatus: "shipped" } : {};
  vi.stubGlobal("fetch", async () => Response.json(body));
  expect(await read()).toMatchObject({ success: false, error: { code: "INTERNAL_ERROR" } });
});

test("a failed conflict reload preserves the definitive rejection without inventing a state", () => {
  expect(verifyCancellation(id, { code: "INVALID_TRANSITION", message: "Dispatched" }, err({ code: "INTERNAL_ERROR", message: "Offline" })))
    .toMatchObject({ outcome: { kind: "failed", error: { code: "INVALID_TRANSITION" }, refreshFailed: true } });
});

test("a missing order is told apart from a read that failed", async () => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
  expect(await read()).toMatchObject({ success: false, error: { code: "ORDER_NOT_FOUND" } });
  vi.stubGlobal("fetch", async () => new Response("", { status: 503 }));
  expect(await read()).toMatchObject({ success: false, error: { code: "INTERNAL_ERROR" } });
});

test("UI state prevents mixed busy and uncertain data", () => {
  const busy: CancellationUiState = { kind: "submitting", orderId: id };
  // @ts-expect-error Busy states require an order identity.
  const missing: CancellationUiState = { kind: "submitting" };
  // @ts-expect-error Failed states cannot carry uncertain-only data.
  const mixed: CancellationUiState = { kind: "failed", error: { code: "INTERNAL_ERROR", message: "Failed" }, orderId: id };
  expect(busy.kind).toBe("submitting"); void [missing, mixed];
});
