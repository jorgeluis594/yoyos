import { afterEach, expect, test, vi } from "vitest";
import { prisma } from "@core/src/shared/infrastructure/persistance";
import { saveLinkedStoreNumber } from "./linked-store-number-repository";

vi.mock("@core/src/shared/infrastructure/persistance", () => ({ getCompanyId: () => "company-1", prisma: { linkedStoreNumber: { upsert: vi.fn() } } }));

afterEach(() => vi.resetAllMocks());

const linked = { accountId: "123@lid", phoneNumber: "+51911000222", reportedAt: new Date("2026-12-31T15:00:00Z") };

test("a connection lost while saving is a persistence failure", async () => {
  vi.mocked(prisma.linkedStoreNumber.upsert).mockRejectedValue(new Error("Connection terminated unexpectedly"));
  expect(await saveLinkedStoreNumber(linked)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
});
