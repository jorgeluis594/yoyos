import { err, ok } from "@shared/functional";
import { chatOrdersRequestSchema } from "@shared/contracts/message-orders";
import { createChatOrdersApi } from "@mobile/features/whatsapp/infrastructure/chat-orders-api";

const messageId = "00000000-0000-4000-8000-000000000001";
const orderId = "00000000-0000-4000-8000-000000000002";
const money = (amount: number) => ({ amount, currency: "PEN" });
const answer = {
  version: 1,
  marks: [{ messageId, kind: "created", order: { id: orderId, number: 1048 } }],
  orderInProgress: { id: orderId, number: 1048, total: money(124), paymentStatus: "pending", balanceDue: money(124) },
};

test("posts the message ids with the contract body and returns the marks by message and the order in progress", async () => {
  const request = jest.fn(async () => ok(answer));
  const found = await createChatOrdersApi(request).findChatOrders([messageId]);
  expect(found).toEqual(ok({
    marks: new Map([[messageId, { kind: "created", orderId, number: 1048 }]]),
    orderInProgress: { id: orderId, number: 1048, total: money(124), paymentStatus: "pending", balanceDue: money(124) },
  }));
  const [path, init] = request.mock.calls[0] as unknown as [string, RequestInit];
  expect(path).toBe("/api/messages/orders");
  expect(init.method).toBe("POST");
  expect(chatOrdersRequestSchema.safeParse(JSON.parse(String(init.body))).success).toBe(true);
});

test("passes a transport failure on and rejects an answer outside the contract", async () => {
  const failure = err({ code: "NETWORK_ERROR" as const, message: "offline" });
  expect(await createChatOrdersApi(async () => failure).findChatOrders([messageId])).toEqual(failure);
  const invalid = await createChatOrdersApi(async () => ok({ ...answer, extra: 1 })).findChatOrders([messageId]);
  expect(invalid).toEqual(err({ code: "INVALID_RESPONSE", message: expect.any(String) }));
});

test("asks nothing when there are no messages", async () => {
  const request = jest.fn();
  expect(await createChatOrdersApi(request).findChatOrders([])).toEqual(ok({ marks: new Map(), orderInProgress: null }));
  expect(request).not.toHaveBeenCalled();
});
