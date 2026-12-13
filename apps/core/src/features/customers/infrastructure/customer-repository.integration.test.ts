import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, expect, test, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import * as repository from "@core/src/features/customers/infrastructure/customer-repository";
import { findCustomerForOrder, lookupCustomer, rememberOrderDetails, settleCheckoutCustomer, settleTypedCustomer } from "@core/src/features/customers/composition";
import { parseCustomerDocument, parseCustomerSearchQuery, type CustomerDocument, type CustomerId, type CustomerName, type CustomerSearchQuery, type PhoneNumber } from "@core/src/features/customers/domain/customer";

afterEach(() => { vi.restoreAllMocks(); });

const phone = (value: string) => value as PhoneNumber;
const name = (value: string) => value as CustomerName;
const dni = (number: string): CustomerDocument => {
  const parsed = parseCustomerDocument({ type: "national_id", number });
  if (!parsed.success) throw new Error("fixture");
  return parsed.data;
};
const query = (text: string): CustomerSearchQuery => {
  const parsed = parseCustomerSearchQuery(text);
  if (!parsed.success) throw new Error("fixture");
  return parsed.data;
};

async function fixture() {
  const [companyId, otherCompanyId] = [randomUUID(), randomUUID()];
  for (const id of [companyId, otherCompanyId]) await withTenantIsolation(id, async () => await prisma.company.create({ data: { id, name: "Customers test", country: "PE" } }));
  const inCompany = <T>(work: () => Promise<T>) => withTenantIsolation(companyId, async () => await work());
  const inOther = <T>(work: () => Promise<T>) => withTenantIsolation(otherCompanyId, async () => await work());
  return { companyId, otherCompanyId, inCompany, inOther, cleanup: async () => {
    for (const id of [companyId, otherCompanyId]) await withTenantIsolation(id, async () => {
      await prisma.customer.deleteMany({ where: { companyId: id } });
      await prisma.company.deleteMany({ where: { id } });
    });
  } };
}

const create = (data: { name?: string | null; phone?: string | null; document?: CustomerDocument | null; updatedAt?: Date }) => prisma.customer.create({ data: {
  id: randomUUID(), createdAt: new Date(), name: data.name ?? null, phone: data.phone ?? null, documentType: data.document?.type ?? null, documentNumber: data.document?.number ?? null,
  ...data.updatedAt ? { updatedAt: data.updatedAt } : {} } });

test("unique document and unique phone per company, the same values allowed in another company", async () => {
  const f = await fixture();
  try {
    await f.inCompany(async () => {
      await create({ name: "Carla", phone: "+51977909427", document: dni("45678912") });
      await expect(create({ name: "Other", document: dni("45678912") })).rejects.toThrow();
      await expect(create({ name: "Other", phone: "+51977909427" })).rejects.toThrow();
      await create({ name: "No data" });
      await create({ name: "No data either" });
    });
    await f.inOther(async () => { await create({ name: "Carla", phone: "+51977909427", document: dni("45678912") }); });
  } finally { await f.cleanup(); }
});

test("the stored columns refuse invalid identity data", async () => {
  const f = await fixture();
  try {
    await f.inCompany(async () => {
      await expect(create({ name: "x", phone: "977909427" })).rejects.toThrow(/Customer_phone_check/);
      await expect(prisma.customer.create({ data: { id: randomUUID(), createdAt: new Date(), documentType: "national_id" } })).rejects.toThrow(/Customer_document_pair_check/);
      await expect(prisma.customer.create({ data: { id: randomUUID(), createdAt: new Date(), documentType: "tax_id", documentNumber: "20123456789" } })).rejects.toThrow(/Customer_documentType_check/);
      await expect(create({ name: "" })).rejects.toThrow(/Customer_name_check/);
    });
  } finally { await f.cleanup(); }
});

