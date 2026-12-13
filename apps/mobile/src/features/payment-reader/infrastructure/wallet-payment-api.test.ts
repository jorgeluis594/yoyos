import { err, ok } from "@shared/functional";
import type { ReadPayment } from "../domain/read-payment";
import { createWalletPaymentApi } from "./wallet-payment-api";

const payment: ReadPayment = {
  id: "3b241101-e2bb-5255-8243-cb1d4f5a0f6e", provider: "yape", amount: { amount: 25, currency: "PEN" },
  senderName: "Juan Pérez", code: "482", occurredAt: new Date("2026-12-07T10:42:00Z"),
};
const signal = new AbortController().signal;
const answer = { id: payment.id, status: "created", receivedAt: "2026-12-07T10:42:03.000Z" };
const failure = (code: string, status?: number) => err({ code, message: code, ...(status ? { http: { status, body: {} } } : {}) }) as never;

test("posts the read payment to core and returns the status and time of the answer", async () => {
  const request = jest.fn(async () => ok(answer));
  const result = await createWalletPaymentApi(request)(payment, signal);
  expect(result).toEqual(ok({ status: "created", receivedAt: new Date(answer.receivedAt) }));
  expect(request).toHaveBeenCalledWith("/api/wallet-payments", expect.objectContaining({ method: "POST", signal }));
  expect(JSON.parse((request.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({
    id: payment.id, provider: "yape", amount: { amount: 25, currency: "PEN" }, senderName: "Juan Pérez", code: "482", occurredAt: "2026-12-07T10:42:00.000Z",
  });
});

test.each([
  ["a network error", failure("NETWORK_ERROR"), "no_connection"],
  ["no session", failure("UNAUTHENTICATED", 401), "no_session"],
  ["a missing company", failure("COMPANY_REQUIRED", 403), "no_session"],
  ["an invalid company", failure("INVALID_COMPANY", 403), "no_session"],
  ["a cancelled operation", failure("OPERATION_CANCELLED"), "no_session"],
  ["429", failure("RATE_LIMITED", 429), "retryable"],
  ["503", failure("SERVICE_UNAVAILABLE", 503), "retryable"],
  ["a server error", failure("SERVER_ERROR", 500), "retryable"],
  ["an invalid response", failure("INVALID_RESPONSE"), "retryable"],
  ["422", failure("API_ERROR", 422), "refused"],
  ["409", failure("API_ERROR", 409), "refused"],
  ["400", failure("API_ERROR", 400), "refused"],
])("maps %s to %s", async (_name, response, code) => {
  const result = await createWalletPaymentApi(jest.fn(async () => response))(payment, signal);
  expect(result).toMatchObject({ success: false, error: { code } });
});

test("treats an answer that does not match the contract as retryable", async () => {
  const result = await createWalletPaymentApi(jest.fn(async () => ok({ id: payment.id, status: "maybe", receivedAt: "x" })))(payment, signal);
  expect(result).toMatchObject({ success: false, error: { code: "retryable" } });
});

test("refuses a payment the contract would reject instead of sending it", async () => {
  const request = jest.fn();
  const result = await createWalletPaymentApi(request)({ ...payment, code: "no spaces allowed" }, signal);
  expect(result).toMatchObject({ success: false, error: { code: "refused" } });
  expect(request).not.toHaveBeenCalled();
});
