import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { WalletProvider } from "@shared/wallet-providers";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { prisma } from "@core/src/shared/infrastructure/persistance";
import {
  paymentMethodSource, parseStoredPaymentMethod,
  type CompanyId, type DeletedPaymentMethod, type PaymentMethod, type PaymentMethodId, type PaymentMethodSource,
} from "@core/src/features/companies/domain/payment-method";

export type PaymentMethodsReadError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
type ReadOperation = "list" | "find" | "find_for_payments" | "find_single_wallet";
type Row = Readonly<{ id: string; kind: string; name: string; visibleToBuyers: boolean; position: number; walletProvider: string | null; imageId: string | null;
  version: number; details: unknown; deletedAt: Date | null }>;

function unavailable(companyId: string, operation: ReadOperation, cause: unknown): Result<never, PaymentMethodsReadError> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "unable_to_read_payment_methods", companyId, operation, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_payment_methods");
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read payment methods" });
}

function method(companyId: string, row: Row): Result<PaymentMethod, PaymentMethodsReadError> {
  const parsed = parseStoredPaymentMethod(row);
  if (parsed.success) return parsed;
  log.error({ event: "invalid_stored_payment_method", companyId, paymentMethodId: row.id, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_payment_method");
  return err({ code: "INVALID_STORED_DATA", message: "Invalid stored payment method" });
}

function methods(companyId: string, rows: readonly Row[]): Result<readonly PaymentMethod[], PaymentMethodsReadError> {
  const parsed: PaymentMethod[] = [];
  for (const row of rows) {
    const next = method(companyId, row);
    if (!next.success) return next;
    parsed.push(next.data);
  }
  return ok(parsed);
}

const current = { deletedAt: null };

/** The current methods (hidden included, deleted excluded) in list order. */
export async function listCurrent(companyId: CompanyId): Promise<Result<readonly PaymentMethod[], PaymentMethodsReadError>> {
  try {
    const rows = await prisma.companyPaymentMethod.findMany({ where: { companyId, ...current }, orderBy: [{ position: "asc" }, { id: "asc" }] });
    return methods(companyId, rows);
  } catch (cause) { return unavailable(companyId, "list", cause); }
}

/** A row by id, current or deleted; a row of another company is not visible and reads as missing. */
export async function findById(id: PaymentMethodId, companyId: CompanyId): Promise<Result<PaymentMethod | DeletedPaymentMethod | null, PaymentMethodsReadError>> {
  try {
    const row = await prisma.companyPaymentMethod.findFirst({ where: { id, companyId } });
    if (!row) return ok(null);
    if (row.deletedAt) return ok({ id, deletedAt: row.deletedAt });
    return method(companyId, row);
  } catch (cause) { return unavailable(companyId, "find", cause); }
}

/** What payments copy, for the given ids in one statement; deleted methods are found too, so a queued payment with a deleted method is accepted. */
export async function findForPayments(ids: readonly PaymentMethodId[], companyId: CompanyId): Promise<Result<ReadonlyMap<PaymentMethodId, PaymentMethodSource>, PaymentMethodsReadError>> {
  if (ids.length === 0) return ok(new Map());
  try {
    const rows = await prisma.companyPaymentMethod.findMany({ where: { companyId, id: { in: [...ids] } } });
    const found = new Map<PaymentMethodId, PaymentMethodSource>();
    for (const row of rows) {
      const parsed = method(companyId, row);
      if (!parsed.success) return parsed;
      found.set(parsed.data.id, paymentMethodSource(parsed.data));
    }
    return ok(found);
  } catch (cause) { return unavailable(companyId, "find_for_payments", cause); }
}

/** The current (not deleted, hidden included) wallet with the provider when exactly one exists, else null. */
export async function findSingleWalletOfProvider(provider: WalletProvider, companyId: CompanyId): Promise<Result<PaymentMethodSource | null, PaymentMethodsReadError>> {
  try {
    const rows = await prisma.companyPaymentMethod.findMany({ where: { companyId, kind: "digital_wallet", walletProvider: provider, ...current }, take: 2 });
    const [only, other] = rows;
    if (!only || other) return ok(null);
    const parsed = method(companyId, only);
    return parsed.success ? ok(paymentMethodSource(parsed.data)) : parsed;
  } catch (cause) { return unavailable(companyId, "find_single_wallet", cause); }
}
