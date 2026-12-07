import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Country } from "@shared/country";
import type { WalletProvider } from "@shared/wallet-providers";
import { log } from "@core/src/shared/infrastructure/logger";
import { withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { applicationEventBus } from "@core/src/composition/event-bus";
import {
  registerWalletPayment as registerWalletPaymentUseCase, type RegisterWalletPaymentDependencies, type RegisterWalletPaymentError,
  type RegisterWalletPaymentInput, type SellerAccess,
} from "@core/src/features/wallet-payments/application/register-wallet-payment";
import { deleteExpiredWalletPayments, type DeleteExpiredWalletPaymentsInput } from "@core/src/features/wallet-payments/application/delete-expired-wallet-payments";
import { walletPaymentWindowMs } from "@core/src/features/wallet-payments/domain/wallet-payment";
import { peruWalletReaderProviders } from "@core/src/features/wallet-payments/infrastructure/countries/peru/wallet-reader";
import {
  consumeWalletPayment, deleteExpiredWalletPaymentBatch, findAvailableWalletPayment, findAvailableWalletPayments, findAvailableWalletPaymentsWithSender,
  findCompanyCountry, findWalletPaymentState, insertWalletPayment, listCompaniesWithExpiredWalletPayments,
} from "@core/src/features/wallet-payments/infrastructure/wallet-payment-repository";

/** Only countries with a phone payment reader are listed; composition is the one place that chooses by country. */
const readerProvidersByCountry: Partial<Readonly<Record<Country, readonly WalletProvider[]>>> = { PE: peruWalletReaderProviders };

/** Ingestion transaction: short, so lock and statement waits are bounded (initial values, adjustable). */
const ingestionTransaction = { timeout: 5000, lockTimeoutMs: 2000, statementTimeoutMs: 3000 } as const;

const persistenceUnavailable = (message: string): Result<never, RegisterWalletPaymentError> => err({ code: "PERSISTENCE_UNAVAILABLE", message });

const registerDependencies: RegisterWalletPaymentDependencies = {
  readerProviders: async (companyId) => {
    const country = await withTenantIsolation(companyId, () => findCompanyCountry(companyId));
    return country.success ? ok(country.data === null ? null : readerProvidersByCountry[country.data] ?? null) : persistenceUnavailable(country.error.message);
  },
  transaction: async (companyId, work) => {
    try {
      return await withTenantIsolation(companyId, () => withinTransaction(work, ingestionTransaction));
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      log.error({ event: "unable_to_register_wallet_payment", companyId, err: cause }, "unable_to_register_wallet_payment");
      return persistenceUnavailable("Unable to register the read payment");
    }
  },
  insertWalletPayment: async (event) => {
    const inserted = await insertWalletPayment(event);
    return inserted.success ? inserted : persistenceUnavailable(inserted.error.message);
  },
  findWalletPaymentState: async (id) => {
    const state = await findWalletPaymentState(id);
    return state.success ? state : persistenceUnavailable(state.error.message);
  },
  publishWalletPaymentReceived: async (payload) => {
    const published = await applicationEventBus().publishEvent("wallet_payment_received", payload);
    if (!published.success) log.error({ event: "wallet_payment_publish_failed", walletPaymentId: payload.walletPaymentId, companyId: payload.companyId, errorCode: published.error.code },
      "wallet_payment_publish_failed");
    return published;
  },
  clock: () => new Date(),
};

/** Ingestion of a read payment sent by the seller's phone. Logs carry ids, provider and outcome only: never the sender, amount or code. */
export async function registerWalletPayment(input: RegisterWalletPaymentInput, access: SellerAccess) {
  const started = Date.now();
  const result = await registerWalletPaymentUseCase(input, access, registerDependencies);
  if (result.success)
    log.info({ event: "wallet_payment_received", walletPaymentId: input.id, companyId: access.companyId, userId: access.userId, provider: input.provider,
      outcome: result.data.status, durationMs: Date.now() - started }, "wallet_payment_received");
  return result;
}

/** Worker sweep: each company's batch runs in its own transaction under RLS; an unexpected error fails only that company. Rows older than one hour go, used or not. */
export function deleteConfiguredExpiredWalletPayments(input: DeleteExpiredWalletPaymentsInput) {
  return deleteExpiredWalletPayments(input, { listCompaniesWithExpired: listCompaniesWithExpiredWalletPayments,
    deleteExpiredBatch: async (companyId, cutoff, limit) => {
      try {
        return await withTenantIsolation(companyId, () => withinTransaction(() => deleteExpiredWalletPaymentBatch(companyId, cutoff, limit)));
      } catch (cause) {
        log.error({ event: "unable_to_delete_wallet_payments", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_delete_wallet_payments");
        return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to delete read payments" });
      }
    } });
}

export const expiredWalletPaymentCutoff = (now: Date) => new Date(now.getTime() - walletPaymentWindowMs);

/**
 * Read-payment capabilities for `orders` (matching, candidates, consumption). They run in the caller's tenant context and transaction;
 * `consumeWalletPayment` needs an active one. This feature never imports `orders`.
 */
export const walletPaymentReads = { findAvailableWalletPayment, findAvailableWalletPayments, findAvailableWalletPaymentsWithSender, consumeWalletPayment } as const;
