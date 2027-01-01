import { expect, test } from "vitest";
import { postedMessageOf } from "@core/src/features/messaging-connection/infrastructure/meta/send-message";

const answer = (status: number, code: number, over: object = {}) => postedMessageOf({ status, body: { error: { code, ...over } } });

test.each([
  [400, 131042, "payment"], [400, 131047, "window_closed"], [401, 190, "access"], [403, 200, "access"], [500, 131016, "unavailable"],
  [400, 4, "throughput"], [400, 80007, "throughput"], [400, 130429, "throughput"], [400, 131056, "throughput"], [429, 1, "throughput"],
  [400, 100, "other"],
])("a readable HTTP %i with code %i is a refusal for %s", (status, code, cause) => {
  expect(answer(status, code)).toEqual({ kind: "refused", cause, providerErrorCode: String(code) });
});

test("an error marked as passing is retried only with a 4xx status", () => {
  expect(answer(400, 2, { is_transient: true })).toMatchObject({ kind: "refused", cause: "throughput" });
  expect(answer(503, 2, { is_transient: true })).toEqual({ kind: "unknown", providerErrorCode: "2" });
});

test("a server failure may follow an accepted message, readable or not", () => {
  expect(answer(500, 1)).toEqual({ kind: "unknown", providerErrorCode: "1" });
  expect(postedMessageOf({ status: 502, body: null })).toEqual({ kind: "unknown", providerErrorCode: "http_502" });
  expect(postedMessageOf({ status: null })).toEqual({ kind: "unknown" });
});
