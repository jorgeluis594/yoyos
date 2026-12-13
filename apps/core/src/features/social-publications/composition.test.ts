import { Prisma } from "@prisma/client";
import { afterEach, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";

const companyId = "11111111-1111-4111-8111-111111111111" as CompanyId;
const { withinTransaction, afterCommit } = vi.hoisted(() => ({ withinTransaction: vi.fn(), afterCommit: [] as (() => void)[] }));
vi.mock("@core/src/shared/infrastructure/persistance", () => ({
  withinTransaction,
  afterTransactionCommit: (observe: () => void) => { afterCommit.push(observe); },
  requireNoActiveTransaction: () => undefined,
  withTenantIsolation: (_company: string, work: () => unknown) => work(),
  getCompanyId: () => "11111111-1111-4111-8111-111111111111",
}));
vi.mock("@core/src/features/social-publications/infrastructure/social-publication-repository", () => ({
  publicationExists: async () => ok(false),
  insertPublication: async () => ok(null),
  replacePublication: async () => ok(null),
  deletePublication: async () => ok("deleted"),
  readPage: vi.fn(), readPublication: vi.fn(), countBefore: vi.fn(),
}));

import { socialPublications } from "@core/src/features/social-publications/composition";

const access = { companyId, userId: "44444444-4444-4444-8444-444444444444" as UserId };
const id = "22222222-2222-4222-8222-222222222222";
const fields = { id, channel: "tiktok", contentType: "live", startedOn: "2020-01-01", startedTime: "20:00", durationMinutes: 120, viewCount: null, saveCount: null, shareCount: null, productIds: [] };
const calls = {
  record: () => socialPublications.record(fields, access),
  edit: () => socialPublications.edit(fields, access),
  delete: () => socialPublications.delete({ id }, access),
};
const driverFailure = Object.assign(new Error("connection closed"), { name: "DriverAdapterError", cause: { kind: "postgres" } });
const failures = [
  new Prisma.PrismaClientKnownRequestError("database unavailable", { code: "P1001", clientVersion: "7.10.0" }),
  new Prisma.PrismaClientUnknownRequestError("database unavailable", { clientVersion: "7.10.0" }),
  new Prisma.PrismaClientInitializationError("database unavailable", "7.10.0"),
  driverFailure,
];

afterEach(() => { withinTransaction.mockReset(); afterCommit.length = 0; vi.restoreAllMocks(); });

for (const [operation, call] of Object.entries(calls)) {
  test(`${operation} answers persistence unavailable, logged once, when the transaction cannot be opened or committed`, async () => {
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
    for (const failure of failures) {
      withinTransaction.mockRejectedValueOnce(failure);
      expect(await call()).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", stage: "transaction" } });
      withinTransaction.mockImplementationOnce(async (work: () => Promise<unknown>) => { await work(); throw failure; });
      expect(await call()).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", stage: "transaction" } });
    }
    expect(error).toHaveBeenCalledTimes(failures.length * 2);
    expect(error.mock.calls[0][0]).toMatchObject({ event: "social_publication_write_failed", operation, stage: "transaction", errorCode: "PERSISTENCE_UNAVAILABLE", publicationId: id });
    expect(afterCommit).toHaveLength(failures.length); // the failed commits registered their log, which never ran
    expect(info).not.toHaveBeenCalled();
  });

  test(`${operation} rethrows an error that is not a database failure and logs it as unexpected`, async () => {
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    const unexpected = new Error("bug");
    withinTransaction.mockRejectedValueOnce(unexpected);
    await expect(call()).rejects.toBe(unexpected);
    expect(error.mock.calls[0][0]).toMatchObject({ event: "social_publication_write_failed", errorCode: "UNEXPECTED" });
  });
}