test("loadCandidates uses the company unique indexes as the tenant role", async () => {
  const f = await fixture();
  const admin = new pg.Client({ connectionString: process.env.MIGRATION_TEST_DATABASE_URL });
  try {
    await f.inCompany(async () => {
      await prisma.$executeRaw`INSERT INTO "Customer" (id, "companyId", "createdAt", name, phone, "documentType", "documentNumber")
        SELECT gen_random_uuid(), ${f.companyId}::uuid, now(), 'Bulk ' || n, '+5190' || lpad(n::text, 7, '0'), 'national_id', lpad(n::text, 8, '0') FROM generate_series(1, 3000) AS n`;
    });
    await admin.connect();
    await admin.query('ANALYZE "Customer"');
    await f.inCompany(async () => {
      const sql = repository.candidatesQuery(f.companyId, { current: randomUUID() as CustomerId, phone: phone("+51977909427"), document: dni("45678912") });
      expect(sql).not.toBeNull();
      const plan = await withinTransaction(async () => {
        const rows = await prisma.$queryRaw<Array<{ "QUERY PLAN": string }>>(Prisma.sql`EXPLAIN ${sql!}`);
        return { success: true as const, data: rows.map((row) => row["QUERY PLAN"]).join("\n") };
      });
      if (!plan.success) throw new Error("plan");
      expect(plan.data).toContain("BitmapOr");
      expect(plan.data).toContain("Customer_companyId_phone_key");
      expect(plan.data).toContain("Customer_companyId_documentType_documentNumber_key");
      expect(plan.data).not.toContain("Seq Scan");
    });
  } finally { await admin.end().catch(() => undefined); await f.cleanup(); }
});

test("an identity lock wait beyond 2000 ms returns PERSISTENCE_UNAVAILABLE in a transaction without lock_timeout", async () => {
  const f = await fixture();
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const warn = vi.spyOn(log, "warn");
  try {
    let holderLocked: () => void = () => undefined;
    const locked = new Promise<void>((resolve) => { holderLocked = resolve; });
    const holder = f.inCompany(() => withinTransaction(async () => {
      const result = await repository.lockIdentity("holder");
      holderLocked();
      await held;
      return result;
    }));
    await locked;
    const started = performance.now();
    const waiter = await f.inCompany(() => withinTransaction(() => repository.lockIdentity("waiter")));
    const waited = performance.now() - started;
    expect(waiter).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    expect(waited).toBeGreaterThanOrEqual(1900);
    expect(waited).toBeLessThan(4000);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ event: "customer_identity_lock_timeout", companyId: f.companyId, operation: "waiter" }), "customer_identity_lock_timeout");
    release();
    expect(await holder).toMatchObject({ success: true });
  } finally { release(); await f.cleanup(); }
}, 15_000);

test("two concurrent resolutions of the same new document create one customer", async () => {
  const f = await fixture();
  try {
    const settle = (number: string) => f.inCompany(() => withinTransaction(() => settleTypedCustomer({ current: null, document: dni("45678912"), phone: phone(number), name: name("Carla") })));
    const [first, second] = await Promise.all([settle("+51977909427"), settle("+51911111111")]);
    expect(first.success && second.success).toBe(true);
    if (!first.success || !second.success) return;
    expect(second.data.customer.id).toBe(first.data.customer.id);
    expect([first.data.outcome, second.data.outcome].sort()).toEqual(["created", "matched_document"]);
    expect(await f.inCompany(() => prisma.customer.count())).toBe(1);
    const other = await f.inOther(() => withinTransaction(() => settleTypedCustomer({ current: null, document: dni("45678912"), phone: phone("+51977909427"), name: name("Carla") })));
    expect(other).toMatchObject({ success: true, data: { outcome: "created" } });
    expect(other.success && other.data.customer.id).not.toBe(first.data.customer.id);
    expect(await f.inOther(() => prisma.customer.count())).toBe(1);
  } finally { await f.cleanup(); }
});

test("settling a document and a phone held by two customers returns the owner of the document and leaves the other phone alone", async () => {
  const f = await fixture();
  try {
    const [a, b] = await f.inCompany(async () => [
      await create({ name: "A", document: dni("45678912") }), await create({ name: "B", phone: "+51977909427" })]);
    const result = await f.inCompany(() => withinTransaction(() => settleCheckoutCustomer({ current: null, document: dni("45678912"), phone: phone("+51977909427"), name: name("Carla Ríos") })));
    expect(result).toMatchObject({ success: true, data: { outcome: "matched_document", phoneTaken: true, customer: { id: a.id } } });
    const stored = await f.inCompany(() => prisma.customer.findMany());
    const by = (id: string) => stored.find((row) => row.id === id);
    expect([by(a.id)?.name, by(a.id)?.phone]).toEqual(["Carla Ríos", null]);
    expect([by(b.id)?.name, by(b.id)?.phone]).toEqual(["B", "+51977909427"]);
  } finally { await f.cleanup(); }
});

