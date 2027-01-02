import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { sealToken, type PlainToken } from "@core/src/shared/infrastructure/token-seal";
import { seedProduct, deleteSeededProducts } from "@core/src/features/products/infrastructure/product-seed";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";

/** Test-only database fixture of the invoicing integration tests: companies with a product, paid orders and their cleanup. */
export const sentinel = "factpro-sentinel-token-5d4c3b";
export type Company = { id: string; country: string; productId: string; variantId: string; sellerId: string };
const companies: Company[] = [];

const storePickup = { method: "store", recipient: { name: "Luis Soto", phone: "+51999111222", identity: { kind: "absent" } }, settingsVersion: 1, recordedBy: { kind: "buyer" },
  pickupPoint: { name: "Tienda principal", address: "Av. Lima 1", instructions: null } };
const unpricedHome = { method: "home", recipient: { name: "Luis Soto", phone: "+519****1222", identity: { kind: "absent" } }, recordedBy: { kind: "buyer" },
  destination: { country: "PE", districtCode: "150122", district: "Miraflores", province: "Lima", department: "Lima", address: "Av. Larco 123", instructions: null },
  pricing: { quotationId: randomUUID(), rateId: randomUUID(), optionId: randomUUID(), settingsVersion: 1, deliveryPayment: "at_destination", extraFee: null } };
export const contextOf = (company: Company) => ({ get: () => ({ company: { id: company.id, name: "TaxSubmissions test", country: company.country }, user: { id: company.sellerId }, permissions: permissionsOf("admin") }) });
export const asSeller = <T>(company: Company, run: () => Promise<T>) => withTenantIsolation(company.id, run);

/** A fiscal profile already set up at the provider, with the sentinel as its company token: what a company that completed the onboarding has. */
export async function seedConnectedProfile(company: Company, taxId = "20601234567"): Promise<void> {
  const key = Buffer.from(process.env.INVOICING_TOKEN_KEY ?? "", "base64");
  const sealed = sealToken(sentinel as PlainToken, key);
  if (!sealed.success) throw new Error("The test token key is not configured");
  await withTenantIsolation(company.id, async () => {
    await prisma.fiscalProfile.create({ data: { companyId: company.id, taxId, legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000",
      providerToken: sealed.data, providerDataSent: true, providerEstablishmentCreated: true, updatedAt: new Date(), updatedBy: company.sellerId } });
    await prisma.documentSeries.createMany({ data: [
      { companyId: company.id, kind: "consumer", series: "B001", nextNumber: 124n, providerCreated: true },
      { companyId: company.id, kind: "business", series: "F001", nextNumber: 1n, providerCreated: true },
    ] });
  });
}

export async function newCompany(country = "PE", withProfile = true): Promise<Company> {
  const company = { id: randomUUID(), country, productId: randomUUID(), variantId: randomUUID(), sellerId: randomUUID() };
  await withTenantIsolation(company.id, async () => {
    await prisma.company.create({ data: { id: company.id, name: "TaxSubmissions test", country } });
    await systemPrisma.user.create({ data: { id: company.sellerId, name: "Seller", email: `${company.sellerId}@example.test`, companyId: company.id, companyRole: "admin" } });
    await seedProduct({ id: company.productId, name: "Traje de Príncipe Azul", qrCode: company.productId, variants: [{ id: company.variantId, attributes: { Talla: "M" }, sku: "TP-M", salePrice: 89, qrCode: company.variantId, stock: 50n }] });
  });
  companies.push(company);
  if (withProfile) await seedConnectedProfile(company);
  return company;
}

/** A paid order of `total` (one line), with its delivery defined unless `delivery` is false, and live unless `cancelled`. */
export async function newOrder(company: Company, options: Readonly<{ total?: number; paid?: number; delivery?: boolean | "unpriced"; cancelled?: boolean; quantity?: number }> = {}): Promise<string> {
  const id = randomUUID();
  const total = options.total ?? 89;
  const quantity = options.quantity ?? 1;
  const createdAt = new Date("2026-12-01T15:00:00Z");
  await asSeller(company, async () => {
    await prisma.order.create({ data: { branchId: getCompanyId(), id, number: BigInt(Math.floor(Math.random() * 1e9) + 1001), sellerId: company.sellerId, currency: "PEN", total: new Prisma.Decimal(total), itemsTotal: new Prisma.Decimal(total),
      createdAt, delivery: options.delivery === false ? Prisma.JsonNull : options.delivery === "unpriced" ? unpricedHome : storePickup, ...(options.delivery === "unpriced" ? { deliveryCost: null } : {}), ...(options.cancelled ? { cancelled: true, cancelledAt: createdAt } : {}) } });
    await prisma.orderItem.create({ data: { orderId: id, orderCreatedAt: createdAt, variantId: company.variantId, productName: "Traje de Príncipe Azul", variantAttributes: { Talla: "M" }, sku: "TP-M",
      quantity: BigInt(quantity), unitPrice: new Prisma.Decimal(total / quantity), subtotal: new Prisma.Decimal(total) } });
    await prisma.payment.create({ data: { id: randomUUID(), orderId: id, status: "confirmed", amount: new Prisma.Decimal(options.paid ?? total), currency: "PEN", method: "bank_transfer",
      data: { confirmedAt: "2026-12-01T15:00:00.000Z", confirmedBy: { kind: "seller", userId: company.sellerId }, evidence: { kind: "manual" } } } });
  });
  return id;
}


export async function cleanupCompanies(): Promise<void> {
  for (const company of companies.splice(0)) {
    await withTenantIsolation(company.id, async () => {
      await prisma.saleDocumentShare.deleteMany(); await prisma.orderDocumentRequest.deleteMany(); await prisma.taxSubmissionXml.deleteMany(); await prisma.taxSubmissionAlert.deleteMany(); await prisma.taxSubmission.deleteMany(); await prisma.saleDocument.deleteMany();
      await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany();
      await deleteSeededProducts(); await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      await prisma.documentSeries.deleteMany(); await prisma.fiscalProfile.deleteMany();
      await systemPrisma.user.delete({ where: { id: company.sellerId } });
      await prisma.company.delete({ where: { id: company.id } });
    });
  }
}
