import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { WalletProvider } from "@shared/wallet-providers";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { paymentMethodNameKey } from "@shared/payment-methods";
import { prisma } from "@core/src/shared/infrastructure/persistance";
import {
  paymentMethodDetails, paymentMethodSource, parseStoredPaymentMethod,
  type CompanyId, type DeletedPaymentMethod, type PaymentMethod, type PaymentMethodId, type PaymentMethodsReadError, type PaymentMethodSource,
} from "@core/src/features/companies/domain/payment-method";
import type { IdTaken, NameTaken } from "@core/src/features/companies/application/manage-payment-methods";

type ReadOperation = "list" | "find" | "find_for_payments" | "find_single_wallet" | "current_ids" | "count_current";
type WriteOperation = "insert" | "update" | "set_visibility" | "write_positions" | "soft_delete" | "lock_company_list";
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

// Writes. They run inside the tenant context of the request; create and reorder run inside the transaction their use case opens.

function failedToSave(companyId: string, operation: WriteOperation, paymentMethodId: string | null, cause: unknown): Result<never, PaymentMethodsReadError> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "unable_to_save_payment_method", companyId, operation, paymentMethodId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_save_payment_method");
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to save payment methods" });
}

const isUniqueViolation = (cause: unknown) => cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2002";
function violationText(cause: unknown): string {
  try { return `${cause instanceof Error ? cause.message : ""} ${JSON.stringify((cause as { meta?: unknown } | null)?.meta ?? {})}`; } catch { return cause instanceof Error ? cause.message : ""; }
}
/** The partial unique index on the name key; any other unique violation of an insert is the primary key. */
const isNameViolation = (cause: unknown) => isUniqueViolation(cause) && violationText(cause).includes("CompanyPaymentMethod_companyId_nameKey_current_key");
const nameTaken = (): Result<never, NameTaken> => err({ code: "PAYMENT_METHOD_NAME_TAKEN", message: "A current payment method already has this name" });

function stored(method: PaymentMethod, now: Date) {
  const details = Object.fromEntries(Object.entries(paymentMethodDetails(method)).filter(([key]) => key !== "kind"));
  return {
    kind: method.kind, name: method.name, nameKey: paymentMethodNameKey(method.name), visibleToBuyers: method.kind === "cash" || method.kind === "card" ? false : method.visibleToBuyers,
    walletProvider: method.kind === "digital_wallet" ? method.walletProvider : null,
    imageId: method.kind === "digital_wallet" ? method.qrImageId : method.kind === "bank_transfer" ? method.imageId : null,
    details, updatedAt: now };
}

