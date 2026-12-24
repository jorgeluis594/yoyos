import { randomUUID } from "node:crypto";
import { afterEach, expect, test } from "vitest";
import type { Prisma } from "@prisma/client";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { findById, findForPayments, findSingleWalletOfProvider, listCurrent } from "@core/src/features/companies/infrastructure/payment-method-repository";
import { companyPaymentMethods } from "@core/src/features/companies/composition";
import type { CompanyId, ImageId, PaymentMethodId } from "@core/src/features/companies/domain/payment-method";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";
import { seedMainPlaces } from "@core/tests/support/main-places";

const companies: string[] = [];
afterEach(async () => {
  for (const companyId of companies.splice(0)) await withTenantIsolation(companyId, async () => {
    await prisma.payment.deleteMany({});
    await prisma.order.deleteMany({});
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await prisma.companyPaymentMethod.deleteMany({});
    await prisma.image.deleteMany({});
    await prisma.company.deleteMany({ where: { id: companyId } });
  });
});

async function newCompany() {
  const companyId = randomUUID() as CompanyId;
  companies.push(companyId);
  await withTenantIsolation(companyId, async () => { await prisma.company.create({ data: { id: companyId, name: "Medios", country: "PE" } }); await seedMainPlaces(); });
  return companyId;
}
const image = async () => (await prisma.image.create({ data: { storageKey: `k-${randomUUID()}` } })).id as ImageId;

type Row = Partial<Prisma.CompanyPaymentMethodUncheckedCreateInput>;
const now = new Date("2026-12-13T10:00:00.000Z");
async function wallet(position: number, name: string, provider: string | null, row: Row = {}) {
  const id = randomUUID();
  await prisma.companyPaymentMethod.create({ data: { id, kind: "digital_wallet", name, nameKey: name.toLowerCase().replace(/\s/g, ""), visibleToBuyers: true, position,
    walletProvider: provider, imageId: await image(), details: { provider: provider ?? name, holder: "Ana" }, createdAt: now, updatedAt: now, ...row } });
  return id as PaymentMethodId;
}
async function transfer(position: number, name: string, row: Row = {}) {
  const id = randomUUID();
  await prisma.companyPaymentMethod.create({ data: { id, kind: "bank_transfer", name, nameKey: name.toLowerCase().replace(/\s/g, ""), visibleToBuyers: true, position,
    details: { bank: name, holder: "Ana", accountNumber: "0012", cci: null }, createdAt: now, updatedAt: now, ...row } });
  return id as PaymentMethodId;
}
async function cash(position: number, name: string, row: Row = {}) {
  const id = randomUUID();
  await prisma.companyPaymentMethod.create({ data: { id, kind: "cash", name, nameKey: name.toLowerCase(), visibleToBuyers: false, position, details: {}, createdAt: now, updatedAt: now, ...row } });
  return id as PaymentMethodId;
}

test("lists current methods in list order, hidden included, deleted left out and another company's never", async () => {
  const [a, b] = [await newCompany(), await newCompany()];
  await withTenantIsolation(b, async () => { await transfer(0, "Ajeno"); });
  await withTenantIsolation(a, async () => {
    await transfer(2, "Tercero", { visibleToBuyers: false });
    await cash(0, "Efectivo");
    await wallet(1, "Segundo", "yape");
    await transfer(3, "Borrado", { deletedAt: now });
    const listed = await listCurrent(a);
    expect(listed).toMatchObject({ success: true });
    expect(listed.success && listed.data.map((method) => [method.name, method.position])).toEqual([["Efectivo", 0], ["Segundo", 1], ["Tercero", 2]]);
  });
  await withTenantIsolation(b, async () => {
    expect(await listCurrent(a)).toEqual({ success: true, data: [] });
  });
});

test("keeps a deleted method readable for payments and out of every list", async () => {
  const company = await newCompany();
  await withTenantIsolation(company, async () => {
    const live = await transfer(0, "Vivo");
    const deleted = await wallet(1, "Muerto", "plin", { deletedAt: now });
    const found = await findForPayments([live, deleted, randomUUID() as PaymentMethodId], company);
    expect(found).toMatchObject({ success: true });
    if (!found.success) return;
    expect([...found.data.values()].map((source) => [source.name, source.kind])).toEqual(expect.arrayContaining([["Vivo", "bank_transfer"], ["Muerto", "digital_wallet"]]));
    expect(found.data.size).toBe(2);
    expect(found.data.get(deleted)).toMatchObject({ walletProvider: "plin", provider: "plin", holder: "Ana" });
    expect(await findById(deleted, company)).toMatchObject({ success: true, data: { id: deleted, deletedAt: now } });
    expect(await findById(live, company)).toMatchObject({ success: true, data: { kind: "bank_transfer", name: "Vivo" } });
    expect(await findById(randomUUID() as PaymentMethodId, company)).toEqual({ success: true, data: null });
    const listed = await listCurrent(company);
    expect(listed.success && listed.data.map((method) => method.id)).toEqual([live]);
    expect(await findForPayments([], company)).toEqual({ success: true, data: new Map() });
  });
});

