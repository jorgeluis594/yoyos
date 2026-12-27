import { err, ok } from "@shared/functional";
import { registerWhatsAppMessageRequestSchema } from "@shared/contracts/whatsapp-messages";
import { createMessageApi, toRegisterRequest } from "@mobile/features/whatsapp/infrastructure/message-api";
import type { ImageDownloadReference, NativeMessageId } from "@mobile/features/whatsapp/domain/ids";
import type { InboundMessage } from "@mobile/features/whatsapp/domain/inbound-message";

const identity = Buffer.from(JSON.stringify(["1@lid", "2@lid", "ABC"])).toString("base64url");
const text: InboundMessage = {
  id: `wa-message:v1:${identity}` as NativeMessageId, accountId: "1@lid" as never, chatId: "2@lid" as never, whatsappMessageId: "ABC" as never,
  direction: "incoming", sentAt: new Date(1_700_000_000_000), content: { type: "text", text: "hello" }, history: false,
};
const coreImageId = "00000000-0000-4000-8000-000000000009";
const textMessage = { ...text, coreImageId: null };
const image = { ...text, coreImageId, content: { type: "image", caption: "cap", mimeType: "image/png", size: 12, reference: "wa-image:v1:SECRET" as ImageDownloadReference } } as InboundMessage & { coreImageId: string | null };
const coreId = "00000000-0000-4000-8000-000000000001";
const response = { status: "stored", messageId: coreId, eventId: coreId, receivedAt: "2026-10-10T00:00:00.000Z" };

test("builds a text request that passes registerWhatsAppMessageRequestSchema", () => {
  expect(registerWhatsAppMessageRequestSchema.safeParse(toRegisterRequest(textMessage)).success).toBe(true);
});

test("sends coreImageId as imageId without mimeType or size", () => {
  expect(toRegisterRequest(image).message.content).toEqual({ type: "image", imageId: coreImageId, caption: "cap" });
  expect(toRegisterRequest({ ...image, content: { ...image.content, caption: null } as never }).message.content).toEqual({ type: "image", imageId: coreImageId });
});

