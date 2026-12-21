import { err, ok } from "@shared/functional";
import { loadChatOrders } from "@mobile/features/whatsapp/application/load-chat-orders";
import type { ChatOrders } from "@mobile/features/whatsapp/domain/chat-orders";

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const strip = (number: number) => ({ id: `o${number}`, number, total: money(10), paymentStatus: "pending" as const, balanceDue: money(10) });
const answer = (marks: [string, number][], orderInProgress: ChatOrders["orderInProgress"] = null): ChatOrders => ({
  marks: new Map(marks.map(([id, number]) => [id, { kind: "created" as const, orderId: `o${number}`, number }])), orderInProgress,
});
const ids = (count: number) => Array.from({ length: count }, (_, n) => `m${n}`);

test("asks nothing when there are no ids", async () => {
  const findChatOrders = jest.fn();
  expect(await loadChatOrders({ api: { findChatOrders } })([])).toEqual(ok({ orders: { marks: new Map(), orderInProgress: null }, failed: new Set() }));
  expect(findChatOrders).not.toHaveBeenCalled();
});

test("asks in batches of 100 and takes the strip from the first batch", async () => {
  const findChatOrders = jest.fn()
    .mockResolvedValueOnce(ok(answer([["m0", 1048]], strip(1048))))
    .mockResolvedValueOnce(ok(answer([["m100", 1042]], strip(1042))));
  const loaded = await loadChatOrders({ api: { findChatOrders } })(ids(101));
  expect(findChatOrders.mock.calls.map(([batch]) => (batch as unknown[]).length)).toEqual([100, 1]);
  expect(loaded).toMatchObject({ success: true, data: { orders: { orderInProgress: { number: 1048 } }, failed: new Set() } });
  expect(loaded.success && [...loaded.data.orders.marks.keys()]).toEqual(["m0", "m100"]);
});

test("a failed first batch fails the load and logs only the error code", async () => {
  const findChatOrders = jest.fn(async () => err({ code: "NETWORK_ERROR" as const, message: "offline" }));
  const debug = jest.fn();
  expect(await loadChatOrders({ api: { findChatOrders }, debug })(ids(3))).toEqual(err({ code: "NETWORK_ERROR", message: "offline" }));
  expect(debug).toHaveBeenCalledWith("chat_orders_refresh_failed", { errorCode: "NETWORK_ERROR" });
});

test("a failed later batch reports its ids so the caller keeps their previous marks", async () => {
  const findChatOrders = jest.fn()
    .mockResolvedValueOnce(ok(answer([["m0", 1048]], strip(1048))))
    .mockResolvedValueOnce(err({ code: "SERVICE_UNAVAILABLE" as const, message: "down" }));
  const loaded = await loadChatOrders({ api: { findChatOrders } })(ids(150));
  expect(loaded.success && loaded.data.failed.size).toBe(50);
  expect(loaded.success && loaded.data.failed.has("m100")).toBe(true);
});
