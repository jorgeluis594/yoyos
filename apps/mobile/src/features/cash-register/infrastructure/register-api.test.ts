import { err } from "@shared/functional";
import type { TransportError } from "@mobile/shared/application/transport-error";
import { createRegisterApi } from "./register-api";

const answering = (error: TransportError) => createRegisterApi(async () => err(error));
const http = (status: number, body: unknown): TransportError => ({ code: "API_ERROR", message: "refused", http: { status, body } });

test("only an answer of core is a refusal; a silent or broken one is lost", async () => {
  const kind = async (error: TransportError) => {
    const answer = await answering(error).voidExpense("00000000-0000-4000-8000-000000000001");
    return answer.success ? "ok" : answer.error.kind;
  };
  expect(await kind(http(409, { code: "SHIFT_CLOSED", error: "closed" }))).toBe("refused");
  expect(await kind(http(403, { code: "PERMISSION_DENIED", error: "no" }))).toBe("not_sent");
  expect(await kind(http(503, { code: "PERSISTENCE_UNAVAILABLE", error: "down" }))).toBe("not_sent");
  expect(await kind(http(500, { code: "INTERNAL_ERROR", error: "boom" }))).toBe("lost");
  expect(await kind({ code: "NETWORK_ERROR", message: "lost" })).toBe("lost");
  expect(await kind({ code: "INVALID_RESPONSE", message: "no code" })).toBe("lost");
  expect(await kind({ code: "SECURE_STORAGE_ERROR", message: "no token" })).toBe("not_sent");
});

test("a request without an answer is given up after fifteen seconds", async () => {
  jest.useFakeTimers();
  const request = jest.fn((_path: string, init?: RequestInit) => new Promise<ReturnType<typeof err<TransportError>>>((resolve) =>
    init?.signal?.addEventListener("abort", () => resolve(err({ code: "NETWORK_ERROR", message: "aborted" })))));
  const answer = createRegisterApi(request).readRegister(null);
  await jest.advanceTimersByTimeAsync(15_000);
  expect(await answer).toMatchObject({ success: false, error: { kind: "lost" } });
  jest.useRealTimers();
});
