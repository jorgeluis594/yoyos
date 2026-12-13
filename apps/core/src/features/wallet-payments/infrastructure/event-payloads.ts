import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { EventBusError } from "@core/src/shared/events/application/contracts";
import type { WalletPaymentReceived } from "@core/src/features/wallet-payments/application/events";
import type { CompanyId, WalletPaymentId } from "@core/src/features/wallet-payments/domain/wallet-payment";

const walletPaymentReceivedSchema = z.strictObject({ companyId: z.uuid(), walletPaymentId: z.uuid() });

export function parseWalletPaymentReceived(input: unknown): Result<WalletPaymentReceived, EventBusError> {
  const parsed = walletPaymentReceivedSchema.safeParse(input);
  return parsed.success
    ? ok({ companyId: parsed.data.companyId as CompanyId, walletPaymentId: parsed.data.walletPaymentId as WalletPaymentId })
    : err({ code: "INVALID_EVENT", message: "Invalid wallet payment received payload" });
}
