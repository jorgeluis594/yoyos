import { randomUUID } from "node:crypto";
import { RouterContextProvider, type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { afterAll, expect, test, vi } from "vitest";
import { privateUserContext } from "@core/app/private-user-context";
import { action as charge } from "@core/app/routes/in-store-sale-charge";
import { loader as ticket } from "@core/app/routes/order-ticket";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { cashRegister } from "@core/src/features/cash-register/composition";
import type { RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import type { CompanyId, OrderId, UserId } from "@core/src/features/orders/domain/order";
import { cleanupCompanies, newCompany, newOrder, type Company } from "@core/src/features/invoicing/infrastructure/sale-document-db.integration";
import { saleDocuments } from "@core/src/features/invoicing/sale-document-composition";
import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import { drawTicketPdf } from "@core/src/features/in-store-sales/infrastructure/ticket-pdf";
import type { TicketContent } from "@core/src/features/in-store-sales/application/ticket-content";
import type { ChargeRequest } from "@core/src/features/in-store-sales/presentation/schemas";

import { permissionsOf } from "@core/src/features/users";

const invoicing = vi.hoisted(() => ({ on: true }));
vi.mock("@core/src/features/invoicing/infrastructure/invoicing-env", async (original) => {
  const actual = await original<typeof import("@core/src/features/invoicing/infrastructure/invoicing-env")>();
  return { ...actual, get invoicingEnabled() { return invoicing.on; } };
});

const stores: string[] = [];
afterAll(async () => {
  for (const companyId of stores.splice(0)) await withTenantIsolation(companyId, async () => {
    await prisma.taxSubmission.deleteMany(); await prisma.saleDocument.deleteMany();
    await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany();
    await prisma.registerShift.deleteMany(); await prisma.cashRegister.deleteMany(); await prisma.companyPaymentMethod.deleteMany();
  });
  await cleanupCompanies();
  await systemPrisma.$disconnect();
});

/** A company with a connected fiscal profile, «Efectivo», an open register and a product of S/ 89 with 50 units. */
async function createStore(withProfile = true) {
  const company = await newCompany("PE", withProfile);
  const cash = randomUUID();
  const shiftId = randomUUID() as RegisterShiftId;
  await withTenantIsolation(company.id, async () => {
    const at = new Date();
    await prisma.companyPaymentMethod.create({ data: { id: cash, kind: "cash", name: "Efectivo", nameKey: "efectivo", visibleToBuyers: false, position: 0, details: {}, createdAt: at, updatedAt: at } });
    const opened = await cashRegister.openRegister({ shiftId, openingAmount: 0, branchId: null }, { companyId: company.id as CompanyId, userId: company.sellerId as UserId, currency: "PEN", permissions: permissionsOf("admin"), features: [] });
    if (!opened.success) throw new Error(opened.error.message);
  });
  stores.push(company.id);
  return { ...company, cash, shiftId };
}
type Store = Awaited<ReturnType<typeof createStore>>;

const saleOf = (store: Store, voucher: ChargeRequest["voucher"], quantity = 1): ChargeRequest => ({
  orderId: randomUUID(), shiftId: store.shiftId, sellerId: store.sellerId, items: [{ variantId: store.variantId, quantity }],
  expectedTotal: { amount: 89 * quantity, currency: "PEN" },
  payments: [{ paymentId: randomUUID(), paymentMethodId: store.cash, amount: { amount: 89 * quantity, currency: "PEN" } }], voucher,
});

function routeArgs(company: Company, url: string, params: Record<string, string> = {}, init?: RequestInit) {
  const context = new RouterContextProvider();
  context.set(privateUserContext, { permissions: permissionsOf("seller"), features: ["in_store_sales"], company: { id: company.id, name: "Kira Store", country: "PE" }, user: { id: company.sellerId, name: "Seller" } } as never);
  return { context, params, request: new Request(`http://localhost${url}`, init) };
}
async function send(store: Store, sale: ChargeRequest) {
  const response = await withTenantIsolation(store.id, () => charge(routeArgs(store, "/in-store-sale/charge", {}, { method: "POST", body: JSON.stringify(sale) }) as ActionFunctionArgs));
  return { status: response.status, body: await response.json() };
}
const print = (company: Company, orderId: string) => withTenantIsolation(company.id, () => ticket(routeArgs(company, `/orders/${orderId}/ticket`, { orderId }) as LoaderFunctionArgs));
const access = (company: Company) => ({ companyId: company.id, userId: company.sellerId, country: "PE" });
const counts = (store: Store) => withTenantIsolation(store.id, async () => ({ orders: await prisma.order.count(), documents: await prisma.saleDocument.count() }));

const buyers = {
  noBuyer: { kind: "consumer", buyer: { documentType: "national_id", documentNumber: "", name: "" } },
  badDni: { kind: "consumer", buyer: { documentType: "national_id", documentNumber: "123", name: "Carla" } },
  noRuc: { kind: "business", buyer: { taxId: "", legalName: "Kira SAC", address: "" } },
} as const;

test("an invalid buyer records no order", async () => {
  const store = await createStore();
  // Nine units are S/ 801: a boleta above S/ 700 needs the buyer.
  expect(await send(store, saleOf(store, buyers.noBuyer, 9))).toMatchObject({ status: 422, body: { error: { code: "INVALID_BUYER",
    issues: [{ field: "documentNumber", rule: "buyer_required" }, { field: "name", rule: "buyer_required" }] } } });
  expect(await send(store, saleOf(store, buyers.noRuc))).toMatchObject({ status: 422, body: { error: { code: "INVALID_BUYER", issues: [{ field: "taxId", rule: "required" }] } } });
  expect(await counts(store)).toEqual({ orders: 0, documents: 0 });
});

test("the voucher check and the issue refuse the same buyers", async () => {
  const ready = await createStore();
  const unprofiled = await createStore(false);
  const unconnected = await createStore();
  await withTenantIsolation(unconnected.id, async () => { await prisma.fiscalProfile.updateMany({ data: { providerDataSent: false, providerToken: null, providerEstablishmentCreated: false } }); });
  const cases = [[ready, buyers.badDni, "INVALID_BUYER"], [ready, buyers.noRuc, "INVALID_BUYER"], [unprofiled, buyers.noBuyer, "PROFILE_INCOMPLETE"], [unconnected, buyers.noBuyer, "TOKEN_REFUSED"]] as const;
  for (const [store, choice, code] of cases) {
    const orderId = await newOrder(store) as OrderId;
    const { checked, issued } = await withTenantIsolation(store.id, async () => ({
      checked: await saleDocuments.checkVoucher(access(store), { choice, total: { amount: 89, currency: "PEN" } }),
      issued: await saleDocuments.issueSaleDocument(access(store), { saleDocumentId: randomUUID() as SaleDocumentId, orderId, kind: choice.kind, buyer: choice.buyer, expectedDigest: "0".repeat(64) }),
    }));
    expect(checked).toMatchObject({ success: false, error: { code } });
    expect(issued).toEqual(checked);
  }
});

test("repeating the voucher step issues one document", async () => {
  const store = await createStore();
  const sale = saleOf(store, { kind: "sales_note" });
  expect((await send(store, sale)).status).toBe(201);
  const documentId = randomUUID() as SaleDocumentId;
  const orderId = sale.orderId as OrderId;
  const issue = () => withTenantIsolation(store.id, async () => {
    const preview = await saleDocuments.previewSalesNote(access(store), { orderId });
    // A repeat of the step sends the digest it had; the stored note answers whatever it says now.
    const digest = preview.success ? preview.data.digest : "0".repeat(64);
    return saleDocuments.issueSalesNote(access(store), { documentId, orderId, customerName: "", companyName: "Kira Store", expectedDigest: digest });
  });
  expect(await issue()).toMatchObject({ success: true, data: { id: documentId } });
  expect(await issue()).toMatchObject({ success: true, data: { id: documentId } });
  expect(await counts(store)).toEqual({ orders: 1, documents: 1 });
});

test("the ticket of an order from another origin is not found", async () => {
  const store = await createStore();
  expect((await print(store, await newOrder(store))).status).toBe(404);
});

test("the ticket of another company is not found", async () => {
  const store = await createStore();
  const sale = saleOf(store, { kind: "none" });
  await send(store, sale);
  const printed = await print(store, sale.orderId);
  expect(printed.status).toBe(200);
  expect(printed.headers.get("content-type")).toBe("application/pdf");
  expect(printed.headers.get("content-disposition")).toBe('inline; filename="ticket-1001.pdf"');
  expect(Buffer.from(await printed.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
  expect((await print(await createStore(), sale.orderId)).status).toBe(404);
});

test("an order with a voucher is not printed as a plain ticket while invoicing is off", async () => {
  const store = await createStore();
  const [withNote, without] = [saleOf(store, { kind: "none" }), saleOf(store, { kind: "none" })];
  await send(store, withNote);
  await send(store, without);
  await withTenantIsolation(store.id, async () => {
    const orderId = withNote.orderId as OrderId;
    const preview = await saleDocuments.previewSalesNote(access(store), { orderId });
    if (!preview.success) throw new Error(preview.error.message);
    const issued = await saleDocuments.issueSalesNote(access(store), { documentId: randomUUID() as SaleDocumentId, orderId, customerName: "", companyName: "Kira Store", expectedDigest: preview.data.digest });
    if (!issued.success) throw new Error(issued.error.message);
  });
  invoicing.on = false;
  try {
    const refused = await print(store, withNote.orderId);
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ error: { code: "INVOICING_UNAVAILABLE" } });
    expect((await print(store, without.orderId)).status).toBe(200);
  } finally { invoicing.on = true; }
});

test("the page is as tall as its content", async () => {
  const content = (name: string, rows: number): TicketContent => ({
    document: { header: { tradeName: null, legalName: "Kira Store", taxIdLine: null, address: null, title: "Venta #1", documentId: "" }, meta: [], hasOrderDiscount: false, inWords: "", stamp: null, footer: "Pie",
      columns: { quantity: "", unit: null, description: "", unitPrice: "", amount: "" }, totals: [{ label: "Total", value: "S/ 89.00", strong: true }],
      rows: Array.from({ length: rows }, () => ({ quantity: "1", unit: null, description: name, unitPrice: "89.00", amount: "89.00" })) },
    branchLines: [], payments: { title: "Pagos", lines: [] }, attendedBy: null,
  });
  const page = async (name: string, rows: number) => {
    const drawn = await drawTicketPdf(content(name, rows), new Date("2026-12-23T12:00:00Z"));
    if (!drawn.success) throw new Error(drawn.error.message);
    const pdf = Buffer.from(drawn.data).toString("latin1");
    const [, width, height] = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(pdf)!;
    return { pages: (pdf.match(/\/Type \/Page\b/g) ?? []).length, width: Number(width), height: Number(height) };
  };
  const short = await page("Polo", 1);
  const long = await page("Polo de algodón peruano con cuello redondo y estampado de temporada verano en talla mediana", 1);
  const many = await page("Polo", 200);
  expect([short.pages, long.pages, many.pages]).toEqual([1, 1, 1]);
  expect(short.width).toBeCloseTo(80 * 72 / 25.4, 1);
  expect(short.height).toBeLessThan(200);
  // A 90-character name wraps onto more lines instead of being cut.
  expect(long.height).toBeGreaterThan(short.height + 8);
  expect(many.height).toBeGreaterThan(3000);
});
