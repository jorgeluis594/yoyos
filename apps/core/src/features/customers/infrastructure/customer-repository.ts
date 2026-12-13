import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { customerDocumentTypes } from "@shared/contracts/customers";
import { orderBillingSchema, type OrderBilling } from "@shared/orders-billing";
import { log } from "@core/src/shared/infrastructure/logger";
import { classifyPersistenceFailure, isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import type {
  Candidates, Customer, CustomerDelivery, CustomerDocument, CustomerId, CustomerName, CustomerSearchQuery, DocumentNumber, PhoneNumber,
} from "@core/src/features/customers/domain/customer";
import type { IdentityChange, NewCustomer } from "@core/src/features/customers/domain/customer-updates";

export type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
export type CustomerReadError = PersistenceError | InvalidStoredData;

/** The identity lock never waits longer than this, whatever the transaction's own limits. */
export const identityLockTimeoutMs = 2000;

const rowSchema = z.strictObject({
  id: z.uuid(),
  documentType: z.enum(customerDocumentTypes).nullable(),
  documentNumber: z.string().regex(/^[A-Z0-9]{1,12}$/).nullable(),
  name: z.string().min(1).max(120).nullable(),
  phone: z.string().regex(/^\+[1-9]\d{7,14}$/).nullable(),
  lastDelivery: z.unknown(),
  lastBilling: z.unknown(),
});
const deliverySchema = z.strictObject({ districtCode: z.string().min(1), address: z.string().min(1) });
const selectColumns = Prisma.sql`id, "documentType", "documentNumber", name, phone, "lastDelivery", "lastBilling"`;

type StoredField = "lastDelivery" | "lastBilling";
function invalidStoredField(companyId: string, customerId: string, field: StoredField) {
  log.error({ event: "customer_stored_data_invalid", companyId, customerId, field }, "customer_stored_data_invalid");
}

/** Stored row to Customer. An invalid last delivery or billing reads as null and is logged; an invalid identity column fails. */
export function mapCustomerRow(raw: unknown, companyId: string): Result<Customer, InvalidStoredData> {
  const row = rowSchema.safeParse(raw);
  const pair = row.success && (row.data.documentType === null) === (row.data.documentNumber === null);
  if (!row.success || !pair) return err({ code: "INVALID_STORED_DATA", message: "Invalid stored customer" });
  const { data } = row;
  const delivery = data.lastDelivery === null || data.lastDelivery === undefined ? null : deliverySchema.safeParse(data.lastDelivery);
  const billing = data.lastBilling === null || data.lastBilling === undefined ? null : orderBillingSchema.safeParse(data.lastBilling);
  if (delivery && !delivery.success) invalidStoredField(companyId, data.id, "lastDelivery");
  if (billing && !billing.success) invalidStoredField(companyId, data.id, "lastBilling");
  return ok({
    id: data.id as CustomerId, name: data.name as CustomerName | null, phone: data.phone as PhoneNumber | null,
    document: data.documentType && data.documentNumber ? { type: data.documentType, number: data.documentNumber as DocumentNumber } : null,
    lastDelivery: delivery?.success ? delivery.data : null, lastBilling: billing?.success ? billing.data : null,
  });
}

function persistenceUnavailable(cause: unknown, event: string, message: string, fields: Record<string, unknown> = {}): PersistenceError {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event, ...fields, err: cause }, event);
  return { code: "PERSISTENCE_UNAVAILABLE", message };
}

