import { err, ok } from "@shared/functional";
import { createChatPendingsApi } from "@mobile/features/whatsapp/infrastructure/chat-pendings-api";

const id = "00000000-0000-4000-8000-000000000001";

test("sends an addition with its id and keeps the codes and data of a refusal", async () => {
  const request = jest.fn().mockResolvedValueOnce(ok({ version: 1, resolutionId: id }))
    .mockResolvedValueOnce(err({ code: "API_ERROR", message: "closed", http: { status: 409, body: { code: "ORDER_CLOSED", error: "closed", orderNumber: 1048 } } }));
  const api = createChatPendingsApi(request);
  const input = { messageId: id, pendingId: id, resolutionId: id, revision: "2026-12-26T10:00:00.000Z", variantId: id, quantity: 2, seen: null };
  expect(await api.add(input)).toEqual(ok(undefined));
  const [path, init] = request.mock.calls[0];
  expect(path).toBe(`/api/messages/${id}/pendings/${id}/add`);
  expect(JSON.parse(init.body)).toEqual({ version: 1, resolutionId: id, revision: input.revision, variantId: id, quantity: 2, seen: null });
  expect(await api.add(input)).toEqual(err({ code: "ORDER_CLOSED", message: "closed", orderNumber: 1048 }));
});

test("an answer that does not match the contract is not a success", async () => {
  const api = createChatPendingsApi(jest.fn().mockResolvedValue(ok({ version: 2 })));
  expect(await api.read([id])).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
  expect(await api.undo(id)).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
});
