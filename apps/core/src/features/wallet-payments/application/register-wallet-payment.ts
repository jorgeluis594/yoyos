import type { Money } from "@shared/money";
import type { WalletProvider } from "@shared/wallet-providers";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { EventBusError } from "@core/src/shared/events/application/contracts";
import type { WalletPaymentReceived } from "@core/src/features/wallet-payments/application/events";
import {
  walletPaymentFutureToleranceMs, walletPaymentWindowMs,
  type CompanyId, type SenderName, type UserId, type WalletPaymentCode, type WalletPaymentEvent, type WalletPaymentId,
} from "@core/src/features/wallet-payments/domain/wallet-payment";

export type RegisterWalletPaymentInput = Readonly<{ id: WalletPaymentId; provider: WalletProvider; amount: Money;
  senderName: SenderName; code: WalletPaymentCode | null; occurredAt: Date }>;
export type SellerAccess = Readonly<{ companyId: CompanyId; userId: UserId }>;
export type RegisterWalletPaymentOutput = Readonly<{ status: "created" | "duplicate" | "expired"; receivedAt: Date }>;
export type RegisterWalletPaymentError = Readonly<{ code: "WALLET_READER_UNAVAILABLE" | "WALLET_PAYMENT_CONFLICT" | "INVALID_WALLET_PAYMENT"
  | "PERSISTENCE_UNAVAILABLE" | "EVENT_PUBLICATION_FAILED"; message: string }>;
export type RegisterWalletPaymentDependencies = Readonly<{
  /** The providers the company's country reader sends; `null` when its country has no reader. */
  readerProviders: (companyId: CompanyId) => Promise<Result<readonly WalletProvider[] | null, RegisterWalletPaymentError>>;
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, RegisterWalletPaymentError>>) => Promise<Result<T, RegisterWalletPaymentError>>;
  insertWalletPayment: (event: WalletPaymentEvent) => Promise<Result<"inserted" | "exists", RegisterWalletPaymentError>>;
  findWalletPaymentState: (id: WalletPaymentId) => Promise<Result<Readonly<{ consumed: boolean }> | null, RegisterWalletPaymentError>>;
  publishWalletPaymentReceived: (payload: WalletPaymentReceived) => Promise<Result<void, EventBusError>>;
  clock: () => Date;
}>;

const validAmount = ({ amount }: Money) => Number.isFinite(amount) && amount > 0 && /^\d+(?:\.\d{1,2})?$/.test(amount.toString());
const invalid = (message: string) => err<RegisterWalletPaymentError>({ code: "INVALID_WALLET_PAYMENT", message });

/**
 * Stores a read payment sent by the seller's phone for one hour and announces it. The id is the idempotency key: a retry after a lost answer is a duplicate,
 * and an unused duplicate is announced again because the first announcement may be the one that was lost.
 */
export async function registerWalletPayment(
  input: RegisterWalletPaymentInput,
  access: SellerAccess,
  deps: RegisterWalletPaymentDependencies,
): Promise<Result<RegisterWalletPaymentOutput, RegisterWalletPaymentError>> {
  const providers = await deps.readerProviders(access.companyId);
  if (!providers.success) return providers;
  if (providers.data === null || !providers.data.includes(input.provider))
    return err({ code: "WALLET_READER_UNAVAILABLE", message: "The company's country has no payment reader for this provider" });
  if (!validAmount(input.amount)) return invalid("Amount must be positive with at most two decimals");
  const receivedAt = deps.clock();
  const now = receivedAt.getTime();
  if (input.occurredAt.getTime() > now + walletPaymentFutureToleranceMs) return invalid("The payment time is too far in the future");
  if (input.occurredAt.getTime() < now - walletPaymentWindowMs) return ok({ status: "expired", receivedAt });
  const occurredAt = new Date(Math.min(input.occurredAt.getTime(), now));
  const event: WalletPaymentEvent = { id: input.id, provider: input.provider, amount: input.amount, senderName: input.senderName, code: input.code, occurredAt, receivedAt };
  type Stored = Readonly<{ status: "created" | "duplicate"; announce: boolean }>;
  const stored = await deps.transaction<Stored>(access.companyId, async () => {
    const inserted = await deps.insertWalletPayment(event);
    if (!inserted.success) return inserted;
    if (inserted.data === "inserted") return ok({ status: "created" as const, announce: true });
    const state = await deps.findWalletPaymentState(input.id);
    if (!state.success) return state;
    if (state.data === null) return err<RegisterWalletPaymentError>({ code: "WALLET_PAYMENT_CONFLICT", message: "The id belongs to another company" });
    return ok({ status: "duplicate" as const, announce: !state.data.consumed });
  });
  if (!stored.success) return stored;
  if (stored.data.announce) {
    const published = await deps.publishWalletPaymentReceived({ companyId: access.companyId, walletPaymentId: input.id });
    if (!published.success) return err({ code: "EVENT_PUBLICATION_FAILED", message: "Unable to announce the read payment" });
  }
  return ok({ status: stored.data.status, receivedAt });
}