/** A unique violation on Customer is the backstop of the identity lock; it never happens while every writer takes it. */
function isUniqueViolation(cause: unknown): boolean {
  return cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2002"
    || cause instanceof Error && /23505|duplicate key value/i.test(`${cause.message} ${JSON.stringify((cause as { meta?: unknown }).meta ?? {})}`);
}
function constraintOf(cause: unknown): string {
  const text = cause instanceof Error ? `${cause.message} ${JSON.stringify((cause as { meta?: unknown }).meta ?? {})}` : "";
  return /Customer_companyId_phone_key|phone/.test(text) && !/documentNumber/.test(text) ? "Customer_companyId_phone_key" : "Customer_companyId_documentType_documentNumber_key";
}
function writeFailure(cause: unknown, operation: string): PersistenceError {
  if (isUniqueViolation(cause)) {
    log.error({ event: "customer_identity_conflict", companyId: getCompanyId(), constraint: constraintOf(cause) }, "customer_identity_conflict");
    return { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to write customer" };
  }
  return persistenceUnavailable(cause, `unable_to_${operation}`, "Unable to write customer", { companyId: getCompanyId() });
}

export type CandidateQuery = Readonly<{ current: CustomerId | null; phone: PhoneNumber | null; document: CustomerDocument | null }>;

/**
 * One statement for the three candidates. The explicit company equality lets every arm use its company-leading index (a BitmapOr of equalities)
 * without relying on the row-level security qual.
 */
export function candidatesQuery(companyId: string, query: CandidateQuery): Prisma.Sql | null {
  const arms = [
    ...query.current ? [Prisma.sql`id = ${query.current}::uuid`] : [],
    ...query.phone ? [Prisma.sql`phone = ${query.phone}`] : [],
    ...query.document ? [Prisma.sql`("documentType" = ${query.document.type} AND "documentNumber" = ${query.document.number})`] : [],
  ];
  return arms.length === 0 ? null
    : Prisma.sql`SELECT ${selectColumns} FROM "Customer" WHERE "companyId" = ${companyId}::uuid AND (${Prisma.join(arms, " OR ")})`;
}

async function readRows(companyId: string, sql: Prisma.Sql): Promise<Result<Customer[], InvalidStoredData>> {
  const rows = await prisma.$queryRaw<unknown[]>(sql);
  const customers: Customer[] = [];
  for (const row of rows) {
    const mapped = mapCustomerRow(row, companyId);
    if (!mapped.success) return mapped;
    customers.push(mapped.data);
  }
  return ok(customers);
}

/** Requires an active transaction: the lock lasts until it ends. Sets only `lock_timeout`, so the transaction keeps its own statement limit. */
export async function lockIdentity(operation: string): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    await prisma.$executeRaw`SELECT set_config('lock_timeout', ${`${identityLockTimeoutMs}ms`}, true)`;
    await prisma.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`customer_identity:${companyId}`}, 0))`;
    return ok(null);
  } catch (cause) {
    const failure = classifyPersistenceFailure(cause);
    if (failure?.kind === "contained" && failure.errorCode === "LOCK_TIMEOUT") {
      log.warn({ event: "customer_identity_lock_timeout", companyId, operation }, "customer_identity_lock_timeout");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Customer identity lock timed out" });
    }
    return err(persistenceUnavailable(cause, "unable_to_lock_customer_identity", "Unable to lock customer identity", { companyId, operation }));
  }
}

export async function loadCandidates(query: CandidateQuery): Promise<Result<Candidates, CustomerReadError>> {
  const companyId = getCompanyId();
  const sql = candidatesQuery(companyId, query);
  if (!sql) return ok({ current: null, byPhone: null, byDocument: null });
  try {
    const rows = await readRows(companyId, sql);
    if (!rows.success) return rows;
    const find = (matches: (customer: Customer) => boolean) => rows.data.find(matches) ?? null;
    return ok({
      current: query.current ? find((customer) => customer.id === query.current) : null,
      byPhone: query.phone ? find((customer) => customer.phone === query.phone) : null,
      byDocument: query.document ? find((customer) => customer.document?.type === query.document?.type && customer.document?.number === query.document?.number) : null,
    });
  } catch (cause) {
    return err(persistenceUnavailable(cause, "unable_to_load_customer_candidates", "Unable to load customers", { companyId }));
  }
}

export async function findCustomer(id: CustomerId): Promise<Result<Customer | null, CustomerReadError>> {
  const companyId = getCompanyId();
  try {
    const rows = await readRows(companyId, Prisma.sql`SELECT ${selectColumns} FROM "Customer" WHERE "companyId" = ${companyId}::uuid AND id = ${id}::uuid`);
    return rows.success ? ok(rows.data[0] ?? null) : rows;
  } catch (cause) {
    return err(persistenceUnavailable(cause, "unable_to_find_customer", "Unable to find customer", { companyId }));
  }
}

/** One exact read on a unique index, with the explicit company equality. */
export async function findCustomerByIdentity(by: Readonly<{ document: CustomerDocument } | { phone: PhoneNumber }>): Promise<Result<Customer | null, CustomerReadError>> {
  const companyId = getCompanyId();
  const arm = "document" in by
    ? Prisma.sql`"documentType" = ${by.document.type} AND "documentNumber" = ${by.document.number}` : Prisma.sql`phone = ${by.phone}`;
  try {
    const rows = await readRows(companyId, Prisma.sql`SELECT ${selectColumns} FROM "Customer" WHERE "companyId" = ${companyId}::uuid AND ${arm} LIMIT 1`);
    return rows.success ? ok(rows.data[0] ?? null) : rows;
  } catch (cause) {
    return err(persistenceUnavailable(cause, "unable_to_look_up_customer", "Unable to look up customer", { companyId }));
  }
}

export async function insertCustomer(customer: NewCustomer): Promise<Result<Customer, CustomerReadError>> {
  const id = randomUUID() as CustomerId;
  try {
    const row = await prisma.customer.create({ data: { id, createdAt: new Date(), name: customer.name, phone: customer.phone,
      documentType: customer.document?.type ?? null, documentNumber: customer.document?.number ?? null },
    select: { id: true, documentType: true, documentNumber: true, name: true, phone: true, lastDelivery: true, lastBilling: true } });
    return mapCustomerRow(row, getCompanyId());
  } catch (cause) {
    return err(writeFailure(cause, "insert_customer"));
  }
}

export async function updateCustomerIdentity(id: CustomerId, change: IdentityChange): Promise<Result<Customer, CustomerReadError>> {
  try {
    const row = await prisma.customer.update({ where: { companyId_id: { companyId: getCompanyId(), id } }, data: {
      ...change.name === undefined ? {} : { name: change.name },
      ...change.phone === undefined ? {} : { phone: change.phone },
      ...change.document === undefined ? {} : { documentType: change.document.type, documentNumber: change.document.number },
      updatedAt: new Date() },
    select: { id: true, documentType: true, documentNumber: true, name: true, phone: true, lastDelivery: true, lastBilling: true } });
    return mapCustomerRow(row, getCompanyId());
  } catch (cause) {
    return err(writeFailure(cause, "update_customer_identity"));
  }
}

export type OrderDetails = Readonly<{ customerId: CustomerId; homeDelivery?: CustomerDelivery; billing?: OrderBilling }>;

/** Records the order's last home delivery and billing; only a value that differs is written, so nothing else changes and search order stays. */
export async function rememberOrderDetails(details: OrderDetails): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  const sets = [
    ...details.homeDelivery ? [Prisma.sql`"lastDelivery" = ${JSON.stringify(details.homeDelivery)}::jsonb`] : [],
    ...details.billing ? [Prisma.sql`"lastBilling" = ${JSON.stringify(details.billing)}::jsonb`] : [],
  ];
  if (sets.length === 0) return ok(null);
  const differs = [
    ...details.homeDelivery ? [Prisma.sql`"lastDelivery" IS DISTINCT FROM ${JSON.stringify(details.homeDelivery)}::jsonb`] : [],
    ...details.billing ? [Prisma.sql`"lastBilling" IS DISTINCT FROM ${JSON.stringify(details.billing)}::jsonb`] : [],
  ];
  try {
    await prisma.$executeRaw`UPDATE "Customer" SET ${Prisma.join(sets, ", ")}, "updatedAt" = now()
      WHERE "companyId" = ${companyId}::uuid AND id = ${details.customerId}::uuid AND (${Prisma.join(differs, " OR ")})`;
    return ok(null);
  } catch (cause) {
    return err(persistenceUnavailable(cause, "unable_to_remember_order_details", "Unable to record customer details", { companyId }));
  }
}

export type CustomerSearchRow = Customer & Readonly<{ name: CustomerName }>;

/** Prefix search on document number and phone, with and without the company dial code. Most recently updated first. */
export async function searchCustomers(q: CustomerSearchQuery, dialCode: string, limit: number): Promise<Result<CustomerSearchRow[], CustomerReadError>> {
  const companyId = getCompanyId();
  const match = q.startsWith("+")
    ? Prisma.sql`starts_with(phone, ${q})`
    : Prisma.sql`(starts_with("documentNumber", ${q.toUpperCase()}) OR starts_with(phone, ${`+${q}`}) OR starts_with(phone, ${`+${dialCode}${q}`}))`;
  try {
    const rows = await readRows(companyId, Prisma.sql`SELECT ${selectColumns} FROM "Customer"
      WHERE "companyId" = ${companyId}::uuid AND name IS NOT NULL AND ${match} ORDER BY "updatedAt" DESC, id LIMIT ${limit}`);
    return rows.success ? ok(rows.data as CustomerSearchRow[]) : rows;
  } catch (cause) {
    return err(persistenceUnavailable(cause, "unable_to_search_customers", "Unable to search customers", { companyId }));
  }
}

/** Customers with a name: the empty contact customers do not count. */
export async function hasAnyCustomer(): Promise<Result<boolean, PersistenceError>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<Array<{ found: boolean }>>`SELECT EXISTS (SELECT 1 FROM "Customer" WHERE "companyId" = ${companyId}::uuid AND name IS NOT NULL) AS found`;
    return ok(rows[0]?.found === true);
  } catch (cause) {
    return err(persistenceUnavailable(cause, "unable_to_check_customers", "Unable to check customers", { companyId }));
  }
}
