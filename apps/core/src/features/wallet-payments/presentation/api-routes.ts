import express, { type Response } from "express";
import { registerWalletPaymentResponseSchema, registerWalletPaymentSchema } from "@shared/contracts/wallet-payments";
import type { Result } from "@shared/result";
import type { LimiterDecision } from "@core/src/shared/application/limiter-decision";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { log } from "@core/src/shared/infrastructure/logger";
import { createFixedWindowLimiter } from "@core/src/shared/infrastructure/fixed-window-limiter";
import { registerWalletPayment } from "@core/src/features/wallet-payments/composition";
import type {
  RegisterWalletPaymentError, RegisterWalletPaymentInput, RegisterWalletPaymentOutput, SellerAccess,
} from "@core/src/features/wallet-payments/application/register-wallet-payment";
import { parseSenderName, parseWalletPaymentCode, type CompanyId, type UserId, type WalletPaymentId } from "@core/src/features/wallet-payments/domain/wallet-payment";
import { senderKeyConfigured } from "@core/src/features/wallet-payments/infrastructure/sender-key";

export type WalletPaymentRoutesDependencies = Readonly<{
  register: (input: RegisterWalletPaymentInput, access: SellerAccess) => Promise<Result<RegisterWalletPaymentOutput, RegisterWalletPaymentError>>;
  keyConfigured: () => boolean;
  allow: (userId: string) => LimiterDecision;
}>;

/** Read payments sent per user in a one-minute fixed window (initial value, adjustable with WALLET_PAYMENT_RATE_LIMIT). */
const configuredLimit = (value = process.env.WALLET_PAYMENT_RATE_LIMIT) => {
  const configured = Number(value);
  return Number.isInteger(configured) && configured > 0 ? configured : 60;
};
const walletPaymentLimiter = createFixedWindowLimiter(configuredLimit(), 60_000, Date.now,
  (userId) => log.warn({ event: "wallet_payment_rate_limited", userId }, "wallet_payment_rate_limited"));

const validAmount = (amount: number) => amount > 0 && /^\d+(?:\.\d{1,2})?$/.test(amount.toString());
const invalidInput = (response: Response, field: string) => apiError(response, 400, "INVALID_INPUT", "Invalid read payment", [{ field, reason: "INVALID" }]);

/** Authenticated: mounted after `requireApiCompany`. `POST /api/wallet-payments`: 201 created, 200 duplicate or expired, 400, 401, 409, 415, 422, 429, 503. */
export function createWalletPaymentRoutes(deps: WalletPaymentRoutesDependencies) {
  const router = express.Router();
  router.post("/", requireApiPermission("payment_reader.use"), async (request, response: Response<unknown, PrivateLocals>) => {
    const auth = response.locals.auth;
    if (!auth) return apiError(response, 401, "UNAUTHENTICATED", "Unauthorized");
    const access: SellerAccess = { companyId: auth.company.id as CompanyId, userId: auth.user.id as UserId };
    if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json");
    const decision = deps.allow(access.userId);
    if (!decision.allowed) {
      return response.set("Retry-After", String(decision.retryAfterSeconds)).status(429).json({ code: "RATE_LIMITED", error: "Too many read payments" });
    }
    if (!deps.keyConfigured()) return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
    const parsed = registerWalletPaymentSchema.safeParse(request.body);
    if (!parsed.success) return invalidInput(response, parsed.error.issues[0]?.path.join(".") || "body");
    if (!validAmount(parsed.data.amount.amount)) return invalidInput(response, "amount");
    const senderName = parseSenderName(parsed.data.senderName);
    if (!senderName.success) return invalidInput(response, "senderName");
    const code = parsed.data.code === null ? null : parseWalletPaymentCode(parsed.data.code);
    if (code !== null && !code.success) return invalidInput(response, "code");
    const result = await deps.register({ id: parsed.data.id as WalletPaymentId, provider: parsed.data.provider, amount: parsed.data.amount, senderName: senderName.data,
      code: code === null ? null : code.data, occurredAt: new Date(parsed.data.occurredAt) }, access);
    if (!result.success) return failure(response, access, result.error);
    const output = registerWalletPaymentResponseSchema.safeParse({ id: parsed.data.id, status: result.data.status, receivedAt: result.data.receivedAt.toISOString() });
    if (!output.success) {
      log.error({ event: "wallet_payment_response_invalid", errorCode: "INTERNAL_ERROR" }, "wallet_payment_response_invalid");
      return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
    }
    return response.set("Cache-Control", "no-store").status(result.data.status === "created" ? 201 : 200).json(output.data);
  });
  return router;
}

function failure(response: Response, access: SellerAccess, error: RegisterWalletPaymentError) {
  switch (error.code) {
    case "WALLET_READER_UNAVAILABLE":
    case "WALLET_PAYMENT_CONFLICT":
      log.info({ event: "wallet_payment_refused", companyId: access.companyId, userId: access.userId, errorCode: error.code }, "wallet_payment_refused");
      return apiError(response, 409, error.code, "Read payment refused");
    case "INVALID_WALLET_PAYMENT":
      log.info({ event: "wallet_payment_refused", companyId: access.companyId, userId: access.userId, errorCode: error.code }, "wallet_payment_refused");
      return apiError(response, 422, "INVALID_WALLET_PAYMENT", "Invalid read payment");
    default:
      return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
  }
}

export const walletPaymentRoutes = createWalletPaymentRoutes({ register: registerWalletPayment, keyConfigured: senderKeyConfigured, allow: walletPaymentLimiter });