test("settling a document against a phone-only customer adds the document to it", async () => {
  const f = await fixture();
  try {
    const phoneOnly = await f.inCompany(() => create({ name: "Carla", phone: "+51977909427" }));
    const result = await f.inCompany(() => withinTransaction(() => settleTypedCustomer({ current: null, document: dni("45678912"), phone: phone("+51977909427"), name: name("Other name") })));
    expect(result).toMatchObject({ success: true, data: { outcome: "document_added", customer: { id: phoneOnly.id, name: "Carla", document: { type: "national_id", number: "45678912" } } } });
    expect(await f.inCompany(() => prisma.customer.count())).toBe(1);
  } finally { await f.cleanup(); }
});

test("a unique violation on Customer maps to PERSISTENCE_UNAVAILABLE", async () => {
  const f = await fixture();
  const error = vi.spyOn(log, "error");
  try {
    const first = await f.inCompany(() => withinTransaction(() => repository.insertCustomer({ name: name("Carla"), phone: phone("+51977909427"), document: dni("45678912") })));
    expect(first.success).toBe(true);
    const second = await f.inCompany(() => withinTransaction(() => repository.insertCustomer({ name: name("Rosa"), phone: null, document: dni("45678912") })));
    expect(second).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "customer_identity_conflict", companyId: f.companyId, constraint: "Customer_companyId_documentType_documentNumber_key" }), "customer_identity_conflict");
    const third = await f.inCompany(() => withinTransaction(() => repository.insertCustomer({ name: name("Rosa"), phone: phone("+51977909427"), document: null })));
    expect(third).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "customer_identity_conflict", constraint: "Customer_companyId_phone_key" }), "customer_identity_conflict");
  } finally { await f.cleanup(); }
});

test("search matches document and phone prefixes with and without dial code, limited to 20 and company-scoped", async () => {
  const f = await fixture();
  try {
    await f.inCompany(async () => {
      await create({ name: "Carla", phone: "+51977909427", document: dni("45678912"), updatedAt: new Date("2026-01-01") });
      await create({ name: "Rosa", phone: "+51911222333", updatedAt: new Date("2026-02-01") });
      await create({ phone: "+51977000111" });
      await create({ name: "Passport", document: { type: "passport", number: "AB1234" as never } });
      for (let n = 0; n < 22; n++) await create({ name: `Bulk ${n}`, phone: `+5198800${String(1000 + n)}` });
    });
    await f.inOther(async () => { await create({ name: "Foreign", phone: "+51977909999", document: dni("45670000") }); });
    const search = (text: string, limit = 21) => f.inCompany(() => repository.searchCustomers(query(text), "51", limit));
    const names = async (text: string) => { const r = await search(text); return r.success ? r.data.map((c) => c.name) : r.error.code; };
    expect(await names("4567")).toEqual(["Carla"]);
    expect(await names("977909")).toEqual(["Carla"]);
    expect(await names("51977909")).toEqual(["Carla"]);
    expect(await names("+51977")).toEqual(["Carla"]);
    expect(await names("ab12")).toEqual(["Passport"]);
    expect(await names("911")).toEqual(["Rosa"]);
    const bulk = await search("988");
    expect(bulk.success && bulk.data.length).toBe(21);
    const limited = await f.inCompany(() => repository.searchCustomers(query("988"), "51", 5));
    expect(limited.success && limited.data.length).toBe(5);
    expect(await names("9779")).not.toContain("Foreign");
    expect(await names("+5197700")).toEqual([]);
    const ordered = await f.inCompany(() => repository.searchCustomers(query("+519"), "51", 21));
    expect(ordered.success && ordered.data.at(-1)?.name).toBeTruthy();
  } finally { await f.cleanup(); }
});

