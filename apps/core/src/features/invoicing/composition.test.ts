import { Prisma } from "@prisma/client";
import { beforeEach, expect, test, vi } from "vitest";

const { withinTransaction } = vi.hoisted(() => ({ withinTransaction: vi.fn() }));
vi.mock("@core/src/shared/infrastructure/persistance", () => ({ withinTransaction, withTenantIsolation: (_company: string, work: () => unknown) => work() }));
vi.mock("@core/src/features/invoicing/infrastructure/invoicing-env", () => ({ invoicingEnv: { tokenKey: Buffer.alloc(32, 1), keyProblem: null, factproApiUrl: null, limits: {} } }));
vi.mock("@core/src/features/invoicing/infrastructure/fiscal-profile-repository", () => ({
  findFiscalProfile: vi.fn(), lockFiscalProfile: vi.fn(), findLastUsedNumber: vi.fn(), saveFiscalProfile: vi.fn() }));

import { invoicing } from "@core/src/features/invoicing/composition";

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
