import { Prisma } from "@prisma/client";
import { beforeEach, expect, test, vi } from "vitest";

const { withinTransaction } = vi.hoisted(() => ({ withinTransaction: vi.fn() }));
vi.mock("@core/src/shared/infrastructure/persistance", () => ({ withinTransaction, withTenantIsolation: (_company: string, work: () => unknown) => work() }));
vi.mock("@core/src/features/invoicing/infrastructure/invoicing-env", () => ({ invoicingEnabled: true, invoicingEnv: { tokenKey: Buffer.alloc(32, 1), keyProblem: null, factproApiUrl: null, limits: {} } }));
vi.mock("@core/src/features/invoicing/infrastructure/fiscal-profile-repository", () => ({
  findFiscalProfile: vi.fn(), lockFiscalProfile: vi.fn(), findLastUsedNumber: vi.fn(), saveFiscalProfile: vi.fn() }));

import { buildSaleDocumentLines } from "@core/src/features/invoicing/domain/sale-document-lines";
import { invoicing, invoicingCountryOf } from "@core/src/features/invoicing/composition";

const access = { companyId: "00000000-0000-4000-8000-000000000001", userId: "user-1", country: "PE" };
const input = { issuer: { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: "", address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" },
  series: { consumer: { series: "B001", nextNumber: "124" }, business: { series: "F001", nextNumber: "1" } }, token: { kind: "replace" as const, value: "factpro-token" } };

beforeEach(() => withinTransaction.mockReset());

test("a save whose transaction fails at the database answers PERSISTENCE_UNAVAILABLE", async () => {
  const failures = [
    new Prisma.PrismaClientKnownRequestError("Can't reach database server", { code: "P1001", clientVersion: "test" }),
    new Prisma.PrismaClientKnownRequestError("Transaction already closed", { code: "P2028", clientVersion: "test" }),
    new Prisma.PrismaClientInitializationError("Cannot connect", "test"),
  ];
  for (const failure of failures) {
    withinTransaction.mockRejectedValueOnce(failure);
    expect(await invoicing.saveFiscalProfile(access, input)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  }
});

test("a failure that is not the database's is thrown again", async () => {
  withinTransaction.mockRejectedValueOnce(new Error("bug"));
  await expect(invoicing.saveFiscalProfile(access, input)).rejects.toThrow("bug");
});

test("composition selects the Peru module for a company in Peru and no module for another country", () => {
  expect(invoicingCountryOf("CO")).toBeNull();
  const rules = invoicingCountryOf("PE");
  if (!rules) throw new Error("expected the Peru rules");
  expect(rules).toMatchObject({ currency: "PEN", buyerRequiredAbove: { amount: 700, currency: "PEN" } });
  expect(rules.issueDateOf(new Date("2026-12-02T03:00:00Z"))).toBe("2026-12-01");
  expect(rules.parseSeries("consumer", "B001").success && rules.parseSeries("business", "B001").success).toBe(false);
  expect(rules.parseTaxBuyer("business", { amount: 89, currency: "PEN" }, { taxId: "20601234567", legalName: "Bodega SAC", address: "" }).success).toBe(true);
  expect(rules.parseFiscalProfile(input).success).toBe(true);
});

test("the Peru rules split the tax of an order into lines that add up to its total", () => {
  const money = (amount: number) => ({ amount, currency: "PEN" as const });
  const order = { items: [{ productName: "Polo", variantAttributes: {}, sku: null, quantity: 3, unitPrice: money(29.9), subtotal: money(89.7) }], deliveryCharge: money(10), extraFeeCharge: money(0), total: money(99.7) };
  const built = buildSaleDocumentLines(order as never, invoicingCountryOf("PE")!);
  expect(built.success && built.data.totals).toEqual({ taxable: money(84.49), tax: money(15.21), total: money(99.7) });
  expect(buildSaleDocumentLines({ ...order, total: { amount: 99.7, currency: "USD" } } as never, invoicingCountryOf("PE")!)).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
});

test("with the switch off, no company has the Peru module", () => {
  expect(invoicingCountryOf("PE", false)).toBeNull();
  expect(invoicingCountryOf("PE", true)).not.toBeNull();
});
