import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { prisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { editCustomer, rememberOrderDetails, settleCheckoutCustomer } from "@core/src/features/customers/composition";
import { editCustomer as editCustomerWith, type EditCustomerDeps } from "@core/src/features/customers/application/edit-customer";
import * as repository from "@core/src/features/customers/infrastructure/customer-repository";
import { customerRevision } from "@core/src/features/customers/domain/customer-revision";
import { parseCustomerDocument, type CustomerDocument, type CustomerId, type CustomerName, type PhoneNumber } from "@core/src/features/customers/domain/customer";

const dni = (number: string): CustomerDocument => {
  const parsed = parseCustomerDocument({ type: "national_id", number });
  if (!parsed.success) throw new Error("fixture");
  return parsed.data;
};
const name = (value: string) => value as CustomerName;
const phone = (value: string) => value as PhoneNumber;
const billing = (number: string, billingName: string) => ({ documentType: "national_id" as const, number, name: billingName, address: null });

async function fixture() {
  const companyId = randomUUID();
  await withTenantIsolation(companyId, async () => await prisma.company.create({ data: { id: companyId, name: "Edit customer test", country: "PE" } }));
  const inCompany = <T>(work: () => Promise<T>) => withTenantIsolation(companyId, async () => await work());
  const access = { companyId, userId: randomUUID() };
  const create = (data: { name: string; phone?: string; document?: CustomerDocument; lastBilling?: object }) => inCompany(() => prisma.customer.create({ data: {
    id: randomUUID(), createdAt: new Date(), name: data.name, phone: data.phone ?? null, documentType: data.document?.type ?? null, documentNumber: data.document?.number ?? null,
    ...data.lastBilling ? { lastBilling: data.lastBilling } : {} } }));
  const read = (id: string) => inCompany(() => prisma.customer.findUniqueOrThrow({ where: { companyId_id: { companyId, id } } }));
  const revisionOf = async (id: string) => { const row = await read(id); return customerRevision({ name: row.name as CustomerName, phone: row.phone as PhoneNumber | null,
    document: row.documentType && row.documentNumber ? { type: row.documentType, number: row.documentNumber } as CustomerDocument : null }); };
  return { companyId, access, inCompany, create, read, revisionOf, cleanup: () => withTenantIsolation(companyId, async () => {
    await prisma.customer.deleteMany({ where: { companyId } });
    await prisma.company.deleteMany({ where: { id: companyId } });
  }) };
}

test("refuses a phone another customer owns and changes neither customer", async () => {
  const f = await fixture();
  try {
    const carla = await f.create({ name: "Carla Ríos", phone: "+51977909427" });
    const rosa = await f.create({ name: "Rosa Díaz", phone: "+51988114567" });
    const result = await f.inCompany(async () => editCustomer({ customerId: carla.id as CustomerId, revision: await f.revisionOf(carla.id), phone: phone("+51988114567"), name: name("Carla R. Ríos") }, f.access));
    expect(result).toMatchObject({ success: false, error: { code: "CUSTOMER_IDENTITY_TAKEN", phoneOwner: { id: rosa.id, name: "Rosa Díaz" }, documentOwner: null } });
    expect([(await f.read(carla.id)).name, (await f.read(carla.id)).phone]).toEqual(["Carla Ríos", "+51977909427"]);
    expect((await f.read(rosa.id)).phone).toBe("+51988114567");
  } finally { await f.cleanup(); }
});

test("refuses the save when a checkout changed the customer's phone after the dialog loaded", async () => {
  const f = await fixture();
  try {
    const carla = await f.create({ name: "Carla Ríos", phone: "+51977909427", document: dni("45678912") });
    const revision = await f.revisionOf(carla.id);
    await f.inCompany(() => withinTransaction(() => settleCheckoutCustomer({ current: carla.id as CustomerId, document: null, phone: phone("+51900000001"), name: name("Carla Ríos") })));
    const result = await f.inCompany(() => editCustomer({ customerId: carla.id as CustomerId, revision, name: name("Carla R. Ríos") }, f.access));
    expect(result).toMatchObject({ success: false, error: { code: "CUSTOMER_CHANGED", current: { phone: "+51900000001" } } });
    expect((await f.read(carla.id)).name).toBe("Carla Ríos");
  } finally { await f.cleanup(); }
});

test("does not refuse the save when an order only rewrote the last billing", async () => {
  const f = await fixture();
  try {
    const carla = await f.create({ name: "Carla Ríos", phone: "+51977909427", document: dni("45678912"), lastBilling: billing("45678912", "Carla Ríos") });
    const revision = await f.revisionOf(carla.id);
    await f.inCompany(() => rememberOrderDetails({ customerId: carla.id as CustomerId, billing: { documentType: "tax_id", number: "20601234567", name: "Comercial Kira S.A.C.", address: null } }));
    expect(await f.revisionOf(carla.id)).toBe(revision);
    const result = await f.inCompany(() => editCustomer({ customerId: carla.id as CustomerId, revision, name: name("Carla R. Ríos") }, f.access));
    expect(result).toMatchObject({ success: true, data: { written: ["name"], billingFollowed: false } });
    expect((await f.read(carla.id)).lastBilling).toMatchObject({ documentType: "tax_id", number: "20601234567" });
  } finally { await f.cleanup(); }
});

test("keeps the billing an order wrote between the edit's read and its update", async () => {
  const f = await fixture();
  try {
    const carla = await f.create({ name: "Carla Rios", phone: "+51977909427", document: dni("45678921"), lastBilling: billing("45678921", "Carla Rios") });
    const revision = await f.revisionOf(carla.id);
    let readDone: () => void = () => undefined;
    let orderSaved: () => void = () => undefined;
    const read = new Promise<void>((resolve) => { readDone = resolve; });
    const saved = new Promise<void>((resolve) => { orderSaved = resolve; });
    const deps: EditCustomerDeps = { transaction: (work) => withinTransaction(work), lockIdentity: repository.lockIdentity, updateCustomer: repository.updateCustomer, report: () => undefined,
      loadCandidates: async (query) => { const loaded = await repository.loadCandidates(query); readDone(); await saved; return loaded; } };
    const edit = f.inCompany(() => editCustomerWith({ customerId: carla.id as CustomerId, revision, name: name("Carla Ríos"), document: dni("45678912") }, f.access, deps));
    await read;
    await f.inCompany(() => rememberOrderDetails({ customerId: carla.id as CustomerId, billing: billing("11111111", "Otra Persona") }));
    orderSaved();
    expect(await edit).toMatchObject({ success: true, data: { written: ["name", "document"], billingFollowed: false } });
    const stored = await f.read(carla.id);
    expect([stored.name, stored.documentNumber]).toEqual(["Carla Ríos", "45678912"]);
    expect(stored.lastBilling).toMatchObject({ number: "11111111", name: "Otra Persona" });
  } finally { await f.cleanup(); }
});

test("serializes two edits of the same phone so only one customer gets it", async () => {
  const f = await fixture();
  try {
    const a = await f.create({ name: "A", phone: "+51911111111" });
    const b = await f.create({ name: "B", phone: "+51922222222" });
    const edit = async (id: string) => f.inCompany(async () => editCustomer({ customerId: id as CustomerId, revision: await f.revisionOf(id), phone: phone("+51977909427") }, f.access));
    const results = await Promise.all([edit(a.id), edit(b.id)]);
    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(results.filter((result) => !result.success && result.error.code === "CUSTOMER_IDENTITY_TAKEN")).toHaveLength(1);
    expect(await f.inCompany(() => prisma.customer.count({ where: { phone: "+51977909427" } }))).toBe(1);
  } finally { await f.cleanup(); }
});

test("refuses a retried save that was already applied with the saved data", async () => {
  const f = await fixture();
  try {
    const carla = await f.create({ name: "Carla Ríos", phone: "+51977909427" });
    const input = { customerId: carla.id as CustomerId, revision: await f.revisionOf(carla.id), phone: phone("+51900000002") };
    expect(await f.inCompany(() => editCustomer(input, f.access))).toMatchObject({ success: true, data: { written: ["phone"] } });
    expect(await f.inCompany(() => editCustomer(input, f.access))).toMatchObject({ success: false, error: { code: "CUSTOMER_CHANGED", current: { phone: "+51900000002" } } });
  } finally { await f.cleanup(); }
});
