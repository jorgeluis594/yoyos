import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { loadOrderLinkMessage, type LoadOrderLinkMessageDependencies } from "@core/src/features/orders/application/load-order-link-message";
import type { CompanyId, OrderId, UserId } from "@core/src/features/orders/domain/order";

const access = { companyId: "company" as CompanyId, userId: "seller" as UserId };
const input = { orderId: "order" as OrderId };
const order = { number: 1042 as never, cancelled: false, checkoutEnabledAt: new Date(0) };
const url = "https://kira.yoyos.lat/checkout/order";

function dependencies(over: Readonly<{ order?: typeof order | null; toReview?: boolean; entry?: "link" | "detail" }> = {}) {
  return {
    findOrder: vi.fn<LoadOrderLinkMessageDependencies["findOrder"]>(async () => ok(over.order === undefined ? order : over.order)),
    loadOrderReview: vi.fn<LoadOrderLinkMessageDependencies["loadOrderReview"]>(async () => ok({ status: {
      openForMessages: true, toReview: over.toReview ?? false, doubtfulCount: 0, pointCount: 0, entry: over.entry ?? "link", hasPreviousReview: false,
    } })),
    checkoutUrl: vi.fn<LoadOrderLinkMessageDependencies["checkoutUrl"]>(async () => ok(url)),
  };
}

test("the link message reports a due review, a cancelled order and a missing store link", async () => {
  expect(await loadOrderLinkMessage(input, access, dependencies())).toEqual(ok({ kind: "ready", number: 1042, url, reviewDue: false }));
  expect(await loadOrderLinkMessage(input, access, dependencies({ toReview: true }))).toEqual(ok({ kind: "ready", number: 1042, url, reviewDue: true }));
  // A review that is opened from the detail does not hold the link back.
  expect(await loadOrderLinkMessage(input, access, dependencies({ toReview: true, entry: "detail" }))).toMatchObject(ok({ reviewDue: false }));

  const cancelled = dependencies({ order: { ...order, cancelled: true } });
  expect(await loadOrderLinkMessage(input, access, cancelled)).toEqual(ok({ kind: "cancelled", number: 1042 }));
  expect(cancelled.loadOrderReview).not.toHaveBeenCalled();

  const noStore = dependencies();
  noStore.checkoutUrl.mockResolvedValue(err({ code: "SUBDOMAIN_REQUIRED", message: "x" }));
  expect(await loadOrderLinkMessage(input, access, noStore)).toEqual(ok({ kind: "store_link_required", number: 1042 }));
  expect(noStore.loadOrderReview).not.toHaveBeenCalled();
});

test("a missing or not enabled order is not found, and a failed read is passed on", async () => {
  for (const missing of [null, { ...order, checkoutEnabledAt: null as never }])
    expect(await loadOrderLinkMessage(input, access, dependencies({ order: missing }))).toMatchObject({ success: false, error: { code: "ORDER_NOT_FOUND" } });
  const failing = dependencies();
  failing.checkoutUrl.mockResolvedValue(err({ code: "PERSISTENCE_UNAVAILABLE", message: "x" }));
  expect(await loadOrderLinkMessage(input, access, failing)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
});
