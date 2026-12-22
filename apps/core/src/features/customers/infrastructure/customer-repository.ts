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
  Candidates, Customer, CustomerDelivery, CustomerDocument, CustomerId, CustomerName, CustomerSearchQuery, DocumentNumber, FavoritePaymentMethodId, PhoneNumber,
} from "@core/src/features/customers/domain/customer";
import { customerSearchTerms, type CustomerListSearch } from "@core/src/features/customers/domain/customer-list-search";
import type { CustomerListRow } from "@core/src/features/customers/application/list-customers";
import type { CustomerUpdate, NewCustomer } from "@core/src/features/customers/domain/customer-updates";

import type { CandidateQuery, CustomerReadError, InvalidStoredData, PersistenceError } from "@core/src/features/customers/application/settle-customer";
export type { CandidateQuery, CustomerReadError, InvalidStoredData, PersistenceError };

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
  favoritePaymentMethodId: z.uuid().nullable(),
});
const deliverySchema = z.strictObject({ districtCode: z.string().min(1), address: z.string().min(1) });
const selectColumns = Prisma.sql`id, "documentType", "documentNumber", name, phone, "lastDelivery", "lastBilling", "favoritePaymentMethodId"`;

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
    favoritePaymentMethodId: data.favoritePaymentMethodId as FavoritePaymentMethodId | null,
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
    select: { id: true, documentType: true, documentNumber: true, name: true, phone: true, lastDelivery: true, lastBilling: true, favoritePaymentMethodId: true } });
    return mapCustomerRow(row, getCompanyId());
  } catch (cause) {
    return err(writeFailure(cause, "insert_customer"));
  }
}

/**
 * One `UPDATE … RETURNING` of the keys the update carries (`null` empties the phone or the document, both document columns together).
 * The last billing is written only while the stored value is still the one the caller read, so an order save that rewrote it in between keeps its value.
 * Without a billing key it writes exactly what an identity change always wrote.
 */
