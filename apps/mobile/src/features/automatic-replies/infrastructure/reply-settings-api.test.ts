import { err } from "@shared/functional";
import type { TransportError } from "@mobile/shared/application/transport-error";
import { createReplySettingsApi } from "@mobile/features/automatic-replies/infrastructure/reply-settings-api";

jest.mock("expo-network", () => ({ getNetworkStateAsync: jest.fn(async () => ({ isConnected: true })) }));

const change = (error: TransportError) => createReplySettingsApi(async () => err(error)).change({ kind: "mode", mode: "attends" });

test("tells a save that never left from a refused one and from one without an answer", async () => {
  expect(await change({ code: "UNAUTHENTICATED", message: "no session" })).toEqual({ success: false, error: "signed_out" });
  expect(await change({ code: "UNAUTHENTICATED", message: "expired", http: { status: 401, body: {} } })).toEqual({ success: false, error: "signed_out" });
  expect(await change({ code: "API_ERROR", message: "no", http: { status: 409, body: {} } })).toEqual({ success: false, error: "refused" });
  expect(await change({ code: "NETWORK_ERROR", message: "offline" })).toEqual({ success: false, error: "no_response" });
  expect(await change({ code: "SERVICE_UNAVAILABLE", message: "down", http: { status: 503, body: {} } })).toEqual({ success: false, error: "no_response" });
});
