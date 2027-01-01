import { err, ok } from "@shared/functional";
import { createApiClient } from "@mobile/shared/infrastructure/api-client";
import { createSellerNoticeApi } from "./seller-notice-api";

const messageId = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const orderId = "9d3b1f7a-1c52-4c2e-bb0f-2f5d2f3b8a10";

test("resolves the order of a notice through the contract", async () => {
  const request = jest.fn(async () => ok({ version: 1, target: { kind: "order", orderId } }));
  expect(await createSellerNoticeApi(request).resolveTarget(messageId)).toEqual(ok({ kind: "order", orderId }));
  expect(request).toHaveBeenCalledWith(`/api/seller-notices/${messageId}`);
});

test("fails when core cannot answer, does not know the notice or answers a message target", async () => {
  const request = jest.fn();
  const api = createSellerNoticeApi(request);
  request.mockResolvedValueOnce(err({ code: "NOT_FOUND", message: "missing" }));
  expect(await api.resolveTarget(messageId)).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
  request.mockResolvedValueOnce(ok({ version: 1, target: { kind: "message" } }));
  expect(await api.resolveTarget(messageId)).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
  request.mockResolvedValueOnce(ok({ version: 2 }));
  expect(await api.resolveTarget(messageId)).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
});

test("reads the customer message and rejects an answer outside the contract", async () => {
  const message = { version: 1, buyer: { name: null, phone: null, username: "carla.rios" }, sentAt: "2026-12-31T02:04:00.000Z", content: "text", latestOrder: null };
  const request = jest.fn(async () => ok<unknown>(message));
  const api = createSellerNoticeApi(request);
  expect(await api.findCustomerMessage(messageId)).toEqual(ok(message));
  expect(request).toHaveBeenCalledWith(`/api/seller-notices/${messageId}/customer-message`);
  request.mockResolvedValueOnce(ok({ ...message, text: "never" }));
  expect(await api.findCustomerMessage(messageId)).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
});

test("resolves a notice with no order to open as a customer message", async () => {
  const request = jest.fn(async () => ok({ version: 1, target: { kind: "customer_message" } }));
  expect(await createSellerNoticeApi(request).resolveTarget(messageId)).toEqual(ok({ kind: "customer_message" }));
});

test("takes a missing customer message as gone, and no other failure", async () => {
  const answering = (status: number, code: string) => createSellerNoticeApi(createApiClient(
    { getToken: async () => ok("token"), renewToken: async () => ok("token"), generation: () => 0 },
    async () => new Response(JSON.stringify({ code, error: "Message not found" }), { status }),
  ));
  expect(await answering(404, "CUSTOMER_MESSAGE_NOT_FOUND").findCustomerMessage(messageId)).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
  expect(await answering(404, "ANOTHER_NOT_FOUND").findCustomerMessage(messageId)).toMatchObject({ success: false, error: { code: "API_ERROR" } });
  expect(await answering(503, "SERVICE_UNAVAILABLE").findCustomerMessage(messageId)).toMatchObject({ success: false, error: { code: "SERVICE_UNAVAILABLE" } });
});

test("resolves where a team notice opens, and none for a target it does not know", async () => {
  const request = jest.fn();
  const api = createSellerNoticeApi(request);
  for (const target of [{ kind: "order", orderId }, { kind: "customer_message", messageId }, { kind: "automatic_replies" }]) {
    request.mockResolvedValueOnce(ok({ version: 1, target }));
    expect(await api.resolveTeamTarget(messageId)).toEqual(ok(target));
  }
  expect(request).toHaveBeenCalledWith(`/api/team-notices/${messageId}/target`);
  request.mockResolvedValueOnce(ok({ version: 1, target: { kind: "a_target_of_later" } }));
  expect(await api.resolveTeamTarget(messageId)).toEqual(ok(null));
  request.mockResolvedValueOnce(ok({ version: 1, target: { kind: "order" } }));
  expect(await api.resolveTeamTarget(messageId)).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
});
