import { z } from "zod";
import type { Money } from "@shared/money";
import type { WalletProvider } from "@shared/wallet-providers";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

export type { CompanyId, UserId } from "@shared/identity";

export type WalletPaymentId = string & { readonly __brand: "WalletPaymentId" };
export type SenderName = string & { readonly __brand: "SenderName" };
export type WalletPaymentCode = string & { readonly __brand: "WalletPaymentCode" };
export type WalletPaymentValueError = Readonly<{ code: "INVALID_WALLET_PAYMENT"; message: string }>;

/** A read payment still available: the sender is kept (encrypted in storage) until it is used or expires. */
export type WalletPaymentEvent = Readonly<{
  id: WalletPaymentId; provider: WalletProvider; amount: Money; senderName: SenderName; code: WalletPaymentCode | null; occurredAt: Date; receivedAt: Date;
}>;

/** What a read payment shows to the seller when it is offered as a candidate. */
export type AvailableWalletPayment = Readonly<{ id: WalletPaymentId; provider: WalletProvider; amount: Money; occurredAt: Date }>;
export type AvailableWalletPaymentWithSender = AvailableWalletPayment & Readonly<{ senderName: SenderName; code: WalletPaymentCode | null }>;
/** The values a used read payment had before they were erased from its row. */
export type ConsumedWalletPayment = Readonly<{ provider: WalletProvider; amount: Money; code: WalletPaymentCode | null; occurredAt: Date }>;

/** A read payment counts for one hour from the moment the wallet app showed it. */
export const walletPaymentWindowMs = 60 * 60 * 1000;
/** A phone clock ahead of Yoyos by more than this is refused. */
export const walletPaymentFutureToleranceMs = 5 * 60 * 1000;

const senderNameSchema = z.string().trim().min(1).max(120);
const codeSchema = z.string().regex(/^[A-Za-z0-9]{1,12}$/);

export function parseSenderName(value: string): Result<SenderName, WalletPaymentValueError> {
  const parsed = senderNameSchema.safeParse(value);
  return parsed.success ? ok(parsed.data as SenderName) : err({ code: "INVALID_WALLET_PAYMENT", message: "Sender name must have 1 to 120 characters" });
}

export function parseWalletPaymentCode(value: string): Result<WalletPaymentCode, WalletPaymentValueError> {
  const parsed = codeSchema.safeParse(value);
  return parsed.success ? ok(parsed.data as WalletPaymentCode) : err({ code: "INVALID_WALLET_PAYMENT", message: "Code must have 1 to 12 letters or digits" });
}

export function parseWalletPaymentId(value: string): Result<WalletPaymentId, WalletPaymentValueError> {
  const parsed = z.uuid().safeParse(value);
  return parsed.success ? ok(parsed.data as WalletPaymentId) : err({ code: "INVALID_WALLET_PAYMENT", message: "Read payment id must be a UUID" });
}
