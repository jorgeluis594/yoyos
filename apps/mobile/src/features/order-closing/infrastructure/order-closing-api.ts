import * as Network from "expo-network";
import { orderClosingSettingsSchema, type OrderClosingSettings } from "@shared/contracts/order-closing";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

/** `signed_out`: the session is gone; `not_sent` never left the phone; `no_response` may or may not have been applied; `refused` is a definite no from core. */
export type ClosingSaveFailure = "signed_out" | "not_sent" | "no_response" | "refused";
export type ClosingSaveResult =
  | Readonly<{ success: true; data: OrderClosingSettings }>
  | Readonly<{ success: false; error: ClosingSaveFailure }>;

const path = "/api/order-closing";

function response(raw: Result<unknown, TransportError>): Result<OrderClosingSettings, TransportError> {
  if (!raw.success) return raw;
  const parsed = orderClosingSettingsSchema.safeParse(raw.data);
  return parsed.success ? ok(parsed.data) : err({ code: "INVALID_RESPONSE", message: "Invalid order closing response" });
}

async function notConnected(): Promise<boolean> {
  try { return (await Network.getNetworkStateAsync()).isConnected === false; }
  catch { return false; }
}

export function createOrderClosingApi(request: Request) {
  return {
    get: async () => response(await request(path)),
    change: async (closing: OrderClosingSettings["closing"]): Promise<ClosingSaveResult> => {
      if (await notConnected()) return { success: false, error: "not_sent" };
      const result = response(await request(path, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ version: 1, closing }) }));
      if (result.success) return result;
      // Only a 4xx says nothing was stored; anything else is read again.
      const status = result.error.http?.status;
      if (result.error.code === "UNAUTHENTICATED") return { success: false, error: "signed_out" };
      return { success: false, error: status !== undefined && status < 500 ? "refused" : "no_response" };
    },
  };
}
