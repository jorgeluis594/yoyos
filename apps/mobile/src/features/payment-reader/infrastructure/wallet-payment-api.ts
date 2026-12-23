import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { registerWalletPaymentResponseSchema, registerWalletPaymentSchema } from "@shared/contracts/wallet-payments";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { SendFailure, WalletPaymentSender } from "../application/ports";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

const failure = (code: SendFailure["code"], message: string) => err<SendFailure>({ code, message });

function classify(error: TransportError): SendFailure {
  switch (error.code) {
    case "NETWORK_ERROR":
      return { code: "no_connection", message: error.message };
    case "UNAUTHENTICATED":
    case "COMPANY_REQUIRED":
    case "INVALID_COMPANY":
    case "OPERATION_CANCELLED":
    case "SECURE_STORAGE_ERROR":
      return { code: "no_session", message: error.message };
    case "PERMISSION_DENIED":
    case "ACCESS_DEACTIVATED":
      return { code: "not_allowed", message: error.message };
    case "RATE_LIMITED":
    case "SERVER_ERROR":
    case "SERVICE_UNAVAILABLE":
    case "INVALID_RESPONSE":
      return { code: "retryable", message: error.message };
    default:
      return { code: (error.http?.status ?? 400) >= 500 ? "retryable" : "refused", message: error.message };
  }
}

/** `POST /api/wallet-payments`: sends one read payment; core answers `created`, `duplicate` or `expired`. */
export function createWalletPaymentApi(request: Request): WalletPaymentSender {
  return async (payment, signal) => {
    const body = registerWalletPaymentSchema.safeParse({
      id: payment.id,
      provider: payment.provider,
      amount: payment.amount,
      senderName: payment.senderName,
      code: payment.code,
      occurredAt: payment.occurredAt.toISOString(),
    });
    if (!body.success) return failure("refused", "The read payment does not fit the contract");
    const response = await request("/api/wallet-payments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body.data),
      signal,
    });
    if (!response.success) return err(classify(response.error));
    const answer = registerWalletPaymentResponseSchema.safeParse(response.data);
    if (!answer.success) return failure("retryable", "Core answered with an invalid body");
    return ok({ status: answer.data.status, receivedAt: new Date(answer.data.receivedAt) });
  };
}
