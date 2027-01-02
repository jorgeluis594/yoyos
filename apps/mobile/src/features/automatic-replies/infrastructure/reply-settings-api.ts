import * as Network from "expo-network";
import {
  replyMessageCountResponseSchema, replySettingsResponseSchema, type ChangeReplySettingsRequest, type ReplyMessageCountResponse, type ReplySettingsResponse,
} from "@shared/contracts/automatic-replies";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

/** `feature_off`: the business no longer has «Atiende solo»; `signed_out`: the session is gone; `not_sent` never left the phone; `no_response` may or may not have been applied; `refused` is a definite no from core. */
export type ReplySaveFailure = "feature_off" | "signed_out" | "not_sent" | "no_response" | "refused";
export type ReplySaveResult =
  | Readonly<{ success: true; data: ReplySettingsResponse }>
  | Readonly<{ success: false; error: ReplySaveFailure }>;

const path = "/api/automatic-replies/settings";

function response(raw: Result<unknown, TransportError>): Result<ReplySettingsResponse, TransportError> {
  if (!raw.success) return raw;
  const parsed = replySettingsResponseSchema.safeParse(raw.data);
  return parsed.success ? ok(parsed.data) : err({ code: "INVALID_RESPONSE", message: "Invalid reply settings response" });
}

async function notConnected(): Promise<boolean> {
  try { return (await Network.getNetworkStateAsync()).isConnected === false; }
  catch { return false; }
}

export function createReplySettingsApi(request: Request) {
  return {
    get: async () => response(await request(path)),
    getCount: async (): Promise<Result<ReplyMessageCountResponse["count"], TransportError>> => {
      const raw = await request("/api/automatic-replies/message-count");
      if (!raw.success) return raw;
      const parsed = replyMessageCountResponseSchema.safeParse(raw.data);
      return parsed.success ? ok(parsed.data.count) : err({ code: "INVALID_RESPONSE", message: "Invalid message count response" });
    },
    change: async (change: ChangeReplySettingsRequest["change"]): Promise<ReplySaveResult> => {
      if (await notConnected()) return { success: false, error: "not_sent" };
      const result = response(await request(path, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ version: 1, change }) }));
      if (result.success) return result;
      // Only a 4xx says nothing was stored; anything else is read again.
      const status = result.error.http?.status;
      if (result.error.code === "FEATURE_OFF") return { success: false, error: "feature_off" };
      if (result.error.code === "UNAUTHENTICATED") return { success: false, error: "signed_out" };
      return { success: false, error: status !== undefined && status < 500 ? "refused" : "no_response" };
    },
  };
}