test("hasAnyCustomer ignores empty contact customers", async () => {
  const f = await fixture();
  try {
    await f.inCompany(async () => {
      await create({});
      expect(await repository.hasAnyCustomer()).toEqual({ success: true, data: false });
      await create({ name: "Carla", phone: "+51977909427" });
      expect(await repository.hasAnyCustomer()).toEqual({ success: true, data: true });
    });
    expect(await f.inOther(() => repository.hasAnyCustomer())).toEqual({ success: true, data: false });
  } finally { await f.cleanup(); }
});

test("remembering an unchanged last delivery does not touch updatedAt", async () => {
  const f = await fixture();
  try {
    const stored = await f.inCompany(() => create({ name: "Carla", phone: "+51977909427", updatedAt: new Date("2026-01-01") }));
    const delivery = { districtCode: "150101", address: "Av. Lima 123" };
    const updatedAt = () => f.inCompany(async () => (await prisma.customer.findUniqueOrThrow({ where: { id: stored.id } })).updatedAt.getTime());
    expect(await updatedAt()).toBe(new Date("2026-01-01").getTime());
    expect(await f.inCompany(() => rememberOrderDetails({ customerId: stored.id as CustomerId, homeDelivery: delivery }))).toEqual({ success: true, data: null });
    const first = await updatedAt();
    expect(first).toBeGreaterThan(new Date("2026-01-02").getTime());
    await f.inCompany(() => rememberOrderDetails({ customerId: stored.id as CustomerId, homeDelivery: { ...delivery } }));
    expect(await updatedAt()).toBe(first);
    const billing = { documentType: "tax_id" as const, number: "20123456789", name: "Empresa SAC", address: null };
    await f.inCompany(() => rememberOrderDetails({ customerId: stored.id as CustomerId, billing }));
    const found = await f.inCompany(() => findCustomerForOrder({ customerId: stored.id as CustomerId }));
    expect(found).toMatchObject({ success: true, data: { lastDelivery: delivery, lastBilling: billing } });
    expect(await updatedAt()).toBeGreaterThanOrEqual(first);
    const foreign = await f.inOther(() => findCustomerForOrder({ customerId: stored.id as CustomerId }));
    expect(foreign).toEqual({ success: true, data: null });
  } finally { await f.cleanup(); }
});

test("an invalid stored last billing reads as null and is logged", async () => {
  const f = await fixture();
  const error = vi.spyOn(log, "error");
  try {
    const stored = await f.inCompany(() => create({ name: "Carla", phone: "+51977909427" }));
    await f.inCompany(() => prisma.$executeRaw`UPDATE "Customer" SET "lastBilling" = '{"unexpected":true}'::jsonb, "lastDelivery" = '"nope"'::jsonb WHERE id = ${stored.id}::uuid`);
    const found = await f.inCompany(() => findCustomerForOrder({ customerId: stored.id as CustomerId }));
    expect(found).toMatchObject({ success: true, data: { id: stored.id, lastBilling: null, lastDelivery: null } });
    expect(error).toHaveBeenCalledWith({ event: "customer_stored_data_invalid", companyId: f.companyId, customerId: stored.id, field: "lastBilling" }, "customer_stored_data_invalid");
    expect(error).toHaveBeenCalledWith({ event: "customer_stored_data_invalid", companyId: f.companyId, customerId: stored.id, field: "lastDelivery" }, "customer_stored_data_invalid");
  } finally { await f.cleanup(); }
});

test("lookup finds a named customer by exact document or phone in its own company only", async () => {
  const f = await fixture();
  try {
    await f.inCompany(async () => { await create({ name: "Carla", phone: "+51977909427", document: dni("45678912") }); await create({ phone: "+51911111111" }); });
    expect(await f.inCompany(() => lookupCustomer({ document: dni("45678912") }))).toMatchObject({ success: true, data: { name: "Carla", phone: "+51977909427" } });
    expect(await f.inCompany(() => lookupCustomer({ phone: phone("+51977909427") }))).toMatchObject({ success: true, data: { name: "Carla" } });
    expect(await f.inCompany(() => lookupCustomer({ phone: phone("+51911111111") }))).toEqual({ success: true, data: null });
    expect(await f.inOther(() => lookupCustomer({ document: dni("45678912") }))).toEqual({ success: true, data: null });
  } finally { await f.cleanup(); }
});