test("finds another company's method as missing", async () => {
  const [a, b] = [await newCompany(), await newCompany()];
  const foreign = await withTenantIsolation(b, async () => await transfer(0, "Ajeno"));
  await withTenantIsolation(a, async () => {
    expect(await findById(foreign, a)).toEqual({ success: true, data: null });
    expect(await findForPayments([foreign], a)).toEqual({ success: true, data: new Map() });
  });
});

test("finds the single current wallet of a provider, hidden ones counted", async () => {
  const company = await newCompany();
  await withTenantIsolation(company, async () => {
    expect(await findSingleWalletOfProvider("yape", company)).toEqual({ success: true, data: null });
    const hidden = await wallet(0, "Yape Rosa", "yape", { visibleToBuyers: false });
    await wallet(1, "Yape viejo", "yape", { deletedAt: now });
    await wallet(2, "Plin Ana", "plin");
    expect(await findSingleWalletOfProvider("yape", company)).toMatchObject({ success: true, data: { id: hidden, name: "Yape Rosa", walletProvider: "yape" } });
    await wallet(3, "Yape Carla", "yape");
    expect(await findSingleWalletOfProvider("yape", company)).toEqual({ success: true, data: null });
    expect(await findSingleWalletOfProvider("plin", company)).toMatchObject({ success: true, data: { name: "Plin Ana" } });
  });
});

test("reports stored data that does not fit its kind as invalid", async () => {
  const company = await newCompany();
  await withTenantIsolation(company, async () => {
    await transfer(0, "Roto", { details: { bank: "BCP" } });
    expect(await listCurrent(company)).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
  });
});

test("serves the facade reads: the list with image URLs and the offered methods for buyers", async () => {
  const company = await newCompany();
  await withTenantIsolation(company, async () => {
    await cash(0, "Efectivo");
    const bank = await transfer(1, "BCP");
    await transfer(2, "Oculto", { visibleToBuyers: false });
    const listed = await companyPaymentMethods.list(company, "seller");
    expect(listed).toMatchObject({ success: true, data: { limit: 20 } });
    expect(listed.success && listed.data.methods.map((method) => method.name)).toEqual(["Efectivo", "BCP", "Oculto"]);
    const offered = await companyPaymentMethods.offeredToBuyers(company);
    expect(offered.success && offered.data.map((method) => [method.id, method.name, method.method])).toEqual([[bank, "BCP", "bank_transfer"]]);
  });
});

test("enforces the table constraints: unique current name key, cash shape and the wallet image", async () => {
  const company = await newCompany();
  await withTenantIsolation(company, async () => {
    const first = await transfer(0, "BCP");
    await expect(transfer(1, "BCP")).rejects.toThrow();
    await prisma.companyPaymentMethod.update({ where: { id: first }, data: { deletedAt: now } });
    await expect(transfer(1, "BCP")).resolves.toBeDefined();
    await expect(cash(2, "Efectivo", { visibleToBuyers: true })).rejects.toThrow();
    await expect(wallet(3, "Sin imagen", "yape", { imageId: null })).rejects.toThrow();
    await expect(transfer(4, "Negativo", { position: -1 })).rejects.toThrow();
  });
});

test("refuses a payment with a method id and no copied name, and a copy on a payment that is not confirmed", async () => {
  const company = await newCompany();
  await withTenantIsolation(company, async () => {
    const method = await transfer(0, "BCP");
    const order = await prisma.order.create({ data: { branchId: getCompanyId(), id: randomUUID(), number: 1001n, currency: "PEN", total: 10, itemsTotal: 10, createdAt: now, fromCatalog: true, sellerId: null, checkoutEnabledAt: now } });
    const payment = { id: randomUUID(), orderId: order.id, status: "confirmed", amount: 10, currency: "PEN", method: "bank_transfer", data: {} };
    await expect(prisma.payment.create({ data: { ...payment, paymentMethodId: method } })).rejects.toThrow();
    await expect(prisma.payment.create({ data: { ...payment, id: randomUUID(), paymentMethodName: "BCP" } })).rejects.toThrow();
    await expect(prisma.payment.create({ data: { ...payment, id: randomUUID(), status: "reported", method: null, amount: null, paymentMethodId: method, paymentMethodName: "BCP" } })).rejects.toThrow();
    await expect(prisma.payment.create({ data: { ...payment, id: randomUUID(), paymentMethodId: randomUUID(), paymentMethodName: "Ajeno" } })).rejects.toThrow();
    await expect(prisma.payment.create({ data: { ...payment, id: randomUUID(), paymentMethodId: method, paymentMethodName: "BCP" } })).resolves.toBeDefined();
  });
});