/** Serializes the writers that depend on the whole list (create's limit and position, reorder) for the rest of the transaction. */
export async function lockCompanyList(companyId: CompanyId): Promise<Result<null, PaymentMethodsReadError>> {
  try {
    await prisma.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`payment_methods:${companyId}`}, 0))`;
    return ok(null);
  } catch (cause) { return failedToSave(companyId, "lock_company_list", null, cause); }
}

export async function countCurrentAndLastPosition(companyId: CompanyId): Promise<Result<Readonly<{ count: number; lastPosition: number | null }>, PaymentMethodsReadError>> {
  try {
    const total = await prisma.companyPaymentMethod.aggregate({ where: { companyId, ...current }, _count: { _all: true }, _max: { position: true } });
    return ok({ count: total._count._all, lastPosition: total._max.position });
  } catch (cause) { return unavailable(companyId, "count_current", cause); }
}

/** The ids of the current methods in list order. */
export async function currentIds(companyId: CompanyId): Promise<Result<readonly PaymentMethodId[], PaymentMethodsReadError>> {
  try {
    const rows = await prisma.companyPaymentMethod.findMany({ where: { companyId, ...current }, select: { id: true }, orderBy: [{ position: "asc" }, { id: "asc" }] });
    return ok(rows.map((row) => row.id as PaymentMethodId));
  } catch (cause) { return unavailable(companyId, "current_ids", cause); }
}

export async function insert(method: PaymentMethod, companyId: CompanyId, now: Date): Promise<Result<null, PaymentMethodsReadError | NameTaken | IdTaken>> {
  try {
    await prisma.companyPaymentMethod.create({ data: { id: method.id, companyId, position: method.position, version: method.version, createdAt: now, ...stored(method, now) } });
    return ok(null);
  } catch (cause) {
    if (isNameViolation(cause)) return nameTaken();
    if (isUniqueViolation(cause)) return err({ code: "PAYMENT_METHOD_ID_TAKEN", message: "The payment method id is already used" });
    return failedToSave(companyId, "insert", method.id, cause);
  }
}

/** One conditional UPDATE: it writes only when the stored version is the one the edit was based on and the row is current. False when no row matched. */
export async function updateIfVersion(method: PaymentMethod, expectedVersion: number, companyId: CompanyId, now: Date): Promise<Result<boolean, PaymentMethodsReadError | NameTaken>> {
  try {
    const updated = await prisma.companyPaymentMethod.updateMany({ where: { id: method.id, companyId, version: expectedVersion, deletedAt: null },
      data: { ...stored(method, now), version: expectedVersion + 1 } });
    return ok(updated.count > 0);
  } catch (cause) {
    if (isUniqueViolation(cause)) return nameTaken();
    return failedToSave(companyId, "update", method.id, cause);
  }
}

/** One UPDATE (current wallet or transfer) returning the row, so the client keeps the new version; null when no row matched. */
export async function setVisibility(id: PaymentMethodId, visibleToBuyers: boolean, companyId: CompanyId, now: Date): Promise<Result<PaymentMethod | null, PaymentMethodsReadError>> {
  try {
    const rows = await prisma.$queryRaw<Row[]>`UPDATE "CompanyPaymentMethod" SET "visibleToBuyers" = ${visibleToBuyers}, version = version + 1, "updatedAt" = ${now}
      WHERE id = ${id}::uuid AND "companyId" = ${companyId}::uuid AND "deletedAt" IS NULL AND kind IN ('digital_wallet', 'bank_transfer')
      RETURNING id, kind, name, "visibleToBuyers", position, "walletProvider", "imageId", version, details, "deletedAt"`;
    const [row] = rows;
    return row ? method(companyId, row) : ok(null);
  } catch (cause) { return failedToSave(companyId, "set_visibility", id, cause); }
}

/** Positions 0 to n-1 for the given ids, in one statement; versions do not change. */
export async function writePositions(ids: readonly PaymentMethodId[], companyId: CompanyId): Promise<Result<null, PaymentMethodsReadError>> {
  try {
    await prisma.$executeRaw`UPDATE "CompanyPaymentMethod" m SET position = (o.ord - 1)::int FROM unnest(${[...ids]}::uuid[]) WITH ORDINALITY AS o(id, ord)
      WHERE m.id = o.id AND m."companyId" = ${companyId}::uuid AND m."deletedAt" IS NULL`;
    return ok(null);
  } catch (cause) { return failedToSave(companyId, "write_positions", null, cause); }
}

/** Marks a current method deleted; its kind, or null when no current row matched (unknown, another company's or already deleted). */
export async function softDelete(id: PaymentMethodId, deletedAt: Date, companyId: CompanyId): Promise<Result<Readonly<{ kind: PaymentMethod["kind"] }> | null, PaymentMethodsReadError>> {
  try {
    const rows = await prisma.$queryRaw<{ kind: PaymentMethod["kind"] }[]>`UPDATE "CompanyPaymentMethod" SET "deletedAt" = ${deletedAt}, "updatedAt" = ${deletedAt}
      WHERE id = ${id}::uuid AND "companyId" = ${companyId}::uuid AND "deletedAt" IS NULL RETURNING kind`;
    const [row] = rows;
    return ok(row ? { kind: row.kind } : null);
  } catch (cause) { return failedToSave(companyId, "soft_delete", id, cause); }
}