export async function updateCustomer(id: CustomerId, update: CustomerUpdate, guard: Readonly<{ billingRead: OrderBilling | null }> = { billingRead: null }): Promise<Result<Customer, CustomerReadError>> {
  const companyId = getCompanyId();
  const json = (billing: OrderBilling | null) => billing === null ? null : JSON.stringify(orderBillingSchema.parse(billing));
  const sets = [
    ...update.name === undefined ? [] : [Prisma.sql`name = ${update.name}`],
    ...update.phone === undefined ? [] : [Prisma.sql`phone = ${update.phone}`],
    ...update.document === undefined ? [] : [Prisma.sql`"documentType" = ${update.document?.type ?? null}`, Prisma.sql`"documentNumber" = ${update.document?.number ?? null}`],
    ...update.lastBilling === undefined ? [] : [Prisma.sql`"lastBilling" = CASE WHEN "lastBilling" IS NOT DISTINCT FROM ${json(guard.billingRead)}::jsonb
      THEN ${json(update.lastBilling)}::jsonb ELSE "lastBilling" END`],
    Prisma.sql`"updatedAt" = ${new Date()}`,
  ];
  try {
    const rows = await readRows(companyId, Prisma.sql`UPDATE "Customer" SET ${Prisma.join(sets, ", ")}
      WHERE "companyId" = ${companyId}::uuid AND id = ${id}::uuid RETURNING ${selectColumns}`);
    if (!rows.success) return rows;
    const [row] = rows.data;
    if (!row) throw new Error("The customer to update does not exist");
    return ok(row);
  } catch (cause) {
    return err(writeFailure(cause, "update_customer"));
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

export type FavoritePaymentMethodNotFound = Readonly<{ code: "PAYMENT_METHOD_NOT_FOUND"; message: string }>;

/**
 * Sets the customer's «Pago favorito» (`null` removes it). A new method must be a current (not deleted) method of the company; the update runs only
 * when the value differs, so a repeat writes nothing. It takes no identity lock because it touches no unique field.
 */
export async function setFavoritePaymentMethod(id: CustomerId, methodId: FavoritePaymentMethodId | null):
  Promise<Result<Readonly<{ changed: boolean }>, PersistenceError | FavoritePaymentMethodNotFound>> {
  const companyId = getCompanyId();
  try {
    if (methodId !== null) {
      const found = await prisma.$queryRaw<Array<{ found: boolean }>>`SELECT EXISTS (SELECT 1 FROM "CompanyPaymentMethod"
        WHERE "companyId" = ${companyId}::uuid AND id = ${methodId}::uuid AND "deletedAt" IS NULL) AS found`;
      if (found[0]?.found !== true) return err({ code: "PAYMENT_METHOD_NOT_FOUND", message: "Payment method not found" });
    }
    const changed = await prisma.$executeRaw`UPDATE "Customer" SET "favoritePaymentMethodId" = ${methodId}::uuid, "updatedAt" = now()
      WHERE "companyId" = ${companyId}::uuid AND id = ${id}::uuid AND "favoritePaymentMethodId" IS DISTINCT FROM ${methodId}::uuid`;
    return ok({ changed: changed > 0 });
  } catch (cause) {
    return err(persistenceUnavailable(cause, "unable_to_set_favorite_payment_method", "Unable to set favorite payment method", { companyId }));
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

/** A list row as the page statement returns it: only what the list shows and sorts by, with no JSON columns. */
const listRowSchema = z.strictObject({
  id: z.uuid(),
  documentType: z.enum(customerDocumentTypes).nullable(),
  documentNumber: z.string().regex(/^[A-Z0-9]{1,12}$/).nullable(),
  name: z.string().min(1).max(120),
  phone: z.string().regex(/^\+[1-9]\d{7,14}$/).nullable(),
  updatedAt: z.string(),
  lastOrderAt: z.coerce.date().nullable(),
});
const listPageSchema = z.strictObject({ total: z.number().int().nonnegative(), items: z.array(listRowSchema) });

function mapListRow(row: z.infer<typeof listRowSchema>): Result<CustomerListRow, InvalidStoredData> {
  if ((row.documentType === null) !== (row.documentNumber === null)) return err({ code: "INVALID_STORED_DATA", message: "Invalid stored customer" });
  return ok({
    id: row.id as CustomerId, name: row.name as CustomerName, phone: row.phone as PhoneNumber | null,
    document: row.documentType && row.documentNumber ? { type: row.documentType, number: row.documentNumber as DocumentNumber } : null,
    lastOrderAt: row.lastOrderAt,
  });
}

/**
 * One page of the company's named customers and the total of the same predicates, from one statement. Order: most recent order of any status
 * (none last), then last update, name and id. The name term is normalized once; the per-row `unaccent(lower(name))` is the only per-row call.
 */
export async function findCustomerPage(criteria: Readonly<{ search: CustomerListSearch | null; page: number }>, pageSize: number):
  Promise<Result<Readonly<{ items: readonly CustomerListRow[]; total: number }>, CustomerReadError>> {
  const companyId = getCompanyId();
  const terms = criteria.search === null ? null : customerSearchTerms(criteria.search);
  const matches = terms === null ? Prisma.empty : Prisma.sql`AND (
    strpos(unaccent(lower(c.name)), term.t) > 0
    ${terms.documentPrefix === null ? Prisma.empty : Prisma.sql`OR starts_with(c."documentNumber", ${terms.documentPrefix})`}
    ${terms.phoneDigits === null ? Prisma.empty : Prisma.sql`OR strpos(c.phone, ${terms.phoneDigits}) > 0`})`;
  const term = terms === null ? Prisma.empty : Prisma.sql`CROSS JOIN (SELECT unaccent(lower(${terms.name})) AS t) term`;
  const offset = (criteria.page - 1) * pageSize;
  try {
    const rows = await prisma.$queryRaw<unknown[]>(Prisma.sql`
      WITH matching AS (
        SELECT c.id, c.name, c.phone, c."documentType", c."documentNumber", c."updatedAt",
               (SELECT max(o."createdAt") FROM "Order" o WHERE o."companyId" = c."companyId" AND o."customerId" = c.id) AS "lastOrderAt"
        FROM "Customer" c ${term}
        WHERE c."companyId" = ${companyId}::uuid AND c.name IS NOT NULL ${matches}
      )
      SELECT (SELECT count(*)::int FROM matching) AS total,
             COALESCE((SELECT json_agg(json_build_object('id', m.id, 'name', m.name, 'phone', m.phone, 'documentType', m."documentType", 'documentNumber', m."documentNumber",
                 'updatedAt', m."updatedAt", 'lastOrderAt', m."lastOrderAt" AT TIME ZONE 'UTC') ORDER BY m."lastOrderAt" DESC NULLS LAST, m."updatedAt" DESC, m.name, m.id)
               FROM (SELECT * FROM matching ORDER BY "lastOrderAt" DESC NULLS LAST, "updatedAt" DESC, name, id LIMIT ${pageSize} OFFSET ${offset}) m), '[]'::json) AS items`);
    const parsed = listPageSchema.safeParse(rows[0]);
    if (!parsed.success) return err({ code: "INVALID_STORED_DATA", message: "Invalid stored customer" });
    const items: CustomerListRow[] = [];
    for (const row of parsed.data.items) {
      const mapped = mapListRow(row);
      if (!mapped.success) return mapped;
      items.push(mapped.data);
    }
    return ok({ items, total: parsed.data.total });
  } catch (cause) {
    return err(persistenceUnavailable(cause, "unable_to_list_customers", "Unable to list customers", { companyId }));
  }
}

/** Current names by customer id, in one primary-key read of `id` and `name` only; a nameless customer maps to null, a missing one is absent. */
export async function findCustomerNames(ids: readonly CustomerId[]): Promise<Result<ReadonlyMap<CustomerId, string | null>, PersistenceError>> {
  try {
    const rows = await prisma.customer.findMany({ where: { companyId: getCompanyId(), id: { in: [...ids] } }, select: { id: true, name: true } });
    return ok(new Map(rows.map((row) => [row.id as CustomerId, row.name])));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_contact_names", stage: "customers", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_contact_names");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read customer names" });
  }
}
