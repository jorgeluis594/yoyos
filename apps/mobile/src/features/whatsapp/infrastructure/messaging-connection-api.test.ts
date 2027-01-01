import { ok } from "@shared/functional";
import { createMessagingConnectionApi } from "@mobile/features/whatsapp/infrastructure/messaging-connection-api";

afterEach(() => { jest.useRealTimers(); });

test("a report without an answer is given up after 15 s, also when the request ignores the signal", async () => {
  jest.useFakeTimers();
  let signal: AbortSignal | null | undefined;
  const api = createMessagingConnectionApi((_path, init) => { signal = init?.signal; return new Promise(() => undefined); });
  const answered = jest.fn();
  const report = api.reportLinkedNumber("1@lid", "+51987654321").then(answered);

  await jest.advanceTimersByTimeAsync(14_999);
  expect(answered).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);
  await report;
  expect(answered).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: expect.objectContaining({ code: "NETWORK_ERROR" }) }));
  expect(signal?.aborted).toBe(true);
});

test("an answered report leaves no timer behind", async () => {
  jest.useFakeTimers();
  const api = createMessagingConnectionApi(async () => ok({ version: 1, result: "free" }));
  expect(await api.reportLinkedNumber("1@lid", "+51987654321")).toEqual({ success: true, data: "free" });
  expect(jest.getTimerCount()).toBe(0);
});
