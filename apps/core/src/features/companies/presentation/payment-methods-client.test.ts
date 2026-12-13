import { afterEach, expect, test, vi } from "vitest";
import { paymentMethodsClient } from "./payment-methods-client";

const cash = { id: "8f0f3f8c-1d44-4c3a-9b57-0a1f2f3a4b5c", version: 1, kind: "cash", name: "Efectivo" };
afterEach(() => { vi.unstubAllGlobals(); });
const answer = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status });

test("reports a request that never left the browser as not sent", async () => {
  vi.stubGlobal("navigator", { onLine: false });
  const fetchSpy = vi.fn(); vi.stubGlobal("fetch", fetchSpy);
  expect(await paymentMethodsClient.reorder([cash.id])).toMatchObject({ success: false, error: { code: "NOT_SENT" } });
  expect(fetchSpy).not.toHaveBeenCalled();
});

test("reports a lost answer or a gateway error as in doubt and keeps the method of an already exists answer", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new TypeError("network")).mockResolvedValueOnce(answer(504))
    .mockResolvedValueOnce(answer(409, { code: "PAYMENT_METHOD_ALREADY_EXISTS", error: "exists", method: cash })).mockResolvedValueOnce(answer(409, { code: "PAYMENT_METHOD_CHANGED", error: "changed" })));
  const request = { id: cash.id, kind: "cash", name: "Efectivo" } as const;
  expect(await paymentMethodsClient.create(request)).toMatchObject({ error: { code: "IN_DOUBT" } });
  expect(await paymentMethodsClient.create(request)).toMatchObject({ error: { code: "IN_DOUBT" } });
  expect(await paymentMethodsClient.create(request)).toMatchObject({ error: { code: "PAYMENT_METHOD_ALREADY_EXISTS", method: cash } });
  expect(await paymentMethodsClient.update(cash.id, { version: 1, kind: "cash", name: "Efectivo" })).toMatchObject({ error: { code: "PAYMENT_METHOD_CHANGED" } });
});

test("reads the list, a created method and an empty delete answer", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(answer(200, { methods: [cash], limit: 20 })).mockResolvedValueOnce(answer(201, { method: cash })).mockResolvedValueOnce(answer(204)));
  expect(await paymentMethodsClient.list()).toEqual({ success: true, data: { methods: [cash], limit: 20 } });
  expect(await paymentMethodsClient.create({ id: cash.id, kind: "cash", name: "Efectivo" })).toEqual({ success: true, data: cash });
  expect(await paymentMethodsClient.remove(cash.id)).toEqual({ success: true, data: null });
});