test("never includes the image download reference, deliveryId or local URIs", () => {
  expect(JSON.stringify(toRegisterRequest(image))).not.toMatch(/SECRET|wa-image|deliveryId|file:\/\//);
});

test("sends sentAt as Unix milliseconds", () => {
  expect(toRegisterRequest(textMessage).message.timestamp).toBe(1_700_000_000_000);
});

test("omits the timestamp when sentAt is null instead of inventing a date", () => {
  const request = toRegisterRequest({ ...textMessage, sentAt: null });
  expect("timestamp" in request.message).toBe(false);
  expect(registerWhatsAppMessageRequestSchema.safeParse(request).success).toBe(true);
});

test("posts the request to /api/messages", async () => {
  const request = jest.fn(async (_path: string, _init?: RequestInit) => ok<unknown>(response));
  await createMessageApi(request).register(textMessage);
  expect(request).toHaveBeenCalledTimes(1);
  const [path, init] = request.mock.calls[0] ?? [];
  expect(path).toBe("/api/messages");
  expect(init?.method).toBe("POST");
  expect(JSON.parse(String(init?.body))).toEqual(toRegisterRequest(textMessage));
});

test("returns stored for 201 and duplicate for 200 responses", async () => {
  expect(await createMessageApi(async () => ok<unknown>(response)).register(textMessage)).toEqual({ success: true, data: { status: "stored", messageId: coreId } });
  expect(await createMessageApi(async () => ok<unknown>({ ...response, status: "duplicate" })).register(textMessage)).toMatchObject({ data: { status: "duplicate" } });
});

test("returns INVALID_RESPONSE when the body fails registerWhatsAppMessageResponseSchema", async () => {
  expect(await createMessageApi(async () => ok<unknown>({ status: "stored" })).register(textMessage)).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
});

test("passes transport errors through with their codes", async () => {
  for (const [code, status] of [["API_ERROR", 400], ["UNAUTHENTICATED", 401], ["API_ERROR", 403], ["API_ERROR", 413], ["UNSUPPORTED_MEDIA_TYPE", 415],
    ["RATE_LIMITED", 429], ["SERVER_ERROR", 500], ["SERVICE_UNAVAILABLE", 503]] as const) {
    const failure = { code, message: "m", http: { status, body: {} } };
    expect(await createMessageApi(async () => err(failure)).register(textMessage)).toEqual({ success: false, error: failure });
  }
});

test("returns NETWORK_ERROR when the request cannot be sent", async () => {
  expect(await createMessageApi(async () => err({ code: "NETWORK_ERROR", message: "x" })).register(textMessage)).toMatchObject({ error: { code: "NETWORK_ERROR" } });
});

test("returns INVALID_MESSAGE without calling the server when the message breaks the contract", async () => {
  const request = jest.fn(async (_path: string, _init?: RequestInit) => ok<unknown>(response));
  const api = createMessageApi(request);
  const emptyCaption = { ...image, content: { ...image.content, caption: "" } } as typeof image;
  const hugeText = { ...textMessage, content: { type: "text", text: "a".repeat(64 * 1024 + 1) } } as typeof textMessage;
  for (const message of [emptyCaption, hugeText]) {
    expect(await api.register(message)).toMatchObject({ success: false, error: { code: "INVALID_MESSAGE" } });
  }
  expect(request).not.toHaveBeenCalled();
});

test("returns INVALID_MESSAGE without a request for an image without coreImageId", async () => {
  const request = jest.fn(async (_path: string, _init?: RequestInit) => ok<unknown>(response));
  expect(await createMessageApi(request).register({ ...image, coreImageId: null })).toMatchObject({ success: false, error: { code: "INVALID_MESSAGE" } });
  expect(request).not.toHaveBeenCalled();
});

test("toRegisterRequest omits contact when neither number nor username is known", () => {
  expect("contact" in toRegisterRequest({ ...textMessage, contact: { phone: null, username: null } }).message).toBe(false);
  expect("contact" in toRegisterRequest(textMessage).message).toBe(false);
});

test("toRegisterRequest sends the known contact fields", () => {
  const request = toRegisterRequest({ ...textMessage, contact: { phone: "+51987654321", username: "carla.rios" } });
  expect(request.message.contact).toEqual({ phone: "+51987654321", username: "carla.rios" });
  expect(registerWhatsAppMessageRequestSchema.safeParse(request).success).toBe(true);
});

test("toRegisterRequest omits a username that fails the contract and keeps the number", () => {
  const request = toRegisterRequest({ ...textMessage, contact: { phone: "+51987654321", username: "two words" } });
  expect(request.message.contact).toEqual({ phone: "+51987654321" });
  expect(toRegisterRequest({ ...textMessage, contact: { phone: "987654321", username: "carla" } }).message.contact).toEqual({ username: "carla" });
});

test("sends who sent the message from the app, only with an outgoing text", () => {
  const outgoing = { ...textMessage, direction: "outgoing" as const, sentByUserId: "u1" };
  expect(toRegisterRequest(outgoing).message.sentFromApp).toEqual({ userId: "u1" });
  expect(registerWhatsAppMessageRequestSchema.safeParse(toRegisterRequest(outgoing)).success).toBe(true);
  expect("sentFromApp" in toRegisterRequest({ ...textMessage, sentByUserId: "u1" }).message).toBe(false);
  expect("sentFromApp" in toRegisterRequest({ ...outgoing, sentByUserId: null }).message).toBe(false);
  expect("sentFromApp" in toRegisterRequest({ ...image, direction: "outgoing", sentByUserId: "u1" }).message).toBe(false);
});

test("a core that does not know the sender field leaves the message pending; any other invalid answer rejects it", async () => {
  const refused = (reason: string) => async () => err({
    code: "API_ERROR" as const, message: "Invalid input",
    http: { status: 400, body: { code: "INVALID_INPUT", error: "Invalid input", issues: [{ field: "message", reason }] } },
  });
  const outgoing = { ...textMessage, direction: "outgoing" as const, sentByUserId: "u1" as never };
  expect(await createMessageApi(refused("UNKNOWN_FIELD")).register(outgoing)).toEqual(err({ code: "SERVICE_UNAVAILABLE", message: expect.any(String) }));
  expect(await createMessageApi(refused("INVALID_VALUE")).register(outgoing)).toMatchObject({ error: { code: "API_ERROR" } });
  expect(await createMessageApi(refused("UNKNOWN_FIELD")).register(textMessage)).toMatchObject({ error: { code: "API_ERROR" } });
});

test("a history message carries the mark", () => {
  expect(toRegisterRequest({ ...textMessage, history: true }).message.history).toBe(true);
  expect(toRegisterRequest(textMessage).message).not.toHaveProperty("history");
});

test("an UNKNOWN_FIELD or FEATURE_OFF answer to history becomes HISTORY_REFUSED", async () => {
  const answers = [
    { code: "FEATURE_OFF" as const, message: "m", http: { status: 403, body: {} } },
    { code: "API_ERROR" as const, message: "m", http: { status: 400, body: { issues: [{ reason: "UNKNOWN_FIELD" }] } } },
  ];
  for (const error of answers) {
    const api = createMessageApi(async () => err(error));
    expect(await api.register({ ...textMessage, history: true })).toMatchObject({ success: false, error: { code: "HISTORY_REFUSED" } });
    expect(await api.register(textMessage)).toMatchObject({ success: false, error: { code: error.code } });
  }
});
